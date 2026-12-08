//! `deskpro-diag`: diagnostics for the `DeskPro` driver.
//!
//! ```sh
//! cargo run --example deskpro-diag -- probe        # can the driver load here?
//! cargo run --example deskpro-diag -- info         # versions and live status
//! cargo run --example deskpro-diag -- profile      # dump the active profile
//! cargo run --example deskpro-diag -- watch        # stream control messages and images
//! cargo run --example deskpro-diag -- scan         # start a batch and stream what comes back
//! ```

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use clap::{Parser, Subcommand};
use deskpro_scanner::driver::{self, ApiState, Driver, Event, OperationalState, ProfileSchema};
use deskpro_scanner::ffi;

#[derive(Debug, Parser)]
#[command(
    name = "deskpro-diag",
    about = "Diagnostics for the InoTec DeskPro driver"
)]
struct Args {
    /// Path to the vendor `libinoapi.so`.
    #[clap(long, env = ffi::LIBRARY_PATH_ENV, default_value = ffi::DEFAULT_LIBRARY_PATH)]
    library: PathBuf,

    /// Identification string passed to `ScannerConnect`.
    #[clap(long, default_value = "deskpro-diag")]
    app_id: String,

    /// Profile schema version to declare to `ScannerConnect` (its undocumented second argument).
    /// 0 is the header-documented "lite" mode, in which `SetScannerSetup` is refused.
    #[clap(long, default_value_t = ProfileSchema::CURRENT.version)]
    schema: i32,

    /// Oldest profile schema version to accept (`ScannerConnect`'s third argument).
    #[clap(long, default_value_t = ProfileSchema::CURRENT.minimum)]
    schema_min: i32,

    #[command(subcommand)]
    command: DiagCommand,
}

#[derive(Debug, Subcommand)]
enum DiagCommand {
    /// Report whether the driver can be loaded here, and why not if it cannot. Does not connect
    /// to a scanner, so it is useful on a bare workstation.
    Probe,

    /// Connect and print the driver version, scanner version and live status.
    Info,

    /// Dump the active profile as the driver's `Section_field = value` text.
    Profile {
        /// Write to this file instead of stdout.
        #[clap(long)]
        out: Option<PathBuf>,
    },

    /// Stream control messages, log lines and image metadata for `--seconds`.
    Watch {
        /// Stop after this many seconds.
        #[clap(long, default_value = "60")]
        seconds: u64,

        /// Write each image's bytes to this directory as `<seqId>-<side>.bin`.
        #[clap(long)]
        save_images: Option<PathBuf>,
    },

    /// `SetReady(1)`, `ScanStart`, then stream like `watch` until the batch ends; `ScanStop` at the end.
    Scan {
        /// Stop after this many seconds even if the batch hasn't ended.
        #[clap(long, default_value = "60")]
        timeout: u64,

        /// Write each image's bytes to this directory as `<seqId>-<side>.bin`.
        #[clap(long)]
        save_images: Option<PathBuf>,

        /// Send this profile file with `SetScannerSetup` first.
        #[clap(long)]
        profile_file: Option<PathBuf>,

        /// Activate this stored profile with `SelectScannerSetup` first.
        #[clap(long)]
        select: Option<String>,

        /// Call `SetNumberOfSheets` with this count before starting.
        #[clap(long)]
        sheets: Option<u32>,

        /// Wait this long after `SetReady(1)` before `ScanStart`.
        #[clap(long, default_value = "0")]
        start_delay_ms: u64,

        /// Skip `SetReady(1)`.
        #[clap(long)]
        no_ready: bool,

        /// Skip `ScanStart`: prepare the scanner and wait for it to start on its own (the play
        /// button).
        #[clap(long)]
        no_start: bool,

        /// Set the back imprinter template (`SetPrinterString`) after the profile.
        #[clap(long)]
        back_text: Option<String>,

        /// Set Counter 1 (`SetCounter(0, …)`) after the profile.
        #[clap(long, value_parser = clap::value_parser!(u32).range(0..=0x7fff_ffff))]
        counter1: Option<u32>,
    },

    /// List the profiles the scanner holds (`GetScannerSetupListSync`).
    Profiles,

    /// Dump the scanner's default profile (`GetScannerSetupDefault`).
    DefaultProfile {
        /// Write to this file instead of stdout.
        #[clap(long)]
        out: Option<PathBuf>,
    },

    /// Activate a stored profile by name (`SelectScannerSetup`).
    Select { name: String },

    /// Send a profile file to the scanner (`SetScannerSetup`).
    SetProfile { file: PathBuf },

    /// Pull the scanner's log files into a directory (`GetLastLogs` / `GetAllLogs`).
    Logs {
        /// Directory to write into.
        #[clap(long, default_value = "./scanner-logs")]
        out: PathBuf,

        /// Every log file, not just the latest.
        #[clap(long)]
        all: bool,

        /// Give up after this many seconds.
        #[clap(long, default_value = "120")]
        timeout: u64,
    },
}

fn main() -> color_eyre::Result<()> {
    color_eyre::install()?;
    let args = Args::parse();

    match &args.command {
        DiagCommand::Probe => probe(&args.library),
        DiagCommand::Info => info(&args),
        DiagCommand::Profile { out } => profile(&args, out.as_deref()),
        DiagCommand::Watch {
            seconds,
            save_images,
        } => watch(&args, *seconds, save_images.as_deref(), None),
        DiagCommand::Scan {
            timeout,
            save_images,
            profile_file,
            select,
            sheets,
            start_delay_ms,
            no_ready,
            no_start,
            back_text,
            counter1,
        } => watch(
            &args,
            *timeout,
            save_images.as_deref(),
            Some(&ScanSetup {
                profile_file: profile_file.as_deref(),
                select: select.as_deref(),
                sheets: *sheets,
                start_delay: Duration::from_millis(*start_delay_ms),
                ready: !no_ready,
                start: !no_start,
                back_text: back_text.as_deref(),
                counter1: *counter1,
            }),
        ),
        DiagCommand::Profiles => {
            let (driver, _events) = connect(&args)?;
            print!("{}", driver.profile_list()?);
            Ok(())
        }
        DiagCommand::DefaultProfile { out } => {
            let (driver, _events) = connect(&args)?;
            write_profile(&driver.default_profile()?, out.as_deref())
        }
        DiagCommand::Select { name } => {
            let (driver, _events) = connect(&args)?;
            driver.select_profile(name)?;
            println!("SelectScannerSetup({name:?}) ok");
            Ok(())
        }
        DiagCommand::SetProfile { file } => {
            let (driver, _events) = connect(&args)?;
            driver.set_profile(&std::fs::read_to_string(file)?)?;
            println!("SetScannerSetup({}) ok", file.display());
            Ok(())
        }
        DiagCommand::Logs { out, all, timeout } => logs(&args, out, *all, *timeout),
    }
}

/// Libraries `libinoapi.so` `dlopen`s at runtime, from its own directory.
const RUNTIME_DEPENDENCIES: &[(&str, &str)] = &[
    ("libinousb.so", "USB transport"),
    (
        "libinoui.so",
        "local GUI; links Qt's xcb/wayland stack, so keep `[GUI] local=off` on a headless host",
    ),
];

fn probe(path: &Path) -> color_eyre::Result<()> {
    println!("library path: {}", path.display());
    if path.exists() {
        println!("  exists:     yes");
    } else {
        println!("  exists:     NO — is the driver installed? (install_scamaxusb3.sh)");
    }

    let config = Path::new("/opt/inotec/scamaxusb3/conf/config.ini");
    println!(
        "config.ini:   {} ({})",
        config.display(),
        if config.exists() {
            "present"
        } else {
            "missing"
        }
    );

    let library_dir = path.parent().unwrap_or(Path::new("."));
    for (name, note) in RUNTIME_DEPENDENCIES {
        let present = if library_dir.join(name).exists() {
            "present"
        } else {
            "MISSING"
        };
        println!("dlopen dep:   {name} ({present}) — {note}");
    }

    print!("loading...    ");
    std::io::stdout().flush()?;
    // SAFETY: `Symbols` mirrors the driver's own headers.
    match unsafe { ffi::Symbols::load(path) } {
        Ok(_) => println!("ok, all entry points resolved"),
        Err(error) => {
            println!("FAILED");
            let text = ffi::describe(&error);
            println!("  {text}");
            if text.contains("version `GLIBC") {
                println!(
                    "  → this host's C/C++ runtime is older than the one the driver was built \
                     against"
                );
            }
        }
    }
    Ok(())
}

fn connect(args: &Args) -> color_eyre::Result<(Driver, std::sync::mpsc::Receiver<Event>)> {
    Driver::connect_with_schema(
        &args.library,
        &args.app_id,
        ProfileSchema {
            version: args.schema,
            minimum: args.schema_min,
        },
    )
    .map_err(|error| {
        color_eyre::eyre::eyre!(
            "{error}\n\nrun `deskpro-diag probe` for why the driver may not load"
        )
    })
}

fn info(args: &Args) -> color_eyre::Result<()> {
    let (driver, _events) = connect(args)?;
    println!("api version:     {}", driver.api_version()?);
    println!("scanner version: {}", driver.scanner_version()?);

    let status = driver.status();
    println!(
        "state:               {} ({})",
        status.state,
        ApiState::from(status.state)
    );
    println!(
        "operational state:   {} ({})",
        status.operational_state,
        OperationalState::from(i64::from(status.operational_state))
    );
    println!("images available:    {}", status.images_available);
    println!("feeder loaded:       {}", status.feeder_loaded);
    println!("next feeder loaded:  {}", status.next_feeder_loaded);
    println!("feeder side:         {}", status.feeder_side);
    Ok(())
}

fn profile(args: &Args, out: Option<&Path>) -> color_eyre::Result<()> {
    let (driver, _events) = connect(args)?;
    write_profile(&driver.profile()?, out)
}

fn write_profile(profile: &str, out: Option<&Path>) -> color_eyre::Result<()> {
    match out {
        Some(path) => {
            std::fs::write(path, profile)?;
            println!("wrote {} bytes to {}", profile.len(), path.display());
        }
        None => println!("{profile}"),
    }
    Ok(())
}

struct ScanSetup<'a> {
    profile_file: Option<&'a Path>,
    select: Option<&'a str>,
    sheets: Option<u32>,
    start_delay: Duration,
    ready: bool,
    start: bool,
    back_text: Option<&'a str>,
    counter1: Option<u32>,
}

fn prepare_imprinter(driver: &Driver, setup: &ScanSetup<'_>) -> Result<(), driver::Error> {
    if let Some(text) = setup.back_text {
        driver.set_printer_string(driver::ImprinterSide::Back, text)?;
    }
    if let Some(value) = setup.counter1 {
        driver.set_counter(0, value)?;
    }
    Ok(())
}

fn start_scan(
    driver: &Driver,
    events: &std::sync::mpsc::Receiver<Event>,
    setup: &ScanSetup<'_>,
    save_images: Option<&Path>,
    batch: &mut BatchTracker,
) -> color_eyre::Result<()> {
    let drain = |batch: &mut BatchTracker| -> color_eyre::Result<()> {
        std::thread::sleep(Duration::from_millis(200));
        while let Ok(event) = events.try_recv() {
            print_event(&event, save_images)?;
            batch.observe(&event);
        }
        Ok(())
    };
    let mut run = |name: String, result: Result<(), driver::Error>| {
        if let Err(error) = result {
            drain(batch).ok();
            return Err(color_eyre::eyre::eyre!("{name} failed: {error}"));
        }
        println!("{name} ok");
        drain(batch)
    };
    let profile = setup
        .profile_file
        .map(std::fs::read_to_string)
        .transpose()?;
    run(
        format!("SetScannerSetup({:?})", setup.profile_file),
        profile.map_or(Ok(()), |profile| driver.set_profile(&profile)),
    )?;
    run(
        format!("SelectScannerSetup({:?})", setup.select),
        setup
            .select
            .map_or(Ok(()), |name| driver.select_profile(name)),
    )?;
    run(
        format!(
            "SetPrinterString(back, {:?}), SetCounter(0, {:?})",
            setup.back_text, setup.counter1
        ),
        prepare_imprinter(driver, setup),
    )?;
    run(
        format!("SetNumberOfSheets({:?})", setup.sheets),
        setup
            .sheets
            .map_or(Ok(()), |n| driver.set_number_of_sheets(n)),
    )?;
    run(
        format!(
            "SetReady(1) [{}]",
            if setup.ready { "on" } else { "skipped" }
        ),
        if setup.ready {
            driver.set_ready(true)
        } else {
            Ok(())
        },
    )?;
    let start = if setup.start {
        std::thread::sleep(setup.start_delay);
        driver.scan_start()
    } else {
        Ok(())
    };
    run(
        format!(
            "ScanStart after {:?} [{}]",
            setup.start_delay,
            if setup.start { "on" } else { "skipped" }
        ),
        start,
    )?;
    Ok(())
}

fn watch(
    args: &Args,
    seconds: u64,
    save_images: Option<&Path>,
    scan: Option<&ScanSetup<'_>>,
) -> color_eyre::Result<()> {
    let (driver, events) = connect(args)?;
    if let Some(directory) = save_images {
        std::fs::create_dir_all(directory)?;
    }
    println!("status after connect {:?}", driver.status());
    let mut batch = BatchTracker::default();
    if let Some(setup) = scan {
        start_scan(&driver, &events, setup, save_images, &mut batch)?;
    }

    let deadline = Instant::now() + Duration::from_secs(seconds);
    if scan.is_some() {
        println!("watching for up to {seconds}s or until the batch ends; feed sheets now");
    } else {
        println!("watching for {seconds}s; feed sheets now");
    }
    stream(
        &events,
        deadline,
        save_images,
        scan.is_some().then_some(&mut batch),
    )?;

    if scan.is_some() {
        match driver.scan_stop() {
            Ok(()) => println!("ScanStop ok"),
            Err(error) => println!("ScanStop failed: {error}"),
        }
        stream(
            &events,
            Instant::now() + Duration::from_secs(3),
            save_images,
            None,
        )?;
    }
    println!("done; final status {:?}", driver.status());
    Ok(())
}

fn logs(args: &Args, out: &Path, all: bool, seconds: u64) -> color_eyre::Result<()> {
    let (driver, events) = connect(args)?;
    std::fs::create_dir_all(out)?;
    let out = std::fs::canonicalize(out)?;
    driver.fetch_logs(&out, all)?;
    println!(
        "requested {} logs into {}",
        if all { "all" } else { "last" },
        out.display()
    );

    let deadline = Instant::now() + Duration::from_secs(seconds);
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        let Ok(event) = events.recv_timeout(remaining) else {
            break;
        };
        print_event(&event, None)?;
        if matches!(&event, Event::Control(c) if c.ctype == ffi::CTYPE_INOUI_TRANSFERFINISHED) {
            break;
        }
    }
    for entry in std::fs::read_dir(&out)? {
        let entry = entry?;
        println!(
            "  {} ({} bytes)",
            entry.file_name().to_string_lossy(),
            entry.metadata()?.len()
        );
    }
    Ok(())
}

/// Prints events until `deadline`, or shortly after `batch` finishes.
fn stream(
    events: &std::sync::mpsc::Receiver<Event>,
    deadline: Instant,
    save_images: Option<&Path>,
    mut batch: Option<&mut BatchTracker>,
) -> color_eyre::Result<()> {
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        let timeout = if batch.as_ref().is_some_and(|batch| batch.finished()) {
            remaining.min(BATCH_END_GRACE)
        } else {
            remaining
        };
        let Ok(event) = events.recv_timeout(timeout) else {
            break;
        };
        print_event(&event, save_images)?;
        if let Some(batch) = batch.as_mut() {
            batch.observe(&event);
        }
    }
    if batch.is_some_and(|batch| batch.finished()) {
        println!("feeder empty and scanner ready; batch finished");
    }
    Ok(())
}

/// How long to keep listening for trailing images once a batch looks finished.
const BATCH_END_GRACE: Duration = Duration::from_secs(1);

/// Recognizes the end of a batch: it was scanning, the feeder is empty and the scanner is ready.
#[derive(Default)]
struct BatchTracker {
    scanned: bool,
    feeder_empty: bool,
    ready: bool,
}

impl BatchTracker {
    fn observe(&mut self, event: &Event) {
        let Event::Control(control) = event else {
            return;
        };
        match control.ctype {
            ffi::CTYPE_STATUS => {
                let state = ApiState::from(control.num_data);
                self.scanned |= state == ApiState::Scanning;
                self.ready = state == ApiState::Ready;
            }
            ffi::CTYPE_FEEDER => self.feeder_empty = control.num_data == 0,
            _ => {}
        }
    }

    fn finished(&self) -> bool {
        self.scanned && self.feeder_empty && self.ready
    }
}

fn print_event(event: &Event, save_images: Option<&Path>) -> color_eyre::Result<()> {
    match event {
        Event::Log(message) => println!("log      {message}"),
        Event::Control(control) => println!(
            "control  ctype={} num={} str={:?}",
            control.ctype,
            control.num_data,
            control.str_data_lossy()
        ),
        Event::IncompatibleImage(size) => println!(
            "image    INCOMPATIBLE: driver sent {size} bytes of ImageInfo_t, we expect {}",
            size_of::<ffi::ImageInfo_t>()
        ),
        Event::Image(image) => {
            println!(
                "image    seq={} side={:?} {}x{} {}bpp res={} fmt={:?} bytes={} endorser={:?}/{:?} counters={:?} doubleFeed={:?} output={:?}",
                image.seq_id(),
                image.scan_side(),
                image.pixels_per_line(),
                image.lines(),
                image.bits_per_pixel(),
                image.resolution(),
                image.file_format(),
                image.data().len(),
                image.endorser_front_text(),
                image.endorser_back_text(),
                image.counters(),
                image.double_feed(),
                image.output()
            );
            if let Some(directory) = save_images {
                let name =
                    directory.join(format!("{}-{:?}.bin", image.seq_id(), image.scan_side()));
                std::fs::write(&name, image.data())?;
                println!("         saved {}", name.display());
            }
        }
    }
    Ok(())
}
