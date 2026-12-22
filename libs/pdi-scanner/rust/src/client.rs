use serde::{Deserialize, Serialize};
use std::time::Duration;
use tokio::{
    sync::mpsc::error::TryRecvError,
    time::{sleep, timeout},
};

use crate::{
    Error, Result, UsbError,
    protocol::types::{
        AutoRunOutAtEndOfScanBehavior, BootEjectMotion, Direction, DoubleFeedDetectionMode,
        EjectPauseMode, FeederMode, PickOnCommandMode, RegisterIndex, Side,
    },
    scanner::Scanner,
};

use super::protocol::{
    packets::{Incoming, Outgoing},
    types::{
        BitonalAdjustment, ClampedPercentage, ColorMode, DoubleFeedDetectionCalibrationType,
        EjectMotion, Resolution, ScanSideMode, Settings, Speed, Status, Version,
    },
};

const DEFAULT_RESOLUTION: Resolution = Resolution::Half;
const WAIT_UNTIL_READY_REQUEST_TIMEOUT: Duration = Duration::from_millis(100);
const WAIT_UNTIL_READY_RETRY_DELAY: Duration = Duration::from_millis(75);

/// Internal configuration values set by the double feed detection calibration process.
#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct DoubleFeedDetectionCalibrationConfig {
    led_intensity: u16,
    single_sheet_calibration_value: u16,
    double_sheet_calibration_value: u16,
    threshold_value: u16,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ImageCalibrationTables {
    pub front_white: Vec<u8>,
    pub front_black: Vec<u8>,
    pub back_white: Vec<u8>,
    pub back_black: Vec<u8>,
}

pub struct Client {
    scanner: Scanner,
}

impl Client {
    /// Connect to the scanner and return a client. When you're done,
    /// call [`Client::disconnect`] to properly close the connection.
    ///
    /// # Errors
    ///
    /// Fails if the connection to the scanner cannot be opened.
    pub fn connect() -> std::result::Result<Self, Error> {
        Ok(Self::from_scanner(Scanner::connect()?))
    }

    #[must_use]
    pub fn from_scanner(scanner: Scanner) -> Self {
        Self { scanner }
    }

    async fn send(&mut self, packet: Outgoing) -> Result<()> {
        self.discard_stale_responses();

        let (ack_tx, ack_rx) = tokio::sync::oneshot::channel();
        self.scanner
            .host_to_scanner_tx
            .send((packet, ack_tx))
            .map_err(|_| {
                Error::from(UsbError::ChannelClosed(
                    "failed to send packet to scanner (host to scanner channel closed)",
                ))
            })?;
        ack_rx.await.map_err(|_| {
            Error::from(UsbError::ChannelClosed(
                "failed to receive ack from scanner (host to scanner ack channel closed)",
            ))
        })
    }

    // There should only be one command/response occurring at a time, so before
    // we send a command that expects a response, we should clear out any old
    // responses. This ensures we don't get an outdated response (e.g. a previous scanner
    // status that didn't get received when its command was sent).
    //
    // This accounts for the fact that there are cases where the scanner will
    // delay sending a response to a command (e.g. when the "eject pause"
    // feature pauses the scanner, it will queue commands received during that
    // time).
    fn discard_stale_responses(&mut self) {
        while let Ok(packet) = self.scanner.responses_rx.try_recv() {
            tracing::debug!("discarding stale response: {packet:?}");
        }
    }

    /// Enables CRC checking on the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn enable_crc_checking(&mut self) -> Result<()> {
        self.send(Outgoing::EnableCrcCheckingRequest).await
    }

    /// Gets a test string from the scanner. This is useful for testing the
    /// connection to the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_test_string(&mut self) -> Result<String> {
        self.send(Outgoing::GetTestStringRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetTestStringResponse(s) => Ok(s),
            packet => Err(packet),
        })
        .await
    }

    /// Reads the data in the register with the given index.
    ///
    /// # Errors
    ///
    /// This function will return an error if the register index is out of bounds
    /// or if a communication error occurs.
    pub async fn read_register_data(&mut self, register_index: RegisterIndex) -> Result<u32> {
        self.send(Outgoing::ReadRegisterDataRequest(register_index))
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::ReadRegisterDataResponse(register) if register.index() == register_index => {
                Ok(register.value())
            }
            packet => Err(packet),
        })
        .await
    }

    /// Register 9 stores information about MSD and eject at boot settings:
    ///
    /// - Bit 3 is used for MSD installed (0 = not installed, 1 = installed).
    /// - Bits 8-9 are used for eject at boot (0 = eject to rear, 1 = eject to front, 2 = no eject).
    ///
    /// Other bits are unknown at this time and should not be modified.
    const MSD_EJECT_AT_BOOT_SETTINGS_REGISTER_INDEX: RegisterIndex =
        RegisterIndex::new_unchecked(9);

    const EJECT_AT_BOOT_SHIFT: u32 = 8;
    const EJECT_AT_BOOT_MASK: u32 = 0b11 << Self::EJECT_AT_BOOT_SHIFT;

    /// Gets the current eject at boot setting for the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs or if
    /// the scanner returns an invalid value.
    pub async fn get_boot_eject_motion(&mut self) -> Result<BootEjectMotion> {
        let current_value = self
            .read_register_data(Self::MSD_EJECT_AT_BOOT_SETTINGS_REGISTER_INDEX)
            .await?;
        let eject_at_boot_value =
            (current_value & Self::EJECT_AT_BOOT_MASK) >> Self::EJECT_AT_BOOT_SHIFT;
        BootEjectMotion::try_from(eject_at_boot_value).map_err(Error::ValidateRequest)
    }

    /// Configures the eject at boot behavior for the scanner. Reads the current
    /// value and only writes the new value if it has changed.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_boot_eject_motion(
        &mut self,
        boot_eject_motion: BootEjectMotion,
    ) -> Result<()> {
        let current_value = self
            .read_register_data(Self::MSD_EJECT_AT_BOOT_SETTINGS_REGISTER_INDEX)
            .await?;
        let new_value = (current_value & !Self::EJECT_AT_BOOT_MASK)
            | ((boot_eject_motion as u32) << Self::EJECT_AT_BOOT_SHIFT);

        if new_value != current_value {
            self.unlock_register_writing().await?;
            let result = self
                .write_register_data(Self::MSD_EJECT_AT_BOOT_SETTINGS_REGISTER_INDEX, new_value)
                .await;
            self.lock_register_writing().await?;
            result?;
            self.save_registers_to_flash().await?;
        }

        Ok(())
    }

    /// Saves all registers to flash memory so they persist across reboots.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn save_registers_to_flash(&mut self) -> Result<()> {
        self.send(Outgoing::SaveRegistersToFlashRequest).await
    }

    /// Reboots the scanner. The scanner will disconnect after this call.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn reboot(&mut self) -> Result<()> {
        self.send(Outgoing::RebootRequest).await
    }

    /// Writes data to the register with the given index.
    ///
    /// # Errors
    ///
    /// This function will return an error if the register index is out of bounds
    /// or if a communication error occurs.
    pub async fn write_register_data(
        &mut self,
        register_index: RegisterIndex,
        value: u32,
    ) -> Result<()> {
        self.send(Outgoing::WriteRegisterDataRequest(register_index, value))
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::WriteRegisterDataResponse(register)
                if register.index() == register_index && register.value() == value =>
            {
                Ok(())
            }
            _ => Err(packet),
        })
        .await?;
        Ok(())
    }

    /// Register 63 (0x3f) is the last register and can be written to in order
    /// to lock or unlock writing to other registers.
    const LOCK_REGISTER_INDEX: RegisterIndex = RegisterIndex::new_unchecked(63);

    /// Magic value to send to unlock register writing.
    const UNLOCK_REGISTER_CODE: u32 = 0x0B99_BE7E;

    /// Magic value to send to lock register writing.
    const LOCK_REGISTER_CODE: u32 = 0x0000_0000;

    /// Locks registers, preventing them from being written to.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn lock_register_writing(&mut self) -> Result<()> {
        self.write_register_data(Self::LOCK_REGISTER_INDEX, Self::LOCK_REGISTER_CODE)
            .await
    }

    /// Unlocks register writing, allowing them to be written to.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn unlock_register_writing(&mut self) -> Result<()> {
        self.write_register_data(Self::LOCK_REGISTER_INDEX, Self::UNLOCK_REGISTER_CODE)
            .await
    }

    /// Gets the firmware version of the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_firmware_version(&mut self) -> Result<Version> {
        self.send(Outgoing::GetFirmwareVersionRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetFirmwareVersionResponse(version) => Ok(version),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the status of the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_scanner_status(&mut self) -> Result<Status> {
        self.send(Outgoing::GetScannerStatusRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetScannerStatusResponse(status) => Ok(status),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the number of input sensors that must be covered to initiate
    /// scanning when the feeder is enabled as well as the total number of input
    /// sensors available.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_required_input_sensors(&mut self) -> Result<(u8, u8)> {
        self.send(Outgoing::GetRequiredInputSensorsRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetSetRequiredInputSensorsResponse {
                current_sensors_required,
                total_sensors_available,
            } => Ok((current_sensors_required, total_sensors_available)),
            packet => Err(packet),
        })
        .await
    }

    /// Enables or disables the double feed detection. When double feed detection
    /// is enabled, the scanner will attempt to detect when two or more sheets of
    /// paper are fed into the scanner at the same time.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_double_feed_detection_mode(
        &mut self,
        mode: DoubleFeedDetectionMode,
    ) -> Result<()> {
        self.send(match mode {
            DoubleFeedDetectionMode::RejectDoubleFeeds => {
                Outgoing::EnableDoubleFeedDetectionRequest
            }
            DoubleFeedDetectionMode::Disabled => Outgoing::DisableDoubleFeedDetectionRequest,
        })
        .await
    }

    /// Enables or disables the feeder. When the feeder is enabled, the scanner
    /// will attempt to scan documents when the required input sensors are
    /// covered.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_feeder_mode(&mut self, mode: FeederMode) -> Result<()> {
        self.send(match mode {
            FeederMode::Disabled => Outgoing::DisableFeederRequest,
            FeederMode::AutoScanSheets => Outgoing::EnableFeederRequest,
        })
        .await
    }

    /// Gets the serial number of the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_serial_number(&mut self) -> Result<[u8; 8]> {
        self.send(Outgoing::GetSerialNumberRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetSetSerialNumberResponse(serial_number) => Ok(serial_number),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the scanner settings.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_scanner_settings(&mut self) -> Result<Settings> {
        self.send(Outgoing::GetScannerSettingsRequest).await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetScannerSettingsResponse(settings) => Ok(settings),
            packet => Err(packet),
        })
        .await
    }

    /// Ejects the document from the scanner according to the specified motion.
    /// Disables the feeder afterwards to protect against a second document
    /// sneaking in.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn eject_document(&mut self, eject_motion: EjectMotion) -> Result<()> {
        self.set_eject_pause_mode(match eject_motion {
            EjectMotion::ToRear => EjectPauseMode::PauseWhileInputPaperDetected,
            _ => EjectPauseMode::DoNotCheckForInputPaper,
        })
        .await?;
        // The feeder needs to be enabled for the eject command to work.
        self.set_feeder_mode(FeederMode::AutoScanSheets).await?;
        self.send(match eject_motion {
            EjectMotion::ToRear => Outgoing::EjectDocumentToRearOfScannerRequest,
            EjectMotion::ToFront => Outgoing::EjectDocumentToFrontOfScannerRequest,
            EjectMotion::ToFrontAndHold => {
                Outgoing::EjectDocumentToFrontOfScannerAndHoldInInputRollersRequest
            }
            EjectMotion::ToFrontAndRescan => Outgoing::RescanDocumentHeldInEscrowPositionRequest,
        })
        .await?;
        // It's safest to always disable the feeder after ejecting a document to
        // protect against a second document sneaking in.
        self.set_feeder_mode(FeederMode::Disabled).await
    }

    /// Adjusts the bitonal threshold by 1. The threshold is a percentage of the
    /// luminosity that must be detected before the scanner will consider a
    /// pixel to be white. The threshold is adjusted separately for the top and
    /// bottom sensors.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn adjust_bitonal_threshold_by_1(
        &mut self,
        side: Side,
        direction: Direction,
    ) -> Result<u8> {
        self.send(Outgoing::AdjustBitonalThresholdBy1Request(
            BitonalAdjustment { side, direction },
        ))
        .await?;
        self.recv_matching(|packet| match packet {
            Incoming::AdjustBitonalThresholdResponse {
                side: response_side,
                percent_white_threshold,
            } if side == response_side => Ok(percent_white_threshold),
            packet => Err(packet),
        })
        .await
    }

    /// Sets the color mode of the scanner to either native or low color. The
    /// native color mode is 24-bit color for color scanners, and 8-bit
    /// grayscale for grayscale scanners. The low color mode is 8-bit color for
    /// color scanners, and 1-bit bitonal for grayscale scanners.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_color_mode(&mut self, color_mode: ColorMode) -> Result<()> {
        self.send(match color_mode {
            ColorMode::Native => Outgoing::TransmitInNativeBitsPerPixelRequest,
            ColorMode::LowColor => Outgoing::TransmitInLowBitsPerPixelRequest,
        })
        .await
    }

    /// Sets whether to hold the paper after scanning (default), requiring an
    /// explicit eject command to release it, or to just keep the motors running
    /// and let the paper fall out the back of the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_auto_run_out_at_end_of_scan_behavior(
        &mut self,
        behavior: AutoRunOutAtEndOfScanBehavior,
    ) -> Result<()> {
        self.send(match behavior {
            AutoRunOutAtEndOfScanBehavior::HoldPaperInEscrow => {
                Outgoing::DisableAutoRunOutAtEndOfScanRequest
            }
            AutoRunOutAtEndOfScanBehavior::ContinueMotorsToEjectFromRear => {
                Outgoing::EnableAutoRunOutAtEndOfScanRequest
            }
        })
        .await
    }

    /// Sets the motor speed to either full or half speed.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_motor_speed(&mut self, speed: Speed) -> Result<()> {
        self.send(match speed {
            Speed::Full => Outgoing::ConfigureMotorToRunAtFullSpeedRequest,
            Speed::Half => Outgoing::ConfigureMotorToRunAtHalfSpeedRequest,
        })
        .await
    }

    /// Sets the bitonal threshold for the top or bottom sensor. The threshold
    /// is a percentage of the luminosity that must be detected before the
    /// scanner will consider a pixel to be white. The threshold is adjusted
    /// separately for the top and bottom sensors.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn set_threshold(&mut self, side: Side, threshold: ClampedPercentage) -> Result<u8> {
        self.send(Outgoing::SetThresholdToANewValueRequest {
            side,
            new_threshold: threshold,
        })
        .await?;
        self.recv_matching(|packet| match packet {
            Incoming::AdjustBitonalThresholdResponse {
                side: response_side,
                percent_white_threshold,
            } if side == response_side => Ok(percent_white_threshold),
            packet => Err(packet),
        })
        .await
    }

    /// Sets the number of input sensors that must be covered to initiate
    /// scanning when the feeder is enabled.
    ///
    /// # Errors
    ///
    /// This function will return an error if the sensors is not a valid value.
    pub async fn set_required_input_sensors(&mut self, sensors: u8) -> Result<()> {
        self.send(Outgoing::SetRequiredInputSensorsRequest { sensors })
            .await
    }

    /// Sets the maximum length of the document to scan. The length is specified
    /// in inches. The scanner will not attempt to scan a document longer than
    /// the specified length, and will consider the document to be jammed if it
    /// is longer than the specified length.
    ///
    /// # Errors
    ///
    /// This function will return an error if the length is not a valid value.
    pub async fn set_length_of_document_to_scan(&mut self, length_inches: f32) -> Result<()> {
        const MIN_LENGTH: f32 = 0.0;
        const MAX_LENGTH: f32 = 22.3;

        if !(MIN_LENGTH..=MAX_LENGTH).contains(&length_inches) {
            return Err(Error::ValidateRequest(format!(
                "length of document to scan must be between {MIN_LENGTH} and {MAX_LENGTH} inches: {length_inches}"
            )));
        }

        for unit_byte in b'0'..=b'9' {
            let unit_inches = (f32::from((unit_byte - b'0') * 5 + 10)) / 10.0;
            let length_byte = 32.0 + (10.0 * length_inches) / unit_inches;

            if length_byte <= f32::from(u8::MAX) || length_byte >= f32::from(u8::MIN) {
                return self
                    .send(Outgoing::SetLengthOfDocumentToScanRequest {
                        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
                        length_byte: length_byte as u8,
                        unit_byte: if unit_byte == b'0' {
                            None
                        } else {
                            Some(unit_byte)
                        },
                    })
                    .await;
            }
        }

        Err(Error::ValidateRequest(format!(
            "unable to find a valid unit byte value for length of document to scan: {length_inches} inches"
        )))
    }

    /// Sets the delay interval for the document feed. The delay interval is the
    /// amount of time the scanner will wait after detecting the required input
    /// sensors before attempting to scan the document.
    ///
    /// # Errors
    ///
    /// This function will return an error if the duration is not a valid value.
    pub async fn set_scan_delay_interval_for_document_feed(
        &mut self,
        delay_interval: Duration,
    ) -> Result<()> {
        const MIN_MILLIS: u128 = 0;
        const MAX_MILLIS: u128 = 3200;

        let MIN_MILLIS..=MAX_MILLIS = delay_interval.as_millis() else {
            return Err(Error::ValidateRequest(format!(
                "scan delay interval must be between {MIN_MILLIS} and {MAX_MILLIS} milliseconds: {delay_interval:?}"
            )));
        };

        self.send(Outgoing::SetScanDelayIntervalForDocumentFeedRequest { delay_interval })
            .await
    }

    /// Awaits the next unsolicited event from the scanner: scan and
    /// calibration events, image data, unknown packets, and errors that shut
    /// down the USB task. Solicited responses never arrive here — they are
    /// routed to the commands awaiting them.
    ///
    /// # Errors
    ///
    /// If the channel to the scanner has closed, this function will return
    /// [`Error::TryRecvError`].
    pub async fn recv(&mut self) -> Result<Incoming> {
        match self.scanner.events_rx.recv().await {
            Some(result) => result,
            None => Err(Error::TryRecvError(TryRecvError::Disconnected)),
        }
    }

    /// Receives response packets from the scanner until a call to the provided
    /// function returns [`Ok`] with the data to return from this call. If the
    /// packet does not match it should be returned from the function using
    /// [`Err`]; it is a stale response (e.g. a delayed response to a previous
    /// command that timed out) and is discarded.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    async fn recv_matching<P>(
        &mut self,
        filter_map: impl Fn(Incoming) -> Result<P, Incoming>,
    ) -> Result<P> {
        loop {
            match self.scanner.responses_rx.recv().await {
                Some(packet) => match filter_map(packet) {
                    Ok(value) => return Ok(value),
                    Err(packet) => {
                        tracing::debug!("discarding non-matching response: {packet:?}");
                    }
                },
                None => return Err(Error::TryRecvError(TryRecvError::Disconnected)),
            }
        }
    }

    /// Sends raw packet data to the scanner.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn send_raw_packet(&mut self, packet: &[u8]) -> Result<()> {
        self.send(Outgoing::RawPacket(packet.to_vec())).await
    }

    /// Sets the resolution of the scanner to either half or native. The native
    /// resolution for the Pagescan 5 is 400 DPI, and the half resolution is 200
    /// DPI.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn set_scan_resolution(&mut self, resolution: Resolution) -> Result<()> {
        match resolution {
            Resolution::Half => {
                self.send(Outgoing::SetScannerImageDensityToHalfNativeResolutionRequest)
                    .await
            }
            Resolution::Medium => todo!("not implemented for PageScan 5/6"),
            Resolution::Native => {
                self.send(Outgoing::SetScannerImageDensityToNativeResolutionRequest)
                    .await
            }
        }
    }

    /// Sets the scanner to either duplex mode, top-only simplex mode, or
    /// bottom-only simplex mode.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn set_scan_side_mode(&mut self, scan_side_mode: ScanSideMode) -> Result<()> {
        self.send(match scan_side_mode {
            ScanSideMode::Duplex => Outgoing::SetScannerToDuplexModeRequest,
            ScanSideMode::SimplexTopOnly => Outgoing::SetScannerToTopOnlySimplexModeRequest,
            ScanSideMode::SimplexBottomOnly => Outgoing::SetScannerToBottomOnlySimplexModeRequest,
        })
        .await
    }

    /// Enables or disables "pick-on-command" mode. When pick-on-command mode is
    /// enabled, the scanner will not attempt to scan a document until the
    /// [`Outgoing::EnableFeedRequest`] command is received.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn set_pick_on_command_mode(&mut self, mode: PickOnCommandMode) -> Result<()> {
        self.send(match mode {
            PickOnCommandMode::FeederStaysEnabledBetweenScans => {
                Outgoing::DisablePickOnCommandModeRequest
            }
            PickOnCommandMode::FeederMustBeReenabledBetweenScans => {
                Outgoing::EnablePickOnCommandModeRequest
            }
        })
        .await
    }

    /// Enables or disables pausing before ejecting a document if the input
    /// sensors detect paper.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn set_eject_pause_mode(&mut self, mode: EjectPauseMode) -> Result<()> {
        self.send(match mode {
            EjectPauseMode::DoNotCheckForInputPaper => Outgoing::DisableEjectPauseRequest,
            EjectPauseMode::PauseWhileInputPaperDetected => Outgoing::EnableEjectPauseRequest,
        })
        .await
    }

    /// Sets the sensitivity of the double feed detection. The percentage
    /// parameter is a value from 0 to 100, where 0 is the least sensitive and
    /// 100 is the most sensitive.
    ///
    /// # Errors
    ///
    /// This function will return an error if the percentage is not between 0
    /// and 100.
    pub async fn set_double_feed_sensitivity(
        &mut self,
        percentage: ClampedPercentage,
    ) -> Result<()> {
        self.send(Outgoing::SetDoubleFeedDetectionSensitivityRequest { percentage })
            .await
    }

    /// Sets the minimum length to scan before double feed detection is
    /// triggered. The length is in hundredths of an inch.
    ///
    /// # Example
    ///
    /// ```ignore
    /// // set the minimum document length to 0.5"
    /// client.set_double_feed_detection_minimum_document_length(50).unwrap();
    /// ```
    ///
    /// # Errors
    ///
    /// This function will return an error if the length is not a valid value.
    pub async fn set_double_feed_detection_minimum_document_length(
        &mut self,
        length_in_hundredths_of_an_inch: u8,
    ) -> Result<()> {
        self.send(
            Outgoing::SetDoubleFeedDetectionMinimumDocumentLengthRequest {
                length_in_hundredths_of_an_inch,
            },
        )
        .await
    }

    /// Triggers calibration of the double feed detection. The calibration type
    /// parameter specifies the type of calibration to perform. This method
    /// does not wait for the calibration to complete.
    ///
    /// The scanner will send an
    /// [`Incoming::DoubleFeedCalibrationCompleteEvent`] event when the
    /// calibration is complete. If the calibration times out, the scanner will
    /// send an [`Incoming::DoubleFeedCalibrationTimedOutEvent`] event. Note
    /// that the timeout is not configurable.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn calibrate_double_feed_detection(
        &mut self,
        calibration_type: DoubleFeedDetectionCalibrationType,
    ) -> Result<()> {
        self.set_double_feed_detection_mode(DoubleFeedDetectionMode::Disabled)
            .await?;
        self.send(Outgoing::CalibrateDoubleFeedDetectionRequest(
            calibration_type,
        ))
        .await
    }

    /// Gets the intensity of the double feed detection LED.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_double_feed_detection_led_intensity(&mut self) -> Result<u16> {
        self.send(Outgoing::GetDoubleFeedDetectionLedIntensityRequest)
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetDoubleFeedDetectionLedIntensityResponse(intensity) => Ok(intensity),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the double sheet detection calibration value for a single sheet of paper. This value
    /// should be lower than the value for two sheets of paper.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_double_feed_detection_single_sheet_calibration_value(
        &mut self,
    ) -> Result<u16> {
        self.send(Outgoing::GetDoubleFeedDetectionSingleSheetCalibrationValueRequest)
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetDoubleFeedDetectionSingleSheetCalibrationValueResponse(value) => Ok(value),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the double sheet detection calibration value for two sheets of
    /// paper. This value should be higher than the value for a single sheet of
    /// paper.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_double_feed_detection_double_sheet_calibration_value(
        &mut self,
    ) -> Result<u16> {
        self.send(Outgoing::GetDoubleFeedDetectionDoubleSheetCalibrationValueRequest)
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetDoubleFeedDetectionDoubleSheetCalibrationValueResponse(value) => Ok(value),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the double sheet detection threshold value. Values above this
    /// threshold are considered to be double feeds.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn get_double_feed_detection_double_sheet_threshold_value(&mut self) -> Result<u16> {
        self.send(Outgoing::GetDoubleFeedDetectionDoubleSheetThresholdValueRequest)
            .await?;
        self.recv_matching(|packet| match packet {
            Incoming::GetDoubleFeedDetectionDoubleSheetThresholdValueResponse(value) => Ok(value),
            packet => Err(packet),
        })
        .await
    }

    /// Gets the double feed detection calibration configuration.
    ///
    /// # Errors
    ///
    /// Fails if any of the underlying config requests for the double feed
    /// detection configuration properties fail.
    pub async fn get_double_feed_detection_calibration_config(
        &mut self,
    ) -> Result<DoubleFeedDetectionCalibrationConfig> {
        let led_intensity = self.get_double_feed_detection_led_intensity().await?;
        let single_sheet_calibration_value = self
            .get_double_feed_detection_single_sheet_calibration_value()
            .await?;
        let double_sheet_calibration_value = self
            .get_double_feed_detection_double_sheet_calibration_value()
            .await?;
        let threshold_value = self
            .get_double_feed_detection_double_sheet_threshold_value()
            .await?;

        Ok(DoubleFeedDetectionCalibrationConfig {
            led_intensity,
            single_sheet_calibration_value,
            double_sheet_calibration_value,
            threshold_value,
        })
    }

    /// Enables or disables the array light source.
    ///
    /// # Errors
    ///
    /// This function will return an error if the connection to the scanner is
    /// lost.
    pub async fn set_array_light_source_enabled(&mut self, enabled: bool) -> Result<()> {
        self.send(if enabled {
            Outgoing::TurnArrayLightSourceOnRequest
        } else {
            Outgoing::TurnArrayLightSourceOffRequest
        })
        .await
    }

    /// Gets the image calibration tables. They're used to adjust the luminosity
    /// of the returned images.
    ///
    /// # Errors
    ///
    /// Fails if we cannot parse the incoming calibration tables.
    pub async fn get_image_calibration_tables(&mut self) -> Result<ImageCalibrationTables> {
        // Since we're using a duplex scanner, the request is followed by two
        // responses, one for the front sensors and one for the back sensors.
        self.send(Outgoing::GetCalibrationInformationRequest {
            resolution: Some(DEFAULT_RESOLUTION),
        })
        .await?;
        let (front_white, front_black) = self
            .recv_matching(|packet| match packet {
                Incoming::GetCalibrationInformationResponse {
                    white_calibration_table,
                    black_calibration_table,
                } => Ok((white_calibration_table, black_calibration_table)),
                packet => Err(packet),
            })
            .await?;
        let (mut back_white, mut back_black) = self
            .recv_matching(|packet| match packet {
                Incoming::GetCalibrationInformationResponse {
                    white_calibration_table,
                    black_calibration_table,
                } => Ok((white_calibration_table, black_calibration_table)),
                packet => Err(packet),
            })
            .await?;
        // We reverse the back calibration tables because the image pixels are
        // in the opposite order (due to the sensors being flipped upside down).
        back_white.reverse();
        back_black.reverse();
        Ok(ImageCalibrationTables {
            front_white,
            front_black,
            back_white,
            back_black,
        })
    }

    /// Triggers calibration of the image sensors.
    ///
    /// # Errors
    ///
    /// Fails if we're unable to communicate with the scanner.
    pub async fn calibrate_image_sensors(&mut self) -> Result<()> {
        self.send(Outgoing::CalibrateImageSensorsRequest).await
    }

    /// Primes the connection so solicited commands work reliably after
    /// connecting. Note that this function will keep trying until a
    /// connection is successful, which means awaiting it without a
    /// timeout is a bad idea and can lead to an indefinite hang.
    pub async fn wait_until_ready(&mut self) {
        tracing::debug!("entering retry loop to validate request/response command channel");
        loop {
            // The scanner may not answer the first solicited request after connect
            // until CRC checking has been enabled.
            match timeout(WAIT_UNTIL_READY_REQUEST_TIMEOUT, self.enable_crc_checking()).await {
                Ok(Ok(())) => {
                    tracing::trace!("enable_crc_checking() succeeded");

                    match timeout(WAIT_UNTIL_READY_REQUEST_TIMEOUT, self.get_test_string()).await {
                        Ok(Ok(_)) => {
                            tracing::debug!("test command succeeded, exiting retry loop");
                            return;
                        }
                        Ok(Err(error)) => {
                            tracing::trace!("test command failed: {error}; retrying after delay");
                            sleep(WAIT_UNTIL_READY_RETRY_DELAY).await;
                        }
                        Err(_) => {
                            tracing::trace!("test command timed out; retrying after delay");
                            sleep(WAIT_UNTIL_READY_RETRY_DELAY).await;
                        }
                    }
                }
                Ok(Err(error)) => {
                    tracing::trace!("enable_crc_checking() failed: {error}; retrying after delay");
                    sleep(WAIT_UNTIL_READY_RETRY_DELAY).await;
                }
                Err(_) => {
                    tracing::trace!("enable_crc_checking() timed out; retrying after delay");
                    sleep(WAIT_UNTIL_READY_RETRY_DELAY).await;
                }
            }
        }
    }

    /// Performs scan-specific initialization after the connection has already
    /// been primed.
    ///
    /// # Errors
    ///
    /// This function will return an error if scan initialization fails.
    pub async fn initialize_scanning(
        &mut self,
        boot_eject_motion: Option<BootEjectMotion>,
    ) -> Result<ImageCalibrationTables> {
        self.set_feeder_mode(FeederMode::Disabled).await?;

        if let Some(boot_eject_motion) = boot_eject_motion {
            self.set_boot_eject_motion(boot_eject_motion).await?;
        }

        self.get_image_calibration_tables().await
    }

    /// Sends the same commands to enable scanning that were captured by
    /// wireshark from the `scan_demo` program. Some of them may not be
    /// necessary, but they're included for now.
    ///
    /// # Errors
    ///
    /// This function will return an error if a communication error occurs.
    pub async fn send_enable_scan_commands(
        &mut self,
        bitonal_threshold: ClampedPercentage,
        double_feed_detection_mode: DoubleFeedDetectionMode,
        paper_length_inches: f32,
    ) -> Result<()> {
        // OUT SetScannerImageDensityToHalfNativeResolutionRequest
        self.set_scan_resolution(DEFAULT_RESOLUTION).await?;
        // OUT SetScannerToDuplexModeRequest
        self.set_scan_side_mode(ScanSideMode::Duplex).await?;
        // OUT EnablePickOnCommandModeRequest
        // Ensure the next scan will not start until we explicitly enable the feeder.
        // This ensures we can safely process the results of one scan before another starts.
        self.set_pick_on_command_mode(PickOnCommandMode::FeederMustBeReenabledBetweenScans)
            .await?;
        // OUT SetDoubleFeedDetectionSensitivityRequest { percentage: 50 }
        self.set_double_feed_sensitivity(ClampedPercentage::new_unchecked(50))
            .await?;
        // OUT SetDoubleFeedDetectionMinimumDocumentLengthRequest { length_in_hundredths_of_an_inch: 100 }
        // From the docs:
        //      The higher the value in this tag, the longer the overlap needs to be
        //      before a double feed is detected. If horizontal black lines are
        //      present on the documents, an appropriate setting of this tag will
        //      allow you to skip those lines.
        // Since our ballots have thick black areas (timing marks, illustrations),
        // we set this to a full inch to be safe.
        self.set_double_feed_detection_minimum_document_length(100)
            .await?;
        // OUT DisableDoubleFeedDetectionRequest
        self.set_double_feed_detection_mode(double_feed_detection_mode)
            .await?;
        // OUT TransmitInLowBitsPerPixelRequest
        self.set_color_mode(ColorMode::Native).await?;
        // OUT DisableAutoRunOutAtEndOfScanRequest
        self.set_auto_run_out_at_end_of_scan_behavior(
            AutoRunOutAtEndOfScanBehavior::HoldPaperInEscrow,
        )
        .await?;
        // OUT ConfigureMotorToRunAtFullSpeedRequest
        self.set_motor_speed(Speed::Full).await?;
        // OUT SetThresholdToANewValueRequest { side: Top, new_threshold: 75 }
        // IN AdjustTopCISSensorThresholdResponse { percent_white_threshold: 75 }
        self.set_threshold(Side::Top, bitonal_threshold).await?;
        // OUT SetThresholdToANewValueRequest { side: Bottom, new_threshold: 75 }
        // IN AdjustBottomCISSensorThresholdResponse { percent_white_threshold: 75 }
        self.set_threshold(Side::Bottom, bitonal_threshold).await?;
        // OUT SetRequiredInputSensorsRequest { sensors: 2 }
        self.set_required_input_sensors(2).await?;

        // Set the max length of the document to scan to 0.5" less than the
        // paper length. Experimentally, this seems to result in the scanner
        // successfully scanning paper of the given length but rejecting two
        // pieces of paper inserted back to back. Crucially, it stops the motors
        // quickly enough to avoid the first piece of paper being ejected out of
        // the rear accidentally. If you set the max length to the exact paper
        // length, the scanner will not stop quickly enough.
        // OUT SetLengthOfDocumentToScanRequest
        self.set_length_of_document_to_scan(paper_length_inches - 0.5)
            .await?;
        // OUT SetScanDelayIntervalForDocumentFeedRequest { delay_interval: 0ns }
        self.set_scan_delay_interval_for_document_feed(Duration::ZERO)
            .await?;

        // OUT EnableFeederRequest
        self.set_feeder_mode(FeederMode::AutoScanSheets).await?;

        Ok(())
    }

    /// Discards events and image data the scanner sent before now.
    ///
    /// # Errors
    ///
    /// Returns any queued USB error, or an error if the connection was lost.
    pub fn discard_pending_events(&mut self) -> Result<()> {
        loop {
            match self.scanner.events_rx.try_recv() {
                Ok(Ok(event)) => tracing::debug!("discarding stale event: {event:?}"),
                Ok(Err(error)) => return Err(error),
                Err(TryRecvError::Empty) => return Ok(()),
                Err(TryRecvError::Disconnected) => {
                    return Err(Error::TryRecvError(TryRecvError::Disconnected));
                }
            }
        }
    }

    /// Disconnects from the scanner, stopping the background task and
    /// releasing the USB interface. Waits for full cleanup before returning.
    /// Consumes self to prevent reuse of a disconnected client.
    pub async fn disconnect(self) {
        self.scanner.disconnect().await;
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use std::time::Duration;

    use tokio::{sync::mpsc, time::timeout};

    use crate::{
        protocol::packets::{ImageData, Incoming, Outgoing},
        scanner::Scanner,
    };

    use super::Client;

    struct MockScannerHarness {
        /// Packets successfully "written" to the scanner, in order.
        outgoing_rx: mpsc::UnboundedReceiver<Outgoing>,
        responses_tx: mpsc::UnboundedSender<Incoming>,
        events_tx: mpsc::UnboundedSender<crate::Result<Incoming>>,
    }

    /// Creates a client whose mock USB task acknowledges every write
    /// immediately and forwards the written packets for assertions.
    fn mock_client() -> (Client, MockScannerHarness) {
        let (host_to_scanner_tx, mut host_to_scanner_rx) =
            mpsc::unbounded_channel::<crate::scanner::OutgoingCommand>();
        let (responses_tx, responses_rx) = mpsc::unbounded_channel();
        let (events_tx, events_rx) = mpsc::unbounded_channel();
        let (outgoing_tx, outgoing_rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            while let Some((packet, ack)) = host_to_scanner_rx.recv().await {
                let _ = outgoing_tx.send(packet);
                let _ = ack.send(());
            }
        });
        (
            Client::from_scanner(Scanner::mock(host_to_scanner_tx, responses_rx, events_rx)),
            MockScannerHarness {
                outgoing_rx,
                responses_tx,
                events_tx,
            },
        )
    }

    #[tokio::test]
    async fn test_enable_crc_checking_sends_expected_packet() {
        let (mut client, mut harness) = mock_client();

        timeout(Duration::from_millis(10), client.enable_crc_checking())
            .await
            .unwrap()
            .unwrap();

        assert_eq!(
            harness.outgoing_rx.recv().await.unwrap(),
            Outgoing::EnableCrcCheckingRequest
        );
    }

    #[tokio::test]
    async fn test_wait_until_ready_enables_crc_before_retrying_get_test_string() {
        let (mut client, mut harness) = mock_client();

        // Only answer the second get_test_string: the first times out
        // internally, which is what makes wait_until_ready retry. Respond
        // reactively, since a response sent before the command would be
        // discarded as stale.
        let responses_tx = harness.responses_tx.clone();
        let (seen_tx, mut seen_rx) = mpsc::unbounded_channel();
        tokio::spawn(async move {
            let mut test_string_requests = 0;
            while let Some(packet) = harness.outgoing_rx.recv().await {
                if packet == Outgoing::GetTestStringRequest {
                    test_string_requests += 1;
                    if test_string_requests == 2 {
                        let _ =
                            responses_tx.send(Incoming::GetTestStringResponse("test".to_owned()));
                    }
                }
                let _ = seen_tx.send(packet);
            }
        });

        timeout(Duration::from_secs(1), client.wait_until_ready())
            .await
            .unwrap();

        // Iteration 1: enable_crc_checking, then get_test_string (times out);
        // iteration 2: enable_crc_checking again, then get_test_string
        // (answered).
        for expected in [
            Outgoing::EnableCrcCheckingRequest,
            Outgoing::GetTestStringRequest,
            Outgoing::EnableCrcCheckingRequest,
            Outgoing::GetTestStringRequest,
        ] {
            assert_eq!(seen_rx.recv().await.unwrap(), expected);
        }
    }

    #[tokio::test]
    async fn test_wait_until_ready_retries_indefinitely_until_caller_timeout() {
        let (mut client, mut harness) = mock_client();

        // Never respond, so wait_until_ready never returns on its own: the
        // caller's timeout is what stops it, not an internal attempt limit.
        let result = timeout(Duration::from_secs(1), client.wait_until_ready()).await;
        assert!(
            result.is_err(),
            "wait_until_ready should not return on its own when the scanner never responds"
        );

        // Verify it sent enable_crc_checking + get_test_string pairs.
        for _ in 0..3 {
            assert_eq!(
                harness.outgoing_rx.recv().await.unwrap(),
                Outgoing::EnableCrcCheckingRequest
            );
            assert_eq!(
                harness.outgoing_rx.recv().await.unwrap(),
                Outgoing::GetTestStringRequest
            );
        }
    }

    /// Runs a command on a spawned task, sending its response only once the
    /// outgoing packet is observed (a response sent earlier would be
    /// discarded as stale).
    async fn get_test_string_with_response(
        mut client: Client,
        harness: &mut MockScannerHarness,
        response: &str,
    ) -> Client {
        let command_task = tokio::spawn(async move {
            let result = timeout(Duration::from_millis(100), client.get_test_string())
                .await
                .unwrap();
            (client, result)
        });
        assert_eq!(
            harness.outgoing_rx.recv().await.unwrap(),
            Outgoing::GetTestStringRequest
        );
        harness
            .responses_tx
            .send(Incoming::GetTestStringResponse(response.to_owned()))
            .unwrap();
        let (client, result) = command_task.await.unwrap();
        assert_eq!(result.unwrap(), response);
        client
    }

    #[tokio::test]
    async fn test_image_data_is_not_consumed_by_commands() {
        let (mut client, mut harness) = mock_client();

        // Image data arrives (as an unsolicited event) before any command
        // traffic.
        harness
            .events_tx
            .send(Ok(Incoming::ImageData(ImageData(vec![0x00]))))
            .unwrap();

        // Commands get their responses, unaffected by the image data.
        client = get_test_string_with_response(client, &mut harness, "test").await;
        client = get_test_string_with_response(client, &mut harness, "test2").await;

        // The image data is still waiting on the events channel.
        assert_eq!(
            timeout(Duration::from_millis(10), client.recv())
                .await
                .unwrap()
                .unwrap(),
            Incoming::ImageData(ImageData(vec![0x00]))
        );
    }

    #[tokio::test]
    async fn test_stale_responses_are_discarded_and_skipped() {
        let (mut client, mut harness) = mock_client();

        // A stale response that arrived before the command is sent gets
        // drained by discard_stale_responses; one that arrives while the
        // command is awaiting its response gets skipped by recv_matching.
        // Either way the command matches its own response.
        harness
            .responses_tx
            .send(Incoming::GetTestStringResponse("stale".to_owned()))
            .unwrap();

        let command_task = tokio::spawn(async move {
            let result = timeout(Duration::from_millis(100), client.get_test_string())
                .await
                .unwrap();
            (client, result)
        });

        // Once the outgoing packet is observed, the command is in flight (and
        // the pre-existing stale response has been drained), so these arrive
        // while it awaits its response.
        assert_eq!(
            harness.outgoing_rx.recv().await.unwrap(),
            Outgoing::GetTestStringRequest
        );
        harness
            .responses_tx
            .send(Incoming::GetSetRequiredInputSensorsResponse {
                current_sensors_required: 2,
                total_sensors_available: 5,
            })
            .unwrap();
        harness
            .responses_tx
            .send(Incoming::GetTestStringResponse("real".to_owned()))
            .unwrap();

        let (_client, result) = command_task.await.unwrap();
        assert_eq!(result.unwrap(), "real");
    }

    #[tokio::test]
    async fn test_send_fails_when_usb_task_is_gone() {
        let (host_to_scanner_tx, host_to_scanner_rx) = mpsc::unbounded_channel();
        let (_responses_tx, responses_rx) = mpsc::unbounded_channel();
        let (_events_tx, events_rx) = mpsc::unbounded_channel();
        let mut client =
            Client::from_scanner(Scanner::mock(host_to_scanner_tx, responses_rx, events_rx));

        // Simulate the USB task shutting down after a failed write: the
        // command channel (and with it the pending ack) is dropped.
        drop(host_to_scanner_rx);

        let error = timeout(Duration::from_millis(100), client.enable_crc_checking())
            .await
            .unwrap()
            .unwrap_err();
        assert!(
            error.to_string().contains("failed to send packet"),
            "{error}"
        );
    }

    #[tokio::test]
    async fn test_discard_pending_events_returns_queued_usb_error() {
        let (mut client, harness) = mock_client();
        harness
            .events_tx
            .send(Ok(Incoming::BeginScanEvent))
            .unwrap();
        harness
            .events_tx
            .send(Err(crate::UsbError::WriteTimeout.into()))
            .unwrap();

        assert!(client.discard_pending_events().is_err());
    }

    #[tokio::test]
    async fn test_discard_pending_events_drops_stale_events() {
        let (mut client, harness) = mock_client();
        harness
            .events_tx
            .send(Ok(Incoming::BeginScanEvent))
            .unwrap();
        harness.events_tx.send(Ok(Incoming::EndScanEvent)).unwrap();

        client.discard_pending_events().unwrap();
        assert!(client.scanner.events_rx.try_recv().is_err());
    }
}
