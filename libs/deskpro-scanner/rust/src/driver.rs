//! Safe wrapper around the `InoTec` driver.
//!
//! The vendor structs are packed, so they are copied out with `read_unaligned`. Buffer ownership
//! differs per callback: control messages and images are ours to free, log strings are not.
//! Callbacks carry no user data, so at most one [`Driver`] exists per process.

#![allow(clippy::missing_errors_doc)]

use std::borrow::Cow;
use std::ffi::{CStr, CString, NulError, OsStr, c_char, c_void};
use std::fmt;
use std::marker::PhantomData;
use std::os::unix::ffi::OsStrExt;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Mutex, PoisonError};

use crate::ffi::{self, LoadError, Symbols, vendor_heap};

/// A non-zero return code from the library.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct ErrorCode(pub u32);

impl ErrorCode {
    /// The header's `ERR_*` name; second-endpoint codes map to their base USB error.
    #[must_use]
    pub fn name(self) -> Option<&'static str> {
        Self::describe(self.0).map(|(name, _)| name)
    }

    /// The header's comment for this code.
    #[must_use]
    pub fn description(self) -> Option<&'static str> {
        Self::describe(self.0).map(|(_, description)| description)
    }

    #[must_use]
    pub fn is_second_endpoint(self) -> bool {
        let base = self.0.wrapping_sub(ffi::ERR_SECOND_ENDPOINT_OFFSET);
        (ffi::ERR_CYAPI..=ffi::ERR_ENDPOINT_HALTED).contains(&base)
    }
}

/// Generates [`ErrorCode::describe`] from the header's `ERR_*` names and comments.
macro_rules! error_codes {
    ($($name:ident => $description:literal,)*) => {
        impl ErrorCode {
            #[allow(clippy::wildcard_imports)]
            fn describe(code: u32) -> Option<(&'static str, &'static str)> {
                use ffi::*;
                match code {
                    $($name => Some((stringify!($name), $description)),)*
                    other if ErrorCode(other).is_second_endpoint() => {
                        Self::describe(other - ERR_SECOND_ENDPOINT_OFFSET)
                    }
                    _ => None,
                }
            }
        }
    };
}

error_codes! {
    ERR_NOERROR => "No Error",
    ERR_CYAPI => "Cypress API not found, maybe CyUSB3.dll missing in the system",
    ERR_FX3 => "No FX3 USB device found attached to the CyUsb driver",
    ERR_VID_PID => "Product and/or vendor ID didn't match",
    ERR_EP => "EP BulkIn and BulkOut expected but missing",
    ERR_DEVICE_CLOSED => "USB device was closed - no IO operation possible",
    ERR_XFERIN_THREAD => "Thread for Data Transfer In could not be started",
    ERR_WRONG_OBJ_PTR => "DataObject's pointer is invalid",
    ERR_WRONG_OBJ_INOSID => "DataObject doesn't have the correct inoSID at beginning",
    ERR_WRONG_OBJ_LEN => "DataObject's inoLEN is invalid",
    ERR_XFEROUT_TIMEOUT => "TimeOut occured while transfer to Scanner",
    ERR_WRONG_CB_PTR => "SetCB_DataInUsb got invalid function pointer",
    ERR_BEGINDATAXFER => "Error BeginDataTransfer",
    ERR_DO_MORE_DATA_THAN_INOLEN => "There were more bytes received than expected by the Data Objects inoLEN",
    ERR_DO_WRONG_INOLEN => "inoLEN of the received Data Object to small or not a multiple of 4",
    ERR_DO_WRONG_INOSID => "inoSID of the received Data Object didn't match",
    ERR_DO_TIMEOUT => "A timeout occured for the received Data Objects inoTIM",
    ERR_PACKET_LARGER_THAN_INOLEN => "A single USB packet was larger than inoLEN",
    ERR_UNEXPECTED_SHORT_PACKET => "A short packet was detected and the DataObject will be finished but inoLEN bytes not reached",
    ERR_CRC_MISMATCH => "The received Data Objects inoCRC mismatches the calculated CRC",
    ERR_ENDPOINT_HALTED => "Error BeginDataTransfer, Status Endpoint Halted",
    ERR_INOUSB => "InoUsb module not found",
    ERR_INOUSB_FUNC_MISS => "InoUsb module function missing",
    ERR_INOUI => "InoUI module not found",
    ERR_INOUI_FUNC_MISS => "InoUI module function missing",
    ERR_CB_THREAD => "InoApi Thread for Callback function could not be started",
    ERR_NOT_CONNECTED => "Scanner not connected",
    ERR_WRONG_STATE => "Previous Function called in wrong state, see Error Text CStrData for more information",
    ERR_SEQUENCE_ERROR => "Function called at wrong time",
    ERR_TIMEOUT => "A Timeout in response from scanner occurred",
    ERR_ANSWER => "Wrong answer from scanner",
    ERR_VERSION_MISMATCH => "Version of API does not match to Application or Scanner",
    ERR_NOT_ALLOWED => "Function call not allowed",
    ERR_WRONG_PARAM => "Wrong parameter for function call",
    ERR_INTERNAL_ERROR => "Internal API error",
    ERR_UI_CREATION => "UI / dialog cannot be created",
    ERR_INOAPI => "InoApi module not found",
    ERR_INOAPI_FUNC_MIS => "InoApi module function missing",
    ERR_INOUI_PATH_MIS => "Folder for local profiles not accessible",
    ERR_SCANNER_NOTCONNECTED => "Scanner not connected",
    ERR_SCANNER_NOCONFIG => "Scanner has no config/profile",
    ERR_SCANNER_NOTREADY => "Scanner not ready",
    ERR_SCANNER_CONNECTED => "Scanner already connected",
    ERR_SCANNER_INVALIDCONFIG => "config/profile is invalid",
    ERR_SCANNER_OUTDATEDPC => "PC is outdated",
    ERR_SCANNER_OUTDATEDSCANNER => "Scanner is outdated",
    ERR_SCANNER_NOSCHEMA => "PC submitted schema version",
    ERR_SCANNER_NOTIDLE => "Scanner is not idle",
    ERR_SCANNER_ISSCANNING => "Scanner is scanning",
    ERR_SCANNER_NOTSCANNING => "Scanner is not scanning",
    ERR_SCANNER_ERRORACTIVE => "Error active on scanner",
    ERR_SCANNER_EDITING => "User editing",
    ERR_SCANNER_UNSUPPORTEDFEATURE => "Feature not supported by scanner",
}

impl fmt::Debug for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.name() {
            Some(name) if self.is_second_endpoint() => {
                write!(
                    f,
                    "ErrorCode({} = {name} + ERR_SECOND_ENDPOINT_OFFSET)",
                    self.0
                )
            }
            Some(name) => write!(f, "ErrorCode({} = {name})", self.0),
            None => write!(f, "ErrorCode({})", self.0),
        }
    }
}

impl fmt::Display for ErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match Self::describe(self.0) {
            Some((name, description)) if self.is_second_endpoint() => {
                write!(
                    f,
                    "{name} (second endpoint, code {}): {description}",
                    self.0
                )
            }
            Some((name, description)) => write!(f, "{name} ({}): {description}", self.0),
            None => write!(f, "unknown InoTec error code {}", self.0),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{function} failed: {code}")]
    Api {
        function: &'static str,
        code: ErrorCode,
    },

    #[error("a Driver is already connected in this process")]
    AlreadyConnected,

    #[error("string contains an interior NUL byte")]
    InteriorNul(#[from] NulError),

    #[error(transparent)]
    Load(#[from] LoadError),

    #[error(
        "{} must set `[General] EnableNoopDialog=false`; otherwise the driver calls a null UI \
         callback and crashes",
        config.display()
    )]
    NoopDialogEnabled { config: PathBuf },
}

/// Whether `config.ini` text disables the driver's Not Operational dialog. The driver parses the
/// value with `std::boolalpha`, so only `false` (not `0`) disables it.
fn noop_dialog_disabled(config: &str) -> bool {
    let mut in_general = false;
    let mut disabled = false;
    for line in config.lines().map(str::trim) {
        if let Some(section) = line.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            in_general = section.trim() == "General";
        } else if in_general
            && let Some((key, value)) = line.split_once('=')
            && key.trim() == "EnableNoopDialog"
        {
            disabled = value.trim() == "false";
        }
    }
    disabled
}

/// With `[GUI] local=off` the driver's UI callbacks are null, and it calls the
/// operational-state one unless the Not Operational dialog is disabled in `conf/config.ini`.
fn check_noop_dialog_disabled(library_path: &Path) -> Result<(), Error> {
    let config = std::fs::canonicalize(library_path)
        .unwrap_or_else(|_| library_path.to_owned())
        .parent()
        .and_then(Path::parent)
        .unwrap_or_else(|| Path::new(""))
        .join("conf/config.ini");
    match std::fs::read_to_string(&config) {
        Ok(text) if noop_dialog_disabled(&text) => Ok(()),
        _ => Err(Error::NoopDialogEnabled { config }),
    }
}

/// The path of the shared object that contains `addr`, as the dynamic loader opened it.
#[must_use]
fn loaded_library_path(addr: *const c_void) -> Option<PathBuf> {
    let mut info = std::mem::MaybeUninit::<libc::Dl_info>::zeroed();
    // SAFETY: `info` is a valid out-parameter; `dladdr` only reads `addr`'s value.
    if unsafe { libc::dladdr(addr, info.as_mut_ptr()) } == 0 {
        return None;
    }
    // SAFETY: `dladdr` succeeded, so it filled in `info`.
    let info = unsafe { info.assume_init() };
    if info.dli_fname.is_null() {
        return None;
    }
    // SAFETY: `dladdr` returns a NUL-terminated path owned by the loader.
    let name = unsafe { CStr::from_ptr(info.dli_fname) };
    Some(PathBuf::from(OsStr::from_bytes(name.to_bytes())))
}

fn check(function: &'static str, code: u32) -> Result<(), Error> {
    if code == ffi::ERR_NOERROR {
        Ok(())
    } else {
        Err(Error::Api {
            function,
            code: ErrorCode(code),
        })
    }
}

/// Calls a `uint32_t f(char** out)` function, taking ownership of the result.
///
/// # Safety
/// `f` must hand back null or a string the caller owns.
unsafe fn fetch_string(
    function: &'static str,
    f: unsafe extern "C" fn(*mut *mut c_char) -> u32,
) -> Result<String, Error> {
    let mut out: *mut c_char = ptr::null_mut();
    // SAFETY: caller's contract; the result is NUL-terminated, ours, and freed once.
    unsafe {
        check(function, f(&raw mut out))?;
        if out.is_null() {
            return Ok(String::new());
        }
        let string = CStr::from_ptr(out).to_string_lossy().into_owned();
        vendor_heap::free(out.cast());
        Ok(string)
    }
}

/// Defines an enum for an `INO_IP_*` value with an `Other` fallback and conversions to and from `i32`.
macro_rules! ffi_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident = $value:path),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq)]
        pub enum $name {
            $($variant,)+
            Other(i32),
        }

        impl From<i32> for $name {
            fn from(value: i32) -> Self {
                match value {
                    $($value => Self::$variant,)+
                    other => Self::Other(other),
                }
            }
        }

        impl From<$name> for i32 {
            fn from(value: $name) -> Self {
                match value {
                    $($name::$variant => $value,)+
                    $name::Other(other) => other,
                }
            }
        }
    };
}

ffi_enum! {
    /// `ImageProperties_t.scanSide`.
    ScanSide {
        Front = ffi::INO_IP_SCANSIDE_FRONT,
        Back = ffi::INO_IP_SCANSIDE_BACK,
    }
}

ffi_enum! {
    /// `ImageProperties_t.fileformat`.
    FileFormat {
        Tiff = ffi::INO_IP_FILEFORMAT_TIFF,
        Bmp = ffi::INO_IP_FILEFORMAT_BMP,
        Jfif = ffi::INO_IP_FILEFORMAT_JFIF,
    }
}

ffi_enum! {
    /// `ImageProperties_t.compression`.
    Compression {
        None = ffi::INO_IP_COMPRESSION_NONE,
        PackBits = ffi::INO_IP_COMPRESSION_PACKBITS,
        Group4 = ffi::INO_IP_COMPRESSION_GROUP4,
        Jpeg = ffi::INO_IP_COMPRESSION_JPEG,
    }
}

ffi_enum! {
    /// `ImageProperties_t.output`: the tray the sheet went to.
    OutputTray {
        Rear = ffi::INO_IP_OUTPUT_REAR,
        First = ffi::INO_IP_OUTPUT_FIRST,
        Second = ffi::INO_IP_OUTPUT_SECOND,
        Third = ffi::INO_IP_OUTPUT_THIRD,
        Fourth = ffi::INO_IP_OUTPUT_FOURTH,
    }
}

ffi_enum! {
    /// `ImageProperties_t.doubleFeed`.
    DoubleFeed {
        None = ffi::INO_IP_DOUBLEFEED_NONE,
        Detected = ffi::INO_IP_DOUBLEFEED_YES,
        Transfer = ffi::INO_IP_DOUBLEFEED_TRANSFER,
    }
}

ffi_enum! {
    /// `ImageProperties_t.blankPage`.
    BlankPage {
        None = ffi::INO_IP_BLANKPAGE_NONE,
        Marked = ffi::INO_IP_BLANKPAGE_MARKED,
        Deleted = ffi::INO_IP_BLANKPAGE_DELETED,
    }
}

ffi_enum! {
    /// `ImageProperties_t.integrity`.
    Integrity {
        Ok = ffi::INO_IP_INTEGRITY_OK,
        FrontFailed = ffi::INO_IP_INTEGRITY_FRONTFAILED,
        BackFailed = ffi::INO_IP_INTEGRITY_BACKFAILED,
        BothFailed = ffi::INO_IP_INTEGRITY_BOTHFAILED,
        Transfer = ffi::INO_IP_INTEGRITY_TRANSFER,
    }
}

/// One scanned image: a copy of its properties, and the pixel buffer, freed on drop.
pub struct Image {
    props: Box<ffi::ImageProperties_t>,
    data: *mut u8,
}

// SAFETY: the pixel buffer is plain memory owned exclusively by this value and never mutated.
unsafe impl Send for Image {}

/// What the scanner reports as a side's endorser text when nothing was imprinted.
const NOT_ENDORSED_TEXT: &str = "undefined";

impl Image {
    /// Takes ownership of the two buffers passed to the image callback, copying the properties
    /// and freeing the `ImageInfo_t`. A struct smaller than ours is rejected with its size (and
    /// both buffers freed); a larger one is accepted.
    ///
    /// # Safety
    /// `info` must be a live `ImageInfo_t` from the library and `data` its image buffer (or
    /// null); the caller must not touch either afterwards.
    pub unsafe fn from_raw(info: *mut ffi::ImageInfo_t, data: *mut u8) -> Result<Self, i32> {
        unsafe {
            if info.is_null() {
                vendor_heap::free(data.cast());
                return Err(0);
            }
            let size = ptr::addr_of!((*info).size).read_unaligned();
            if size < 0 || usize::try_from(size).unwrap_or(0) < size_of::<ffi::ImageInfo_t>() {
                vendor_heap::free(data.cast());
                vendor_heap::free(info.cast());
                return Err(size);
            }
            let props = Box::new(ptr::addr_of!((*info).ImageProperties).read_unaligned());
            vendor_heap::free(info.cast());
            Ok(Image { props, data })
        }
    }

    /// Reads a fixed-size `char[N]` field up to its first NUL.
    fn endorser_text(field: &[c_char]) -> Option<String> {
        Some(Self::c_array_lossy(field))
            .filter(|text| !text.is_empty() && text != NOT_ENDORSED_TEXT)
    }

    fn c_array_lossy(field: &[c_char]) -> String {
        let bytes: Vec<u8> = field
            .iter()
            .take_while(|&&c| c != 0)
            .map(|c| c.to_ne_bytes()[0])
            .collect();
        String::from_utf8_lossy_owned(bytes)
    }

    /// The pixel buffer; empty when the library passed null or a non-positive size.
    #[must_use]
    pub fn data(&self) -> &[u8] {
        let size = self.size();
        if self.data.is_null() || size <= 0 {
            return &[];
        }
        // SAFETY: the library allocated `size` bytes at `data` and we own them.
        unsafe { std::slice::from_raw_parts(self.data, usize::try_from(size).unwrap_or(0)) }
    }

    #[must_use]
    pub fn stream_id(&self) -> i32 {
        self.props.streamID
    }
    #[must_use]
    pub fn scan_side(&self) -> ScanSide {
        self.props.scanSide.into()
    }
    #[must_use]
    pub fn seq_id(&self) -> i64 {
        self.props.seqID
    }
    #[must_use]
    pub fn counters(&self) -> [i64; 4] {
        self.props.counter
    }
    #[must_use]
    pub fn resolution(&self) -> i32 {
        self.props.resolution
    }
    #[must_use]
    pub fn lines(&self) -> i32 {
        self.props.lines
    }
    #[must_use]
    pub fn bytes_per_line(&self) -> i32 {
        self.props.bytesPerLine
    }
    #[must_use]
    pub fn pixels_per_line(&self) -> i32 {
        self.props.pixelsPerLine
    }
    #[must_use]
    pub fn bits_per_pixel(&self) -> i32 {
        self.props.bitsPerPixel
    }
    /// Byte length of [`Image::data`].
    #[must_use]
    pub fn size(&self) -> i32 {
        self.props.size
    }
    #[must_use]
    pub fn file_format(&self) -> FileFormat {
        self.props.fileformat.into()
    }
    #[must_use]
    pub fn compression(&self) -> Compression {
        self.props.compression.into()
    }
    #[must_use]
    pub fn output(&self) -> OutputTray {
        self.props.output.into()
    }
    #[must_use]
    pub fn double_feed(&self) -> DoubleFeed {
        self.props.doubleFeed.into()
    }
    #[must_use]
    pub fn blank_page(&self) -> BlankPage {
        self.props.blankPage.into()
    }
    #[must_use]
    pub fn integrity(&self) -> Integrity {
        self.props.integrity.into()
    }
    /// What the imprinter printed on this sheet's front, if anything.
    #[must_use]
    pub fn endorser_front_text(&self) -> Option<String> {
        Self::endorser_text(&self.props.endorserFrontText)
    }
    /// What the imprinter printed on this sheet's back, if anything.
    #[must_use]
    pub fn endorser_back_text(&self) -> Option<String> {
        Self::endorser_text(&self.props.endorserBackText)
    }
}

impl AsRef<[u8]> for Image {
    fn as_ref(&self) -> &[u8] {
        self.data()
    }
}

impl Drop for Image {
    fn drop(&mut self) {
        // SAFETY: the pixel buffer came from the library, is owned by us, and is freed once.
        unsafe { vendor_heap::free(self.data.cast()) };
    }
}

impl fmt::Debug for Image {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Image")
            .field("seq_id", &self.seq_id())
            .field("scan_side", &self.scan_side())
            .field("pixels_per_line", &self.pixels_per_line())
            .field("lines", &self.lines())
            .field("bits_per_pixel", &self.bits_per_pixel())
            .field("resolution", &self.resolution())
            .field("file_format", &self.file_format())
            .field("compression", &self.compression())
            .field("size", &self.size())
            .field("endorser_front_text", &self.endorser_front_text())
            .field("double_feed", &self.double_feed())
            .field("output", &self.output())
            .finish_non_exhaustive()
    }
}

/// An owned copy of a `ScannerControl_t`.
#[derive(Clone, PartialEq, Eq)]
pub struct ScannerControl {
    /// Type of Control (`CTYPE_*`).
    pub ctype: u32,
    /// Additional numerical info.
    pub num_data: u32,
    /// Additional string info, up to the first NUL.
    pub str_data: Vec<u8>,
}

impl ScannerControl {
    /// # Safety
    /// `p` must point at a live `ScannerControl_t`.
    unsafe fn copy_from(p: *const ffi::ScannerControl_t) -> Self {
        unsafe {
            let ctype = ptr::addr_of!((*p).CType).read_unaligned();
            let num_data = ptr::addr_of!((*p).CNumData).read_unaligned();
            let str_ptr = ptr::addr_of!((*p).CStrData).cast::<u8>();
            let all = std::slice::from_raw_parts(str_ptr, ffi::COMMANDLEN);
            let end = all.iter().position(|&b| b == 0).unwrap_or(ffi::COMMANDLEN);
            ScannerControl {
                ctype,
                num_data,
                str_data: all[..end].to_vec(),
            }
        }
    }

    #[must_use]
    pub fn str_data_lossy(&self) -> Cow<'_, str> {
        String::from_utf8_lossy(&self.str_data)
    }
}

impl fmt::Debug for ScannerControl {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ScannerControl")
            .field("ctype", &self.ctype)
            .field("num_data", &self.num_data)
            .field("str_data", &self.str_data_lossy())
            .finish()
    }
}

/// What the driver's callbacks report, delivered on the channel from [`Driver::connect`].
#[derive(Debug)]
pub enum Event {
    Image(Image),
    Control(ScannerControl),
    Log(String),
    /// The driver sent an `ImageInfo_t` of this size, smaller than ours; it was dropped.
    IncompatibleImage(i32),
}

/// Where the callbacks send events; `Some` exactly while a [`Driver`] exists.
static EVENTS: Mutex<Option<Sender<Event>>> = Mutex::new(None);

fn emit(event: Event) {
    let guard = EVENTS.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(tx) = guard.as_ref() {
        let _ = tx.send(event);
    }
}

/// Swallows panics so they never unwind into C.
fn guarded(callback: &str, body: impl FnOnce()) {
    if catch_unwind(AssertUnwindSafe(body)).is_err() {
        tracing::error!("callback `{callback}` panicked and its event was dropped");
    }
}

unsafe extern "C" fn log_trampoline(str_: *mut c_char) {
    unsafe {
        guarded("LogFunctionCB", || {
            if str_.is_null() {
                return;
            }
            // Freed by the driver when the callback returns.
            let line = CStr::from_ptr(str_).to_string_lossy().into_owned();
            emit(Event::Log(line));
        });
    }
}

unsafe extern "C" fn control_trampoline(p: *mut ffi::ScannerControl_t) {
    unsafe {
        guarded("ScannerControlCB", || {
            if p.is_null() {
                return;
            }
            // Allocated per message by the driver and never freed by it.
            let control = ScannerControl::copy_from(p);
            vendor_heap::free(p.cast());
            emit(Event::Control(control));
        });
    }
}

unsafe extern "C" fn image_trampoline(info: *mut ffi::ImageInfo_t, data: *mut u8) {
    unsafe {
        guarded("ImageCB", || match Image::from_raw(info, data) {
            Ok(image) => emit(Event::Image(image)),
            Err(incompatible) => emit(Event::IncompatibleImage(incompatible)),
        });
    }
}

/// Which side of the sheet an imprinter template applies to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImprinterSide {
    Front,
    Back,
}

/// Driver-maintained scanner state, raw; see [`ApiState`] and [`OperationalState`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub state: u32,
    pub operational_state: u32,
    pub images_available: u32,
    pub feeder_loaded: u32,
    pub next_feeder_loaded: u32,
    pub feeder_side: u32,
}

/// [`Status::state`] and a `CTYPE_STATUS` control's `num_data`, as the driver's
/// `readableApiState` names them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApiState {
    Offline,
    Ready,
    NotReady,
    Scanning,
    Unknown(u32),
}

impl From<u32> for ApiState {
    fn from(value: u32) -> Self {
        match value {
            0 => Self::Offline,
            1 => Self::Ready,
            2 => Self::NotReady,
            4 => Self::Scanning,
            other => Self::Unknown(other),
        }
    }
}

impl ApiState {
    /// Whether the scanner may still be feeding, so leaving it would strand the batch.
    fn may_be_scanning(self) -> bool {
        matches!(self, Self::Scanning | Self::Unknown(_))
    }
}

impl fmt::Display for ApiState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Offline => f.write_str("offline"),
            Self::Ready => f.write_str("ready for scan"),
            Self::NotReady => f.write_str("not ready for scan"),
            Self::Scanning => f.write_str("scanning"),
            Self::Unknown(value) => write!(f, "unknown ({value})"),
        }
    }
}

/// [`Status::operational_state`], in the order of the scanner display's `OperationalState`
/// enum: errors make it not operational, crucial warnings partially operational.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OperationalState {
    NotOperational,
    PartiallyOperational,
    Operational,
    Unknown(i64),
}

impl From<i64> for OperationalState {
    fn from(value: i64) -> Self {
        match value {
            0 => Self::NotOperational,
            1 => Self::PartiallyOperational,
            2 => Self::Operational,
            other => Self::Unknown(other),
        }
    }
}

impl fmt::Display for OperationalState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotOperational => f.write_str("not operational"),
            Self::PartiallyOperational => f.write_str("partially operational"),
            Self::Operational => f.write_str("operational"),
            Self::Unknown(value) => write!(f, "unknown ({value})"),
        }
    }
}

/// A live connection to the scanner; dropping it disconnects. Not `Sync`, since the driver's
/// thread safety is undocumented.
pub struct Driver {
    symbols: Symbols,
    _not_sync: PhantomData<std::cell::Cell<()>>,
}

/// `ScannerConnect`'s "reserved" integers: the profile schema version spoken and the oldest
/// accepted. Zeros select a lite mode in which `SetScannerSetup` is refused; otherwise the driver
/// requires `version > 68` and `minimum <= 210`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProfileSchema {
    pub version: i32,
    pub minimum: i32,
}

impl ProfileSchema {
    /// The schema range spoken by SCAMAX firmware 1.0.1347.
    pub const CURRENT: Self = Self {
        version: 210,
        minimum: 69,
    };
}

impl Driver {
    /// Loads the driver and connects with [`ProfileSchema::CURRENT`].
    pub fn connect(library_path: &Path, app_id: &str) -> Result<(Self, Receiver<Event>), Error> {
        Self::connect_with_schema(library_path, app_id, ProfileSchema::CURRENT)
    }

    /// Loads the driver, registers the callbacks and connects to the scanner.
    pub fn connect_with_schema(
        library_path: &Path,
        app_id: &str,
        schema: ProfileSchema,
    ) -> Result<(Self, Receiver<Event>), Error> {
        let (tx, rx) = mpsc::channel();
        {
            let mut events = EVENTS.lock().unwrap_or_else(PoisonError::into_inner);
            if events.is_some() {
                return Err(Error::AlreadyConnected);
            }
            *events = Some(tx);
        }

        let driver = Self::connect_inner(library_path, app_id, schema)
            .inspect_err(|_| Self::clear_events())?;
        Ok((driver, rx))
    }

    fn connect_inner(
        library_path: &Path,
        app_id: &str,
        schema: ProfileSchema,
    ) -> Result<Self, Error> {
        // SAFETY: the signatures in `Symbols` mirror the driver's own headers.
        let symbols = unsafe { Symbols::load(library_path) }?;
        check_noop_dialog_disabled(
            &loaded_library_path(symbols.ScannerConnect as *const c_void)
                .unwrap_or_else(|| library_path.to_owned()),
        )?;

        let app_id = CString::new(app_id)?;

        // SAFETY: the trampolines match the header's callback signatures, and the driver only
        // invokes them between here and `ScannerDisconnect`.
        unsafe {
            check(
                "SetCB_LogFunctionCB",
                (symbols.SetCB_LogFunctionCB)(Some(log_trampoline)),
            )?;
            check(
                "SetCB_ScannerControlCB",
                (symbols.SetCB_ScannerControlCB)(Some(control_trampoline)),
            )?;
            check(
                "SetCB_ImageCB",
                (symbols.SetCB_ImageCB)(Some(image_trampoline)),
            )?;
            check(
                "ScannerConnect",
                (symbols.ScannerConnect)(app_id.as_ptr(), schema.version, schema.minimum),
            )?;
        }

        Ok(Self {
            symbols,
            _not_sync: PhantomData,
        })
    }

    fn clear_events() {
        *EVENTS.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }

    /// Reads driver-maintained state; does not talk to the device.
    #[must_use]
    pub fn status(&self) -> Status {
        // SAFETY: plain reads of driver-internal state words.
        unsafe {
            Status {
                state: (self.symbols.GetScannerState)(),
                operational_state: (self.symbols.GetScannerOperationalState)(),
                images_available: (self.symbols.ImagesAvailable)(),
                feeder_loaded: (self.symbols.GetFeederLoaded)(),
                next_feeder_loaded: (self.symbols.GetFeederNextLoaded)(),
                feeder_side: (self.symbols.GetFeederSide)(),
            }
        }
    }

    /// The driver's own version string.
    pub fn api_version(&self) -> Result<String, Error> {
        // SAFETY: `GetApiVersion` hands back an owned string.
        unsafe { fetch_string("GetApiVersion", self.symbols.GetApiVersion) }
    }

    /// The scanner's version information, as opaque text.
    pub fn scanner_version(&self) -> Result<String, Error> {
        // SAFETY: `GetScannerVersion` hands back an owned string.
        unsafe { fetch_string("GetScannerVersion", self.symbols.GetScannerVersion) }
    }

    /// The active profile, as the driver's line-oriented `Section_field = value` text.
    pub fn profile(&self) -> Result<String, Error> {
        // SAFETY: `GetScannerSetup` hands back an owned string.
        unsafe { fetch_string("GetScannerSetup", self.symbols.GetScannerSetup) }
    }

    /// The scanner's built-in default profile. Undocumented export.
    pub fn default_profile(&self) -> Result<String, Error> {
        // SAFETY: `GetScannerSetupDefault` hands back an owned string.
        unsafe {
            fetch_string(
                "GetScannerSetupDefault",
                self.symbols.GetScannerSetupDefault,
            )
        }
    }

    /// The scanner's info table, as `(labels, values)` tuples. Undocumented export.
    pub fn scanner_info(&self) -> Result<String, Error> {
        // SAFETY: `GetScannerInfoData` hands back an owned string.
        unsafe { fetch_string("GetScannerInfoData", self.symbols.GetScannerInfoData) }
    }

    /// The names of the profiles the scanner holds. Undocumented export.
    pub fn profile_list(&self) -> Result<String, Error> {
        // SAFETY: `GetScannerSetupListSync` hands back an owned string.
        unsafe {
            fetch_string(
                "GetScannerSetupListSync",
                self.symbols.GetScannerSetupListSync,
            )
        }
    }

    /// Activates a stored profile by name. Undocumented export.
    pub fn select_profile(&self, name: &str) -> Result<(), Error> {
        let name = CString::new(name)?;
        // SAFETY: the driver copies the name into a `std::string` during the call.
        check("SelectScannerSetup", unsafe {
            (self.symbols.SelectScannerSetup)(name.as_ptr())
        })
    }

    /// Writes the scanner's log files into `directory`, asynchronously; progress arrives as
    /// `CTYPE_INOUI_TRANSFER*` control messages. Undocumented export.
    pub fn fetch_logs(&self, directory: &Path, all: bool) -> Result<(), Error> {
        let directory = CString::new(directory.as_os_str().as_bytes())?;
        let (function, fetch) = if all {
            ("GetAllLogs", self.symbols.GetAllLogs)
        } else {
            ("GetLastLogs", self.symbols.GetLastLogs)
        };
        // SAFETY: the driver copies the path into a `std::string` during the call.
        check(function, unsafe { fetch(directory.as_ptr()) })
    }

    /// Replaces the active profile.
    pub fn set_profile(&self, profile: &str) -> Result<(), Error> {
        let profile = CString::new(profile)?;
        let owned = vendor_heap::new_c_string(profile.as_bytes());
        // SAFETY: `SetScannerSetup` takes ownership and frees the buffer on every path, so it must
        // come from `AllocBuffer` and must not be freed here.
        check("SetScannerSetup", unsafe {
            (self.symbols.SetScannerSetup)(owned)
        })
    }

    /// Gates image transfer. The scanner buffers while not ready.
    pub fn set_ready(&self, ready: bool) -> Result<(), Error> {
        // SAFETY: plain call.
        check("SetReady", unsafe {
            (self.symbols.SetReady)(i32::from(ready))
        })
    }

    /// Begins scanning. Images arrive as [`Event::Image`].
    pub fn scan_start(&self) -> Result<(), Error> {
        // SAFETY: plain call.
        check("ScanStart", unsafe { (self.symbols.ScanStart)() })
    }

    /// Ends the batch. Images already buffered are still delivered.
    pub fn scan_stop(&self) -> Result<(), Error> {
        // SAFETY: plain call.
        check("ScanStop", unsafe { (self.symbols.ScanStop)() })
    }

    /// Stops the feeder without ending the batch.
    pub fn scan_break(&self) -> Result<(), Error> {
        // SAFETY: plain call.
        check("ScanBreak", unsafe { (self.symbols.ScanBreak)() })
    }

    /// Resumes after [`Driver::scan_break`].
    pub fn scan_continue(&self) -> Result<(), Error> {
        // SAFETY: plain call.
        check("ScanContinue", unsafe { (self.symbols.ScanContinue)() })
    }

    /// Sets one side's imprinter template (with `%CNT1%`-style variables). Undocumented export.
    pub fn set_printer_string(&self, side: ImprinterSide, text: &str) -> Result<(), Error> {
        let side = match side {
            ImprinterSide::Front => 0,
            ImprinterSide::Back => 1,
        };
        let text = CString::new(text)?;
        // SAFETY: the driver only reads the string during the call.
        check("SetPrinterstring", unsafe {
            (self.symbols.SetPrinterstring)(side, text.as_ptr())
        })
    }

    /// Sets one of the four imprinter counters. Undocumented export.
    pub fn set_counter(&self, index: u32, value: u32) -> Result<(), Error> {
        // SAFETY: plain call.
        check("SetCounter", unsafe {
            (self.symbols.SetCounter)(index, value)
        })
    }

    /// Asks the scanner to feed exactly `count` sheets. Undocumented export.
    pub fn set_number_of_sheets(&self, count: u32) -> Result<(), Error> {
        // SAFETY: plain call.
        check("SetNumberOfSheets", unsafe {
            (self.symbols.SetNumberOfSheets)(count)
        })
    }
}

impl fmt::Debug for Driver {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Driver")
            .field("status", &self.status())
            .finish()
    }
}

impl Drop for Driver {
    fn drop(&mut self) {
        let state = ApiState::from(self.status().state);
        if state.may_be_scanning() {
            tracing::warn!("disconnecting while {state}; stopping the scan first");
            if let Err(error) = self.scan_stop() {
                tracing::warn!("could not stop the scan: {error}");
            }
        }
        // SAFETY: plain calls. Only the log callback may be unset; the other
        // trampolines become no-ops once the sender is gone.
        unsafe {
            let _ = (self.symbols.ScannerDisconnect)();
            let _ = (self.symbols.SetCB_LogFunctionCB)(None);
        }
        Self::clear_events();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[allow(clippy::wildcard_imports)]
    use crate::ffi::*;
    use std::ffi::c_void;
    use std::mem::{offset_of, size_of};

    #[test]
    fn noop_dialog_is_disabled_only_by_false_in_general() {
        assert!(noop_dialog_disabled("[General]\nEnableNoopDialog=false\n"));
        assert!(noop_dialog_disabled(
            "; comment\n[ General ]\n  EnableNoopDialog = false \n[GUI]\nlocal=off\n"
        ));
        assert!(!noop_dialog_disabled("[General]\nEnableNoopDialog=0\n"));
        assert!(!noop_dialog_disabled("[General]\nEnableNoopDialog=true\n"));
        assert!(!noop_dialog_disabled("[General]\nOther=false\n"));
        assert!(!noop_dialog_disabled("[GUI]\nEnableNoopDialog=false\n"));
        assert!(!noop_dialog_disabled(""));
    }

    #[test]
    fn connect_requires_the_noop_dialog_disabled() {
        let root = std::env::temp_dir().join(format!("deskpro-noop-{}", std::process::id()));
        std::fs::create_dir_all(root.join("conf")).unwrap();
        let library = root.join("lib/libinoapi.so");
        assert!(matches!(
            check_noop_dialog_disabled(&library),
            Err(Error::NoopDialogEnabled { .. })
        ));
        std::fs::write(
            root.join("conf/config.ini"),
            "[General]\nEnableNoopDialog=false\n",
        )
        .unwrap();
        std::fs::create_dir_all(root.join("lib")).unwrap();
        std::fs::write(&library, b"").unwrap();
        assert!(check_noop_dialog_disabled(&library).is_ok());

        let link = root.join("elsewhere/libinoapi.so");
        std::fs::create_dir_all(link.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&library, &link).unwrap();
        assert!(check_noop_dialog_disabled(&link).is_ok());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn loaded_library_path_names_the_shared_object_holding_an_address() {
        let path = loaded_library_path(libc::malloc as *const c_void).unwrap();
        assert!(
            path.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("libc.so"),
            "{path:?}"
        );
        assert_eq!(loaded_library_path(ptr::null()), None);
    }

    // From a C++ probe of `ino.hpp` on x86_64, so CI catches Rust-side edits without the header;
    // `tests/vendor_header.rs` checks every field against the installed header itself.
    #[test]
    fn struct_sizes_match_the_c_headers() {
        assert_eq!(size_of::<ImageProperties_t>(), 30_904);
        assert_eq!(size_of::<ImageInfo_t>(), 30_916);
        assert_eq!(size_of::<ScannerControl_t>(), 16_392);
        assert_eq!(INO_IP_RESERVED_SHEET, 3_436);
    }

    #[test]
    fn field_offsets_match_the_c_headers() {
        assert_eq!(offset_of!(ImageProperties_t, seqID), 8);
        assert_eq!(offset_of!(ImageProperties_t, counter), 16);
        assert_eq!(offset_of!(ImageProperties_t, date), 48);
        assert_eq!(offset_of!(ImageProperties_t, time), 57);
        assert_eq!(offset_of!(ImageProperties_t, scanResolution), 67);
        assert_eq!(offset_of!(ImageProperties_t, reservedGeneral), 79);
        assert_eq!(offset_of!(ImageProperties_t, resolution), 4_175);
        assert_eq!(offset_of!(ImageProperties_t, size), 4_195);
        assert_eq!(offset_of!(ImageProperties_t, snipped), 4_207);
        assert_eq!(offset_of!(ImageProperties_t, autorotateResult), 8_307);
        assert_eq!(offset_of!(ImageProperties_t, unused), 8_323);
        assert_eq!(offset_of!(ImageProperties_t, patchCode), 8_340);
        assert_eq!(offset_of!(ImageProperties_t, barcode2DType), 8_376);
        assert_eq!(offset_of!(ImageProperties_t, barcode2DText), 8_380);
        assert_eq!(offset_of!(ImageProperties_t, barcodeText), 8_892);
        assert_eq!(offset_of!(ImageProperties_t, autorotateConfidence), 9_020);
        assert_eq!(offset_of!(ImageProperties_t, reservedSheet), 9_024);
        assert_eq!(offset_of!(ImageProperties_t, endorsedPosFront), 12_460);
        assert_eq!(offset_of!(ImageProperties_t, endorserFrontText), 12_464);
        assert_eq!(offset_of!(ImageProperties_t, endorsedPosBack), 16_560);
        assert_eq!(offset_of!(ImageProperties_t, endorserBackText), 16_564);
        assert_eq!(offset_of!(ImageProperties_t, stamped), 20_660);
        assert_eq!(offset_of!(ImageProperties_t, stampText), 20_664);
        assert_eq!(offset_of!(ImageProperties_t, fixedText), 24_760);
        assert_eq!(offset_of!(ImageProperties_t, reservedAnnotations), 26_808);
        assert_eq!(offset_of!(ImageInfo_t, version), 0);
        assert_eq!(offset_of!(ImageInfo_t, size), 4);
        assert_eq!(offset_of!(ImageInfo_t, offset), 8);
        assert_eq!(offset_of!(ImageInfo_t, ImageProperties), 12);
        assert_eq!(offset_of!(ScannerControl_t, CType), 0);
        assert_eq!(offset_of!(ScannerControl_t, CNumData), 4);
        assert_eq!(offset_of!(ScannerControl_t, CStrData), 8);
    }

    #[test]
    fn error_codes_carry_the_header_text() {
        let e = ErrorCode(ERR_SCANNER_UNSUPPORTEDFEATURE);
        assert_eq!(e.name(), Some("ERR_SCANNER_UNSUPPORTEDFEATURE"));
        assert_eq!(e.description(), Some("Feature not supported by scanner"));
        assert_eq!(
            e.to_string(),
            "ERR_SCANNER_UNSUPPORTEDFEATURE (513): Feature not supported by scanner"
        );

        let second = ErrorCode(ERR_CRC_MISMATCH + ERR_SECOND_ENDPOINT_OFFSET);
        assert!(second.is_second_endpoint());
        assert_eq!(second.name(), Some("ERR_CRC_MISMATCH"));
        assert_eq!(
            format!("{second:?}"),
            "ErrorCode(157 = ERR_CRC_MISMATCH + ERR_SECOND_ENDPOINT_OFFSET)"
        );

        assert_eq!(ErrorCode(9_999).name(), None);
        assert_eq!(
            ErrorCode(9_999).to_string(),
            "unknown InoTec error code 9999"
        );
        assert!(check("ScanStart", ERR_NOERROR).is_ok());
        assert!(matches!(
            check("ScanStart", ERR_SCANNER_NOTIDLE),
            Err(Error::Api {
                function: "ScanStart",
                code: ErrorCode(ERR_SCANNER_NOTIDLE)
            })
        ));
    }

    unsafe extern "C" fn test_alloc(size: i32) -> *mut c_void {
        unsafe { libc::malloc(usize::try_from(size).expect("positive size")) }
    }

    unsafe extern "C" fn test_free(ptr: *mut c_void) -> u32 {
        unsafe { libc::free(ptr) };
        0
    }

    /// Stands in for the driver's allocator, which tests never load.
    fn use_malloc_heap() {
        vendor_heap::install(test_alloc, test_free);
    }

    /// Builds an `ImageInfo_t` and pixel buffer on the vendor heap, as the library does.
    fn fake_image(size_field: i32) -> (*mut ImageInfo_t, *mut u8) {
        use_malloc_heap();
        let info = vendor_heap::alloc(size_of::<ImageInfo_t>()).cast::<ImageInfo_t>();
        unsafe {
            ptr::write_bytes(info.cast::<u8>(), 0, size_of::<ImageInfo_t>());
            ptr::addr_of_mut!((*info).version).write_unaligned(1);
            ptr::addr_of_mut!((*info).size).write_unaligned(size_field);
            let p = ptr::addr_of_mut!((*info).ImageProperties);
            ptr::addr_of_mut!((*p).scanSide).write_unaligned(INO_IP_SCANSIDE_BACK);
            ptr::addr_of_mut!((*p).seqID).write_unaligned(0x1234_5678_9abc);
            ptr::addr_of_mut!((*p).counter).write_unaligned([7, 0, 0, -1]);
            ptr::addr_of_mut!((*p).resolution).write_unaligned(200);
            ptr::addr_of_mut!((*p).size).write_unaligned(3);
            ptr::addr_of_mut!((*p).fileformat).write_unaligned(INO_IP_FILEFORMAT_BMP);
            ptr::addr_of_mut!((*p).integrity).write_unaligned(INO_IP_INTEGRITY_BACKFAILED);
            let text = b"batch-1_0007";
            ptr::copy_nonoverlapping(
                text.as_ptr(),
                ptr::addr_of_mut!((*p).endorserFrontText).cast::<u8>(),
                text.len(),
            );
        }
        let data = vendor_heap::new_c_string(b"ab").cast::<u8>(); // 3 bytes: 'a' 'b' NUL
        (info, data)
    }

    #[test]
    fn endorser_text_is_absent_when_nothing_was_imprinted() {
        let field = |text: &[u8]| -> Vec<c_char> {
            text.iter()
                .chain(&[0])
                .map(|&b| c_char::from_ne_bytes([b]))
                .collect()
        };
        assert_eq!(Image::endorser_text(&field(b"undefined")), None);
        assert_eq!(Image::endorser_text(&field(b"")), None);
        assert_eq!(
            Image::endorser_text(&field(b"0042")).as_deref(),
            Some("0042")
        );
    }

    #[test]
    fn image_reads_packed_fields_and_owns_both_buffers() {
        let (info, data) = fake_image(i32::try_from(size_of::<ImageInfo_t>()).expect("fits"));
        let image = unsafe { Image::from_raw(info, data) }.expect("compatible");
        assert_eq!(image.scan_side(), ScanSide::Back);
        assert_eq!(image.seq_id(), 0x1234_5678_9abc);
        assert_eq!(image.counters(), [7, 0, 0, -1]);
        assert_eq!(image.resolution(), 200);
        assert_eq!(image.file_format(), FileFormat::Bmp);
        assert_eq!(image.endorser_front_text().as_deref(), Some("batch-1_0007"));
        assert_eq!(image.endorser_back_text(), None);
        assert_eq!(image.integrity(), Integrity::BackFailed);
        assert_eq!(image.data(), b"ab\0");
    }

    #[test]
    fn image_rejects_a_struct_smaller_than_ours() {
        let (info, data) = fake_image(12);
        let err = unsafe { Image::from_raw(info, data) }.expect_err("incompatible");
        assert_eq!(err, 12);
    }

    #[test]
    fn image_accepts_a_larger_future_struct() {
        let (info, data) =
            fake_image(i32::try_from(size_of::<ImageInfo_t>()).expect("fits") + 4_096);
        assert!(unsafe { Image::from_raw(info, data) }.is_ok());
    }

    #[test]
    fn scanner_control_copies_out_of_the_packed_struct() {
        let mut raw = ScannerControl_t {
            CType: CTYPE_SCANERROR_PAPERJAM,
            CNumData: 42,
            CStrData: [0; COMMANDLEN],
        };
        for (dst, src) in raw.CStrData.iter_mut().zip(b"jam at input\0junk") {
            *dst = src.cast_signed();
        }
        let control = unsafe { ScannerControl::copy_from(std::ptr::from_ref(&raw)) };
        assert_eq!(control.ctype, CTYPE_SCANERROR_PAPERJAM);
        assert_eq!(control.num_data, 42);
        assert_eq!(control.str_data_lossy(), "jam at input");
    }

    #[test]
    fn new_c_string_is_nul_terminated() {
        use_malloc_heap();
        let p = vendor_heap::new_c_string(b"profile");
        assert_eq!(unsafe { CStr::from_ptr(p) }.to_bytes(), b"profile");
        unsafe { vendor_heap::free(p.cast()) };
    }

    #[test]
    fn only_settled_states_skip_stopping_the_scan() {
        for state in [0, 1, 2] {
            assert!(!ApiState::from(state).may_be_scanning(), "state {state}");
        }
        for state in [4, 3, 99] {
            assert!(ApiState::from(state).may_be_scanning(), "state {state}");
        }
    }
}
