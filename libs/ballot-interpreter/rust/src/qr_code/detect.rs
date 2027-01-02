use std::cell::OnceCell;

use base64::{
    Engine as _,
    engine::general_purpose::{GeneralPurpose, STANDARD, URL_SAFE_NO_PAD},
};
use image::GrayImage;
use serde::Serialize;
use types_rs::{
    bmd, bubble_ballot,
    geometry::{PixelUnit, Point, Rect, Size},
};

use crate::{
    ballot_card::Orientation,
    debug::{self, ImageDebugWriter},
    image_utils::crop_to_image,
};

use super::{rqrr, zedbar};

/// An area in a ballot image to be searched for QR codes.
pub struct DetectionArea<'a> {
    source: &'a GrayImage,
    origin: Point<PixelUnit>,
    size: Size<PixelUnit>,
    orientation: Orientation,
    cropped: OnceCell<GrayImage>,
}

impl<'a> DetectionArea<'a> {
    /// Defines an area of the given image at the specified point and size.
    /// Records that this detection area represents a particular orientation.
    ///
    /// The crop itself happens lazily on first access to
    /// [`DetectionArea::image`], so areas that are never scanned (because a
    /// QR code was already found in an earlier area) are never copied.
    #[must_use]
    pub fn new(
        img: &'a GrayImage,
        origin: Point<PixelUnit>,
        size: Size<PixelUnit>,
        orientation: Orientation,
    ) -> Self {
        Self {
            source: img,
            origin,
            size,
            orientation,
            cropped: OnceCell::new(),
        }
    }

    pub const fn origin(&self) -> Point<PixelUnit> {
        self.origin
    }

    pub fn bounds(&self) -> Rect {
        Rect::new(
            self.origin.x as i32,
            self.origin.y as i32,
            self.size.width,
            self.size.height,
        )
    }

    pub const fn orientation(&self) -> Orientation {
        self.orientation
    }

    pub fn image(&self) -> &GrayImage {
        self.cropped.get_or_init(|| {
            crop_to_image(
                self.source,
                self.origin.x,
                self.origin.y,
                self.size.width,
                self.size.height,
            )
        })
    }
}

/// Strategy for where to search for QR codes in an image.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchStrategy {
    /// Search in bottom-left and top-right corners (25% of ballot width).
    /// Optimized for bubble ballot QR code positions.
    BubbleCorners,

    /// Search the bottom 60% and top 50% of the image at full width.
    /// Matches the TypeScript summary ballot search areas, covering summary
    /// ballot QR codes that may be in the center of the page.
    Broad,
}

/// Gets the HMPB-specific detection areas: bottom-left and top-right corners.
pub fn get_hmpb_detection_areas(img: &GrayImage) -> Vec<DetectionArea<'_>> {
    let (width, height) = img.dimensions();
    // Yes, the detection area height is based on the ballot width.
    // We don't want to search more of the image in a taller ballot
    // because the QR code is anchored to the bottom anyway.
    let side = (width / 4).min(height);
    let crop_size = Size {
        width: side,
        height: side,
    };
    let bottom_left_origin = Point::new(0, height - side);
    let top_right_origin = Point::new(width - side, 0);

    vec![
        DetectionArea::new(img, bottom_left_origin, crop_size, Orientation::Portrait),
        DetectionArea::new(
            img,
            top_right_origin,
            crop_size,
            Orientation::PortraitReversed,
        ),
    ]
}

/// Gets the broad detection areas for summary (BMD) ballots: bottom 60% then
/// top 50% of the image at full width. A summary ballot's QR code is printed at
/// the top, so finding it in the bottom area means the page is upside down.
pub fn get_broad_detection_areas(img: &GrayImage) -> Vec<DetectionArea<'_>> {
    let (width, height) = img.dimensions();
    let height_midpoint = height / 2;

    // Bottom 60%: from 40% to 100% of image height
    let bottom_y = height_midpoint.saturating_sub(height / 10);
    let bottom_height = height.saturating_sub(bottom_y);
    let bottom_origin = Point::new(0, bottom_y);
    let bottom_size = Size {
        width,
        height: bottom_height,
    };

    // Top 50%: from 0% to 50% of image height
    let top_origin = Point::new(0, 0);
    let top_size = Size {
        width,
        height: height_midpoint,
    };

    vec![
        DetectionArea::new(
            img,
            bottom_origin,
            bottom_size,
            Orientation::PortraitReversed,
        ),
        DetectionArea::new(img, top_origin, top_size, Orientation::Portrait),
    ]
}

/// Gets the detection areas for a given search strategy.
pub fn get_detection_areas_for_strategy(
    img: &GrayImage,
    strategy: SearchStrategy,
) -> Vec<DetectionArea<'_>> {
    match strategy {
        SearchStrategy::BubbleCorners => get_hmpb_detection_areas(img),
        SearchStrategy::Broad => get_broad_detection_areas(img),
    }
}

/// The kind of ballot as determined by the 3-byte QR code prelude.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum QrCodeKind {
    /// `VB\x01` — bubble ballot (hand-marked paper ballot) metadata.
    BubbleBallot,
    /// `VS\x01` — summary (BMD) ballot page.
    SummaryBallot,
    /// Unrecognized prelude.
    Unknown,
}

/// Classifies QR code data by inspecting the 3-byte prelude.
#[must_use]
pub fn classify_qr_payload(bytes: &[u8]) -> QrCodeKind {
    let Some(prelude) = bytes.get(0..3) else {
        return QrCodeKind::Unknown;
    };
    match prelude.try_into() {
        Ok(bubble_ballot::PRELUDE) => QrCodeKind::BubbleBallot,
        Ok(bmd::BMD_PRELUDE) => QrCodeKind::SummaryBallot,
        _ => QrCodeKind::Unknown,
    }
}

/// Whether `bytes` starts with any prelude we have ever printed.
///
/// This is deliberately broader than [`classify_qr_payload`]: classification
/// names the payloads we can parse, while this answers whether a base64 decode
/// produced ballot data at all. The two differ for v4.0 bubble ballots, which
/// we print but no longer decode.
#[must_use]
fn is_vx_payload(bytes: &[u8]) -> bool {
    let Some(prelude) = bytes.get(0..3) else {
        return false;
    };
    matches!(
        prelude.try_into(),
        Ok(bubble_ballot::PRELUDE | bubble_ballot::PRELUDE_V4P0 | bmd::BMD_PRELUDE)
    )
}

#[derive(Debug, Clone, Copy)]
#[must_use]
pub enum Detector {
    Rqrr,
    Zedbar,
}

/// Information about a QR code found in an image.
#[derive(Debug, Clone)]
#[must_use]
pub struct Detected {
    detector: Detector,
    detection_areas: Vec<Rect>,
    bytes: Vec<u8>,
    bounds: Rect,
    orientation: Orientation,
}

impl Detected {
    pub const fn new(
        detector: Detector,
        detection_areas: Vec<Rect>,
        bytes: Vec<u8>,
        bounds: Rect,
        orientation: Orientation,
    ) -> Self {
        Self {
            detector,
            detection_areas,
            bytes,
            bounds,
            orientation,
        }
    }

    /// The detector that was used to find the QR code.
    pub const fn detector(&self) -> Detector {
        self.detector
    }

    /// Gets the data decoded from the detected QR code.
    #[must_use]
    pub fn bytes(&self) -> &[u8] {
        self.bytes.as_ref()
    }

    /// Gets the bounding box of the detected QR code.
    pub const fn bounds(&self) -> Rect {
        self.bounds
    }

    /// The orientation of the ballot as determined by the QR code position.
    #[must_use]
    pub const fn orientation(&self) -> Orientation {
        self.orientation
    }

    /// The areas of the image that were searched for QR codes.
    #[must_use]
    pub fn detection_areas(&self) -> &[Rect] {
        &self.detection_areas
    }

    /// Classifies the QR code payload by inspecting the 3-byte prelude.
    #[must_use]
    pub fn kind(&self) -> QrCodeKind {
        classify_qr_payload(&self.bytes)
    }
}

#[derive(Debug, Clone, Serialize, thiserror::Error)]
pub enum Error {
    #[error("failed to decode QR code: {message} (searched {detection_areas:?})")]
    DecodeFailed {
        detection_areas: Vec<Rect>,
        message: String,
    },
    #[error("failed to detect QR code: {message} (searched {detection_areas:?})")]
    DetectFailed {
        detection_areas: Vec<Rect>,
        message: String,
    },
    #[error("no ballot QR code detected (searched {detection_areas:?})")]
    NoQrCodeDetected { detection_areas: Vec<Rect> },
}

impl Error {
    fn detection_areas(&self) -> &[Rect] {
        match self {
            Self::DecodeFailed {
                detection_areas, ..
            }
            | Self::DetectFailed {
                detection_areas, ..
            }
            | Self::NoQrCodeDetected { detection_areas } => detection_areas,
        }
    }
}

pub type Result = std::result::Result<Detected, Error>;

/// The QR code payload is optionally prefixed so that scanning the QR code
/// with a phone opens an informational page.
const BALLOT_URL_PREFIX: &[u8] = b"https://ballot.page/vx/";

/// Accept standard base64 or URL-safe base64.
const PAYLOAD_ENGINES: [GeneralPurpose; 2] = [STANDARD, URL_SAFE_NO_PAD];

/// Unwraps a QR code payload to raw ballot data, or `None` if it isn't ballot
/// data.
///
/// The prelude is checked even when the base64 decode succeeds: the base64
/// alphabet is a superset of the alphabets a QR payload can be drawn from, so a
/// payload that was never base64 can decode without error into garbage.
pub(super) fn unwrap_qr_payload(payload: &[u8]) -> Option<Vec<u8>> {
    let stripped = payload.strip_prefix(BALLOT_URL_PREFIX).unwrap_or(payload);
    PAYLOAD_ENGINES
        .iter()
        .filter_map(|engine| engine.decode(stripped).ok())
        .find(|decoded| is_vx_payload(decoded))
        .or_else(|| is_vx_payload(payload).then(|| payload.to_vec()))
}

/// Detect a ballot QR code using the specified search strategy. QR codes that
/// don't contain ballot data are ignored.
///
/// # Errors
///
/// Returns an `Err` if no ballot QR codes are detected.
pub fn detect_with_strategy(
    img: &GrayImage,
    strategy: SearchStrategy,
    debug: &ImageDebugWriter,
) -> Result {
    // Cropping to the strategy's search areas is dramatically cheaper than
    // scanning the whole image: both decoders scale poorly with image area,
    // and the cost of producing the crops themselves is negligible.
    let areas = get_detection_areas_for_strategy(img, strategy);

    // Try zedbar first because on representative ballot images it decodes
    // more QR codes than rqrr and is faster per call. rqrr is kept as a
    // fallback to catch the rare cases zedbar misses.
    let zedbar_result = zedbar::detect_in_areas(&areas);
    let detect_result = zedbar_result.or_else(|_| rqrr::detect_in_areas(&areas));
    let detection_areas = match detect_result {
        Ok(ref qr_code) => qr_code.detection_areas().to_vec(),
        Err(ref e) => e.detection_areas().to_vec(),
    };

    debug.write("qr_code", |canvas| {
        debug::draw_qr_code_debug_image_mut(canvas, detect_result.as_ref().ok(), &detection_areas);
    });

    detect_result
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod test {
    use std::path::PathBuf;

    use proptest::proptest;
    use types_rs::geometry::Rect;

    use crate::ballot_card::Orientation;

    use super::*;

    #[test]
    fn test_classify_bubble_ballot() {
        assert_eq!(
            classify_qr_payload(&[0x56, 0x42, 0x01, 0xff]),
            QrCodeKind::BubbleBallot
        );
    }

    #[test]
    fn test_classify_summary_ballot() {
        assert_eq!(
            classify_qr_payload(&[0x56, 0x53, 0x01, 0xab]),
            QrCodeKind::SummaryBallot
        );
    }

    #[test]
    fn test_classify_empty() {
        assert_eq!(classify_qr_payload(&[]), QrCodeKind::Unknown);
    }

    #[test]
    fn test_classify_too_short() {
        assert_eq!(classify_qr_payload(&[0x56, 0x50]), QrCodeKind::Unknown);
    }

    #[test]
    fn test_classify_garbage() {
        assert_eq!(
            classify_qr_payload(&[0x00, 0x00, 0x00]),
            QrCodeKind::Unknown
        );
    }

    #[test]
    fn test_bubble_corners_on_image_wider_than_four_times_its_height() {
        let img = GrayImage::from_pixel(904, 210, image::Luma([255]));
        assert!(matches!(
            detect_with_strategy(
                &img,
                SearchStrategy::BubbleCorners,
                &ImageDebugWriter::disabled()
            ),
            Err(Error::NoQrCodeDetected { .. })
        ));
    }

    proptest! {
        #[test]
        fn test_classify_never_panics(bytes: Vec<u8>) {
            let _ = classify_qr_payload(&bytes);
        }
    }

    #[test]
    fn test_unwrap_base64_wrapped_payload() {
        let raw = [0x56, 0x53, 0x01, 0xab, 0xcd];
        let wrapped = STANDARD.encode(raw);
        assert_eq!(unwrap_qr_payload(wrapped.as_bytes()).unwrap(), raw);
    }

    #[test]
    fn test_unwrap_accepts_raw_ballot_payload() {
        let raw = [0x56, 0x42, 0x01, 0xab, 0xcd];
        assert_eq!(unwrap_qr_payload(&raw).unwrap(), raw);
    }

    #[test]
    fn test_unwrap_recognizes_deprecated_v4p0_payload() {
        let raw = [0x56, 0x50, 0x02, 0xab, 0xcd];
        let wrapped = STANDARD.encode(raw);
        assert_eq!(unwrap_qr_payload(wrapped.as_bytes()).unwrap(), raw);
    }

    /// A payload drawn from the base64 alphabet can decode without error even
    /// though it was never base64.
    #[test]
    fn test_unwrap_rejects_non_ballot_payloads() {
        for payload in [
            "",
            "https://example.com/",
            "https://ballot.page/vx/",
            "VXBABCDEFGH01234567",
            "VXBABCDEFGH012345678",
            "VXBABCDEFGH0123456789",
            "1234567890123456",
        ] {
            assert_eq!(unwrap_qr_payload(payload.as_bytes()), None, "{payload}");
        }
    }

    proptest! {
        #[test]
        fn test_unwrap_only_produces_ballot_payloads(bytes: Vec<u8>) {
            assert!(unwrap_qr_payload(&bytes).is_none_or(|p| is_vx_payload(&p)));
        }

        #[test]
        fn test_unwrap_only_produces_ballot_payloads_from_base64_alphabet(
            payload in "[A-Za-z0-9+/]{0,64}"
        ) {
            assert!(unwrap_qr_payload(payload.as_bytes()).is_none_or(|p| is_vx_payload(&p)));
        }
    }

    /// Test every form that the payload may take
    #[test]
    fn test_unwrap_accepted_base64_forms() {
        let raw = [0x56, 0x42, 0x01, 0xfb, 0xff];
        assert_eq!(STANDARD.encode(raw), "VkIB+/8=");

        for encoded in [STANDARD.encode(raw), URL_SAFE_NO_PAD.encode(raw)] {
            for payload in [encoded.clone(), format!("https://ballot.page/vx/{encoded}")] {
                let expected: &[u8] = &raw;
                assert_eq!(unwrap_qr_payload(payload.as_bytes()).unwrap(), expected);
            }
        }
    }

    #[test]
    fn test_hmpb_detection_areas() {
        let image = GrayImage::new(1000, 2000);
        let areas = get_hmpb_detection_areas(&image);
        assert_eq!(areas.len(), 2);

        // Bottom-left corner: 25% width, anchored to bottom
        assert_eq!(areas[0].bounds(), Rect::new(0, 1750, 250, 250));
        assert_eq!(areas[0].orientation(), Orientation::Portrait);

        // Top-right corner: 25% width, anchored to top
        assert_eq!(areas[1].bounds(), Rect::new(750, 0, 250, 250));
        assert_eq!(areas[1].orientation(), Orientation::PortraitReversed);
    }

    #[test]
    fn test_broad_detection_areas() {
        let image = GrayImage::new(1000, 2000);
        let areas = get_broad_detection_areas(&image);
        assert_eq!(areas.len(), 2);

        // Bottom 60%: from 40% to 100% of height, full width
        assert_eq!(areas[0].bounds(), Rect::new(0, 800, 1000, 1200));
        assert_eq!(areas[0].orientation(), Orientation::PortraitReversed);

        // Top 50%: from 0% to 50% of height, full width
        assert_eq!(areas[1].bounds(), Rect::new(0, 0, 1000, 1000));
        assert_eq!(areas[1].orientation(), Orientation::Portrait);
    }

    #[test]
    fn test_detect_qr_code() {
        let fixture_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures");
        let image_path = fixture_path.join("all-bubble-ballot/blank-front.jpg");
        let image = image::open(image_path).unwrap().into_luma8();
        let qr_code = detect_with_strategy(
            &image,
            SearchStrategy::BubbleCorners,
            &ImageDebugWriter::disabled(),
        )
        .unwrap();
        assert_eq!(
            qr_code.bytes(),
            vec![
                0x56, 0x50, 0x02, 0xf1, 0x3f, 0x4a, 0xb3, 0x76, 0xfb, 0xaa, 0xf9, 0x14, 0x37, 0x00,
                0x00, 0x00, 0x03, 0x00
            ]
        );
        assert_eq!(qr_code.bounds(), Rect::new(88, 1997, 118, 118));
        assert_eq!(qr_code.orientation(), Orientation::Portrait);
    }

    #[test]
    fn test_detect_qr_code_in_skewed_image() {
        let fixture_path =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/alameda-test");
        let top_path = fixture_path.join("scan-skewed-side-a.jpeg");
        let bottom_path = fixture_path.join("scan-skewed-side-b.jpeg");
        let _ = detect_with_strategy(
            &image::open(top_path).unwrap().into_luma8(),
            SearchStrategy::BubbleCorners,
            &ImageDebugWriter::disabled(),
        )
        .expect("top QR code should be detected");
        let _ = detect_with_strategy(
            &image::open(bottom_path).unwrap().into_luma8(),
            SearchStrategy::BubbleCorners,
            &ImageDebugWriter::disabled(),
        )
        .expect("bottom QR code should be detected");
    }

    fn load_summary_ballot_fixture(name: &str) -> GrayImage {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../test/fixtures/famous-names-summary-ballot")
            .join(name);
        image::open(path).unwrap().into_luma8()
    }

    #[test]
    fn test_detect_summary_ballot_qr_code() {
        let image = load_summary_ballot_fixture("summary-page.png");
        let qr_code =
            detect_with_strategy(&image, SearchStrategy::Broad, &ImageDebugWriter::disabled())
                .unwrap();
        assert_eq!(qr_code.kind(), QrCodeKind::SummaryBallot);
        assert_eq!(qr_code.orientation(), Orientation::Portrait);
    }

    #[test]
    fn test_detect_upside_down_summary_ballot_qr_code() {
        let mut image = load_summary_ballot_fixture("summary-page.png");
        image::imageops::rotate180_in_place(&mut image);
        let qr_code =
            detect_with_strategy(&image, SearchStrategy::Broad, &ImageDebugWriter::disabled())
                .unwrap();
        assert_eq!(qr_code.kind(), QrCodeKind::SummaryBallot);
        assert_eq!(qr_code.orientation(), Orientation::PortraitReversed);
    }

    /// rqrr stands in for the TypeScript interpreter's quirc fallback, so it
    /// must be able to read a summary ballot QR code on its own.
    #[test]
    fn test_rqrr_detects_summary_ballot_qr_code() {
        let image = load_summary_ballot_fixture("summary-page.png");
        let areas = get_broad_detection_areas(&image);
        let qr_code = rqrr::detect_in_areas(&areas).unwrap();
        assert_eq!(qr_code.kind(), QrCodeKind::SummaryBallot);
        assert_eq!(qr_code.orientation(), Orientation::Portrait);
    }

    #[test]
    fn test_detect_no_qr_code_on_blank_page() {
        let image = load_summary_ballot_fixture("blank-page.png");
        assert!(matches!(
            detect_with_strategy(&image, SearchStrategy::Broad, &ImageDebugWriter::disabled()),
            Err(Error::NoQrCodeDetected { .. })
        ));
    }

    const BALLOT_PAYLOAD: [u8; 8] = [0x56, 0x42, 0x01, 0xab, 0xcd, 0x80, 0xff, 0x00];
    const OTHER_PAYLOAD: &[u8] = b"https://example.com/";

    const PAGE_SIZE: (u32, u32) = (1000, 1400);
    const BOTTOM_AREA_POSITIONS: [(i64, i64); 2] = [(100, 1000), (600, 1000)];
    const TOP_AREA_POSITION: (i64, i64) = (100, 100);

    fn page_with_qr_codes(qr_codes: &[(&[u8], (i64, i64))]) -> GrayImage {
        let (width, height) = PAGE_SIZE;
        let mut page = GrayImage::from_pixel(width, height, image::Luma([255]));
        for (payload, (x, y)) in qr_codes {
            let code = qrcode::QrCode::new(payload).unwrap();
            let modules = code.to_colors();
            let scale = 5;
            let size = code.width() as u32 * scale;
            let image = GrayImage::from_fn(size, size, |px, py| {
                let index = (py / scale) as usize * code.width() + (px / scale) as usize;
                image::Luma([modules[index].select(0, 255)])
            });
            image::imageops::overlay(&mut page, &image, *x, *y);
        }
        page
    }

    type DetectInAreas = fn(&[DetectionArea<'_>]) -> Result;
    const DETECTORS: [DetectInAreas; 2] = [zedbar::detect_in_areas, rqrr::detect_in_areas];

    #[test]
    fn test_ignores_non_ballot_qr_code_in_same_area() {
        let [left, right] = BOTTOM_AREA_POSITIONS;
        for (ballot_position, other_position) in [(left, right), (right, left)] {
            let page = page_with_qr_codes(&[
                (&BALLOT_PAYLOAD, ballot_position),
                (OTHER_PAYLOAD, other_position),
            ]);
            for detect_in_areas in DETECTORS {
                let detected = detect_in_areas(&get_broad_detection_areas(&page)).unwrap();
                assert_eq!(detected.bytes(), BALLOT_PAYLOAD);
                assert!((i64::from(detected.bounds().left()) - ballot_position.0).abs() < 10);
            }
        }
    }

    #[test]
    fn test_ignores_non_ballot_qr_code_in_earlier_area() {
        let page = page_with_qr_codes(&[
            (OTHER_PAYLOAD, BOTTOM_AREA_POSITIONS[0]),
            (&BALLOT_PAYLOAD, TOP_AREA_POSITION),
        ]);
        for detect_in_areas in DETECTORS {
            let detected = detect_in_areas(&get_broad_detection_areas(&page)).unwrap();
            assert_eq!(detected.bytes(), BALLOT_PAYLOAD);
            assert_eq!(detected.orientation(), Orientation::Portrait);
        }
    }

    #[test]
    fn test_only_non_ballot_qr_code() {
        let page = page_with_qr_codes(&[(OTHER_PAYLOAD, TOP_AREA_POSITION)]);
        assert!(matches!(
            detect_with_strategy(&page, SearchStrategy::Broad, &ImageDebugWriter::disabled()),
            Err(Error::NoQrCodeDetected { .. })
        ));
    }
}
