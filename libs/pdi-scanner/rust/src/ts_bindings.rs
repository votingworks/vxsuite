use std::{fs, path::Path};

use pdi_scanner::{
    client::DoubleFeedDetectionCalibrationConfig,
    protocol::types::{ClampedPercentage, DoubleFeedDetectionCalibrationType, EjectMotion, Status},
};
use ts_rs::{Config, TS};

use super::{Command, ErrorCode, Event, Message, Response};

const BINDINGS_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/ts/pdictl_protocol.ts");

fn declare<T: TS>(cfg: &Config) -> String {
    let docs = T::docs().unwrap_or_default();
    format!("{docs}export {}\n", T::decl(cfg))
}

fn generate() -> String {
    let cfg = Config::new();
    let declarations = [
        declare::<Command>(&cfg),
        declare::<Message>(&cfg),
        declare::<Response>(&cfg),
        declare::<Event>(&cfg),
        declare::<ErrorCode>(&cfg),
        declare::<Status>(&cfg),
        declare::<EjectMotion>(&cfg),
        declare::<DoubleFeedDetectionCalibrationType>(&cfg),
        declare::<DoubleFeedDetectionCalibrationConfig>(&cfg),
        declare::<ClampedPercentage>(&cfg),
    ];
    format!(
        "// Generated from `rust/src/main.rs` by `cargo test`; do not edit.\n\
         // Run `UPDATE_TS_BINDINGS=1 cargo test ts_bindings` to regenerate.\n\
         /* eslint-disable */\n\n{}",
        declarations.join("\n")
    )
}

#[test]
fn ts_bindings_are_current() {
    let path = Path::new(BINDINGS_PATH);
    let generated = generate();
    if std::env::var_os("UPDATE_TS_BINDINGS").is_some() {
        fs::write(path, generated).expect("write TypeScript bindings");
        return;
    }
    let current = fs::read_to_string(path).unwrap_or_default();
    assert!(
        current == generated,
        "{} is out of date; run `UPDATE_TS_BINDINGS=1 cargo test ts_bindings`",
        path.display()
    );
}
