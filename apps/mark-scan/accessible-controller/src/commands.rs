use crc::{CRC_16_XMODEM, Crc};
use evdev::KeyCode;

use crate::device::{Action, Button};

const CRC: Crc<u16> = Crc::<u16>::new(&CRC_16_XMODEM);

#[derive(Debug, thiserror::Error)]
pub enum CommandError {
    #[error("Unexpected command data length: {0}")]
    UnexpectedPacketSize(usize),
    #[error("Unexpected data length reported: {0}")]
    UnexpectedDataLength(usize),
    #[error("Invalid command received: {0}")]
    InvalidCommand(u8),
    #[error("Invalid action received: {0}")]
    InvalidAction(u8),
    #[error("Button value invalid: {0}")]
    InvalidButton(u8),
    #[error("Invalid CRC16 value: expected {expected:x}, actual {actual:x}")]
    InvalidCrc { expected: u16, actual: u16 },
}

#[derive(Debug, Clone, Copy)]
#[repr(u8)]
enum CommandId {
    Echo = 0x10,
    ButtonStatus = 0x30,
}

#[derive(Debug)]
pub struct EchoCommand<'a> {
    payload: &'a [u8],
}

impl<'a> EchoCommand<'a> {
    pub const fn new(payload: &'a [u8]) -> Self {
        Self { payload }
    }
}

impl From<EchoCommand<'_>> for Vec<u8> {
    fn from(command: EchoCommand) -> Self {
        let payload_length = u16::try_from(command.payload.len()).expect("Payload too large");
        let mut bytes = Self::new();
        bytes.push(CommandId::Echo as u8);
        bytes.extend_from_slice(&payload_length.to_be_bytes());
        bytes.extend(command.payload);
        bytes.extend_from_slice(&CRC.checksum(&bytes).to_be_bytes());
        bytes
    }
}

/// Validates a packet's framing and returns its payload.
///
/// 1 byte command ID, 2 bytes payload length (BE), payload, 2 bytes CRC (BE)
fn parse_payload(bytes: &[u8], command_id: CommandId) -> Result<&[u8], CommandError> {
    let Some((&[id, length_high, length_low], payload_and_crc)) = bytes.split_first_chunk() else {
        return Err(CommandError::UnexpectedPacketSize(bytes.len()));
    };
    let Some((payload, crc)) = payload_and_crc.split_last_chunk() else {
        return Err(CommandError::UnexpectedPacketSize(bytes.len()));
    };

    if id != command_id as u8 {
        return Err(CommandError::InvalidCommand(id));
    }

    let payload_length = usize::from(u16::from_be_bytes([length_high, length_low]));
    if payload_length != payload.len() {
        return Err(CommandError::UnexpectedDataLength(payload_length));
    }

    let expected = u16::from_be_bytes(*crc);
    let actual = CRC.checksum(&bytes[..bytes.len() - crc.len()]);
    if expected != actual {
        return Err(CommandError::InvalidCrc { expected, actual });
    }

    Ok(payload)
}

impl<'a> TryFrom<&'a [u8]> for EchoCommand<'a> {
    type Error = CommandError;

    fn try_from(bytes: &'a [u8]) -> Result<Self, Self::Error> {
        Ok(Self {
            payload: parse_payload(bytes, CommandId::Echo)?,
        })
    }
}

#[derive(Debug)]
pub struct ButtonStatusCommand {
    pub button: Button,
    pub action: Action,
}

impl From<ButtonStatusCommand> for Vec<u8> {
    fn from(command: ButtonStatusCommand) -> Self {
        let mut bytes = Self::new();
        bytes.push(CommandId::ButtonStatus as u8);
        bytes.extend_from_slice(&2u16.to_be_bytes());
        bytes.push(command.button as u8);
        bytes.push(command.action as u8);
        bytes.extend_from_slice(&CRC.checksum(&bytes).to_be_bytes());
        bytes
    }
}

impl TryFrom<&[u8]> for ButtonStatusCommand {
    type Error = CommandError;

    // The expected format of a data packet for key status command is 7 bytes total:
    // 1 byte command ID, constant 0x30
    // 2 bytes payload size, constant 0x0002
    // 1 byte key ID
    // 1 byte key status
    // 2 bytes CRC validation value
    fn try_from(bytes: &[u8]) -> Result<Self, Self::Error> {
        let payload = parse_payload(bytes, CommandId::ButtonStatus)?;
        let &[button, action] = payload else {
            return Err(CommandError::UnexpectedDataLength(payload.len()));
        };

        let button =
            Button::try_from(button).map_err(|err| CommandError::InvalidButton(err.number))?;
        let action =
            Action::try_from(action).map_err(|err| CommandError::InvalidAction(err.number))?;

        Ok(Self { button, action })
    }
}

pub fn handle_command(data: &[u8]) -> Result<Option<(KeyCode, bool)>, CommandError> {
    let ButtonStatusCommand { button, action } = data.try_into()?;

    let key: KeyCode;
    let mut send_shift: bool = false;
    match action {
        Action::Pressed => match button {
            Button::Select => {
                key = KeyCode::KEY_ENTER;
            }
            Button::Left => {
                key = KeyCode::KEY_LEFT;
            }
            Button::Right => {
                key = KeyCode::KEY_RIGHT;
            }
            Button::Up => {
                key = KeyCode::KEY_UP;
            }
            Button::Down => {
                key = KeyCode::KEY_DOWN;
            }
            Button::Help => {
                send_shift = true;
                key = KeyCode::KEY_R;
            }
            Button::RateDown => {
                key = KeyCode::KEY_COMMA;
            }
            Button::RateUp => {
                key = KeyCode::KEY_DOT;
            }
            Button::VolumeDown => {
                key = KeyCode::KEY_MINUS;
            }
            Button::VolumeUp => {
                key = KeyCode::KEY_EQUAL;
            }
            Button::Pause => {
                send_shift = true;
                key = KeyCode::KEY_P;
            }
        },
        Action::Released => {
            // Button release is a no-op since we already sent the keypress event
            return Ok(None);
        }
    }
    Ok(Some((key, send_shift)))
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use core::panic;

    use proptest::prelude::*;

    use super::*;

    fn packet(command_id: u8, payload: &[u8]) -> Vec<u8> {
        let mut bytes = vec![command_id];
        bytes.extend(u16::try_from(payload.len()).unwrap().to_be_bytes());
        bytes.extend(payload);
        bytes.extend(CRC.checksum(&bytes).to_be_bytes());
        bytes
    }

    #[test]
    fn test_handle_command_packet_length_error() {
        let bad_data = [0x01];
        match handle_command(&bad_data) {
            Err(CommandError::UnexpectedPacketSize(size)) => assert_eq!(size, 1),
            result => panic!("Unexpected result: {result:?}"),
        }
    }

    #[test]
    fn test_handle_command_data_length() {
        let bad_data_length: u8 = 0x03;
        let bad_data = [0x30, 0x00, bad_data_length, 0x00, 0x00, 0x00, 0x00];
        match handle_command(&bad_data) {
            Err(CommandError::UnexpectedDataLength(length)) => {
                assert_eq!(length, usize::from(bad_data_length));
            }
            result => panic!("Unexpected result: {result:?}"),
        }
    }

    #[test]
    fn test_handle_command_success_with_shift() {
        let data = [
            0x30,
            0x00,
            0x02,
            Button::Help as u8,
            Action::Pressed as u8,
            0xc8,
            0x37,
        ];
        assert_eq!(
            handle_command(&data).unwrap().unwrap(),
            (KeyCode::KEY_R, true)
        );
    }

    #[test]
    fn test_handle_command_success_no_shift() {
        let data = [
            0x30,
            0x00,
            0x02,
            Button::Left as u8,
            Action::Pressed as u8,
            0xd8,
            0x09,
        ];
        assert_eq!(
            handle_command(&data).unwrap().unwrap(),
            (KeyCode::KEY_LEFT, false)
        );
    }

    #[test]
    fn test_handle_command_payload_too_short() {
        for payload in [&[][..], &[Button::Left as u8]] {
            match handle_command(&packet(CommandId::ButtonStatus as u8, payload)) {
                Err(CommandError::UnexpectedDataLength(length)) => {
                    assert_eq!(length, payload.len());
                }
                result => panic!("Unexpected result: {result:?}"),
            }
        }
    }

    proptest! {
        #[test]
        fn test_handle_command_never_panics_on_malformed_packets(
            payload_length in 0u16..8,
            rest in prop::collection::vec(any::<u8>(), 0..10),
        ) {
            let mut bytes = vec![CommandId::ButtonStatus as u8];
            bytes.extend(payload_length.to_be_bytes());
            bytes.extend(rest);
            for end in 0..=bytes.len() {
                let _ = handle_command(&bytes[..end]);
            }
        }

        #[test]
        fn test_handle_command_accepts_only_known_buttons_and_actions(
            payload in prop::collection::vec(0u8..16, 0..5),
        ) {
            let is_valid = matches!(
                payload[..],
                [button, action]
                    if Button::try_from(button).is_ok() && Action::try_from(action).is_ok()
            );
            let result = handle_command(&packet(CommandId::ButtonStatus as u8, &payload));
            prop_assert_eq!(result.is_ok(), is_valid);
        }

        #[test]
        fn test_echo_command_round_trip(payload in prop::collection::vec(any::<u8>(), 0..64)) {
            let bytes: Vec<u8> = EchoCommand::new(&payload).into();
            let decoded = EchoCommand::try_from(&bytes[..]).unwrap();
            prop_assert_eq!(decoded.payload, &payload[..]);
        }
    }
}
