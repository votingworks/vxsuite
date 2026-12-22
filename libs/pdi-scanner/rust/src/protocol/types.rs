use std::str::FromStr;

use serde::{Deserialize, Deserializer, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[must_use]
pub struct RegisterIndex(u8);

impl RegisterIndex {
    const MAX_REGISTER_INDEX: u8 = 63;

    #[must_use]
    pub const fn new(index: u8) -> Option<Self> {
        if index > Self::MAX_REGISTER_INDEX {
            return None;
        }

        Some(Self(index))
    }

    pub(crate) const fn new_unchecked(index: u8) -> Self {
        Self(index)
    }

    #[must_use]
    pub const fn get(&self) -> u8 {
        self.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[must_use]
pub struct Register {
    index: RegisterIndex,
    value: u32,
}

impl Register {
    pub const fn new(index: RegisterIndex, value: u32) -> Self {
        Self { index, value }
    }

    pub const fn index(&self) -> RegisterIndex {
        self.index
    }

    #[must_use]
    pub const fn value(&self) -> u32 {
        self.value
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Resolution {
    /// 400 DPI for Pagescan 5
    Native,

    /// 300 DPI, only compatible with Pagescan 5
    Medium,

    /// 200 DPI for Pagescan 5
    Half,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Side {
    Top,
    Bottom,
}

impl From<Side> for u8 {
    fn from(side: Side) -> Self {
        match side {
            Side::Top => b'T',
            Side::Bottom => b'B',
        }
    }
}

impl TryFrom<u8> for Side {
    type Error = ();

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            b'T' => Ok(Self::Top),
            b'B' => Ok(Self::Bottom),
            _ => Err(()),
        }
    }
}

impl PartialEq<Side> for &Side {
    fn eq(&self, other: &Side) -> bool {
        **self == *other
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub enum ColorMode {
    /// 24-bit color for the color scanner, or 8-bit grayscale for the grayscale
    /// scanner.
    Native,

    /// 8-bit grayscale for the color scanner, or 1-bit bitonal for the grayscale
    /// scanner.
    #[default]
    LowColor,
}

#[derive(Debug, Clone, Copy, Default)]
pub enum Speed {
    #[default]
    Full,
    Half,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    Increase,
    Decrease,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BitonalAdjustment {
    pub side: Side,
    pub direction: Direction,
}

impl BitonalAdjustment {
    #[must_use]
    pub const fn new(side: Side, direction: Direction) -> Self {
        Self { side, direction }
    }
}

#[derive(Debug, Clone, Copy)]
pub enum ScanSideMode {
    Duplex,
    SimplexTopOnly,
    SimplexBottomOnly,
}

impl ScanSideMode {
    #[must_use]
    pub const fn page_count(&self) -> u8 {
        match self {
            Self::Duplex => 2,
            Self::SimplexTopOnly | Self::SimplexBottomOnly => 1,
        }
    }
}

/// Which direction to eject the document, and whether to hold it there.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum EjectMotion {
    ToRear,
    ToFront,
    ToFrontAndHold,
    ToFrontAndRescan,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u32)]
pub enum BootEjectMotion {
    ToRear = 0b00,
    ToFront = 0b01,
    None = 0b10,
}

impl TryFrom<u32> for BootEjectMotion {
    type Error = String;

    fn try_from(value: u32) -> Result<Self, Self::Error> {
        Ok(match value {
            value if value == Self::ToRear as u32 => Self::ToRear,
            value if value == Self::ToFront as u32 => Self::ToFront,
            value if value == Self::None as u32 => Self::None,
            value => return Err(format!("Invalid boot eject motion value: {value}")),
        })
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Version {
    pub product_id: String,
    pub major: String,
    pub minor: String,
    pub cpld_version: String,
}

impl Version {
    #[must_use]
    pub const fn new(
        product_id: String,
        major: String,
        minor: String,
        cpld_version: String,
    ) -> Self {
        Self {
            product_id,
            major,
            minor,
            cpld_version,
        }
    }
}

/// The status of the scanner.
///
/// Note: bit 7 of each byte is always set to 1.
#[derive(Debug, PartialEq, Eq, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[allow(clippy::struct_excessive_bools)]
pub struct Status {
    /// Byte 0, Bit 0 (0x01)
    pub rear_left_sensor_covered: bool,
    /// Byte 0, Bit 1 (0x02) – omitted in `UltraScan`
    pub rear_right_sensor_covered: bool,
    /// Byte 0, Bit 2 (0x04)
    pub brander_position_sensor_covered: bool,
    /// Byte 0, Bit 3 (0x08)
    pub hi_speed_mode: bool,
    /// Byte 0, Bit 4 (0x10)
    pub cover_open: bool,
    /// Byte 0, Bit 5 (0x20) – not defined
    /// `future_use`: bool,
    /// Byte 0, Bit 6 (0x40)
    pub scanner_enabled: bool,

    /// Byte 1, Bit 0 (0x01)
    pub front_left_sensor_covered: bool,
    /// Byte 1, Bit 1 (0x02) – omitted in `UltraScan`
    pub front_m1_sensor_covered: bool,
    /// Byte 1, Bit 2 (0x04) – omitted in `UltraScan`
    pub front_m2_sensor_covered: bool,
    /// Byte 1, Bit 3 (0x08) – omitted in `UltraScan`
    pub front_m3_sensor_covered: bool,
    /// Byte 1, Bit 4 (0x10) – omitted in `UltraScan`
    pub front_m4_sensor_covered: bool,
    /// Byte 1, Bit 5 (0x20) – omitted in Duplex and `UltraScan`
    pub front_m5_sensor_covered: bool,
    /// Byte 1, Bit 6 (0x40) – omitted in Duplex and `UltraScan`
    pub front_right_sensor_covered: bool,

    /// Byte 2, Bit 0 (0x01)
    pub scanner_ready: bool,
    /// Byte 2, Bit 1 (0x02) – com error
    pub xmt_aborted: bool,
    /// Byte 2, Bit 2 (0x04)
    pub document_jam: bool,
    /// Byte 2, Bit 3 (0x08)
    pub scan_array_pixel_error: bool,
    /// Byte 2, Bit 4 (0x10)
    pub in_diagnostic_mode: bool,
    /// Byte 2, Bit 5 (0x20)
    pub document_in_scanner: bool,
    /// Byte 2, Bit 6 (0x40)
    pub calibration_of_unit_needed: bool,
}

impl Status {
    #[allow(clippy::too_many_arguments)]
    #[must_use]
    #[allow(clippy::fn_params_excessive_bools)]
    pub const fn new(
        rear_left_sensor_covered: bool,
        rear_right_sensor_covered: bool,
        brander_position_sensor_covered: bool,
        hi_speed_mode: bool,
        cover_open: bool,
        scanner_enabled: bool,
        front_left_sensor_covered: bool,
        front_m1_sensor_covered: bool,
        front_m2_sensor_covered: bool,
        front_m3_sensor_covered: bool,
        front_m4_sensor_covered: bool,
        front_m5_sensor_covered: bool,
        front_right_sensor_covered: bool,
        scanner_ready: bool,
        xmt_aborted: bool,
        document_jam: bool,
        scan_array_pixel_error: bool,
        in_diagnostic_mode: bool,
        document_in_scanner: bool,
        calibration_of_unit_needed: bool,
    ) -> Self {
        Self {
            rear_left_sensor_covered,
            rear_right_sensor_covered,
            brander_position_sensor_covered,
            hi_speed_mode,
            cover_open,
            scanner_enabled,
            front_left_sensor_covered,
            front_m1_sensor_covered,
            front_m2_sensor_covered,
            front_m3_sensor_covered,
            front_m4_sensor_covered,
            front_m5_sensor_covered,
            front_right_sensor_covered,
            scanner_ready,
            xmt_aborted,
            document_jam,
            scan_array_pixel_error,
            in_diagnostic_mode,
            document_in_scanner,
            calibration_of_unit_needed,
        }
    }

    #[must_use]
    pub const fn rear_sensors_covered(&self) -> bool {
        self.rear_left_sensor_covered && self.rear_right_sensor_covered
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Settings {
    pub dpi_setting: u16,
    pub bits_per_pixel: u16,
    pub total_array_pixels: u16,
    pub num_of_arrays: u16,
    pub calibration_status: CalibrationStatus,
    pub number_of_calibration_tables: Option<u16>,
}

impl Settings {
    #[must_use]
    pub const fn new(
        dpi_setting: u16,
        bits_per_pixel: u16,
        total_array_pixels: u16,
        num_of_arrays: u16,
        calibration_status: CalibrationStatus,
        number_of_calibration_tables: Option<u16>,
    ) -> Self {
        Self {
            dpi_setting,
            bits_per_pixel,
            total_array_pixels,
            num_of_arrays,
            calibration_status,
            number_of_calibration_tables,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub enum CalibrationStatus {
    CalibrationNeeded,
    CalibrationOk,
}

impl TryFrom<u16> for CalibrationStatus {
    type Error = ();

    fn try_from(value: u16) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::CalibrationOk),
            1 => Ok(Self::CalibrationNeeded),
            _ => Err(()),
        }
    }
}

/// Whether double feed calibration uses a single sheet of paper or two.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub enum DoubleFeedDetectionCalibrationType {
    #[serde(rename = "single")]
    SingleSheet,

    #[serde(rename = "double")]
    DoubleSheet,
}

impl TryFrom<u8> for DoubleFeedDetectionCalibrationType {
    type Error = ();

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::SingleSheet),
            2 => Ok(Self::DoubleSheet),
            _ => Err(()),
        }
    }
}

impl From<DoubleFeedDetectionCalibrationType> for u8 {
    fn from(value: DoubleFeedDetectionCalibrationType) -> Self {
        match value {
            DoubleFeedDetectionCalibrationType::SingleSheet => 1,
            DoubleFeedDetectionCalibrationType::DoubleSheet => 2,
        }
    }
}

/// A percentage value clamped to the range 0..=100.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct ClampedPercentage(u8);

impl ClampedPercentage {
    /// Create a new `ClampedPercentage` if the value is in the range 0..=100.
    #[must_use]
    pub const fn new(value: u8) -> Option<Self> {
        if value <= 100 {
            Some(Self(value))
        } else {
            None
        }
    }

    /// Create a new `ClampedPercentage` without checking the value. The
    /// caller must ensure that the value is in the range 0..=100.
    #[must_use]
    pub const fn new_unchecked(value: u8) -> Self {
        Self(value)
    }

    /// Get the value as a percentage.
    ///
    /// # Example
    ///
    /// ```
    /// use pdi_scanner::protocol::types::ClampedPercentage;
    ///
    /// let percentage = ClampedPercentage::new(50).unwrap();
    /// assert_eq!(percentage.value(), 50);
    /// ```
    #[must_use]
    pub const fn value(&self) -> u8 {
        self.0
    }
}

impl TryFrom<u8> for ClampedPercentage {
    type Error = String;

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        Self::new(value).ok_or_else(|| "percentage value out of range".to_string())
    }
}

impl FromStr for ClampedPercentage {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        // drop trailing % if present
        let s = s.trim().trim_end_matches('%').trim();
        let value: u8 = s
            .parse()
            .map_err(|_| "invalid percentage value".to_string())?;
        value.try_into()
    }
}

impl<'de> Deserialize<'de> for ClampedPercentage {
    fn deserialize<D>(deserializer: D) -> Result<ClampedPercentage, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value: u8 = Deserialize::deserialize(deserializer)?;
        value.try_into().map_err(serde::de::Error::custom)
    }
}

#[derive(Debug, Clone, Copy, Default)]
pub enum AutoRunOutAtEndOfScanBehavior {
    #[default]
    HoldPaperInEscrow,
    ContinueMotorsToEjectFromRear,
}

#[derive(Debug, Clone, Copy, Default)]
pub enum PickOnCommandMode {
    #[default]
    FeederStaysEnabledBetweenScans,
    FeederMustBeReenabledBetweenScans,
}

#[derive(Debug, Clone, Copy, Default)]
pub enum DoubleFeedDetectionMode {
    #[default]
    Disabled,
    RejectDoubleFeeds,
}

#[derive(Debug, Clone, Copy, Default)]
pub enum FeederMode {
    #[default]
    Disabled,
    AutoScanSheets,
}

#[derive(Debug, Clone, Copy, Default)]
pub enum EjectPauseMode {
    #[default]
    DoNotCheckForInputPaper,
    PauseWhileInputPaperDetected,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_clamped_percentage() {
        assert_eq!(
            ClampedPercentage::from_str("0"),
            Ok(ClampedPercentage::new_unchecked(0))
        );
        assert_eq!(
            ClampedPercentage::from_str("100"),
            Ok(ClampedPercentage::new_unchecked(100))
        );
        assert_eq!(
            ClampedPercentage::from_str("50%"),
            Ok(ClampedPercentage::new_unchecked(50))
        );
        assert_eq!(
            ClampedPercentage::from_str("50 %"),
            Ok(ClampedPercentage::new_unchecked(50))
        );
        assert_eq!(
            ClampedPercentage::from_str("50% "),
            Ok(ClampedPercentage::new_unchecked(50))
        );
        assert_eq!(
            ClampedPercentage::from_str("50 % "),
            Ok(ClampedPercentage::new_unchecked(50))
        );
        assert_eq!(
            ClampedPercentage::from_str("101"),
            Err("percentage value out of range".to_string())
        );
        assert_eq!(
            ClampedPercentage::from_str("50.0"),
            Err("invalid percentage value".to_string())
        );
    }
}
