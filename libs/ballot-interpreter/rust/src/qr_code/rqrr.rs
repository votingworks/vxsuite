use rqrr::PreparedImage;
use types_rs::geometry::{PixelUnit, Point, Rect};

use super::detect::{Detected, DetectionArea, Detector, Error, Result, unwrap_qr_payload};

/// Uses the `rqrr` QR code library to detect a ballot QR code in the given
/// detection areas.
pub fn detect_in_areas(detection_areas: &[DetectionArea<'_>]) -> Result {
    let detection_area_rects = detection_areas.iter().map(DetectionArea::bounds).collect();
    let mut decode_error = None;
    for area in detection_areas {
        let mut prepared_img = PreparedImage::prepare(area.image().clone());
        for grid in prepared_img.detect_grids() {
            let mut bytes = Vec::new();
            if let Err(e) = grid.decode_to(&mut bytes) {
                decode_error.get_or_insert(e);
                continue;
            }
            if let Some(payload) = unwrap_qr_payload(&bytes) {
                return Ok(Detected::new(
                    Detector::Rqrr,
                    detection_area_rects,
                    payload,
                    get_original_bounds_rqrr(area.origin(), &grid),
                    area.orientation(),
                ));
            }
        }
    }

    Err(match decode_error {
        Some(e) => Error::DecodeFailed {
            detection_areas: detection_area_rects,
            message: e.to_string(),
        },
        None => Error::NoQrCodeDetected {
            detection_areas: detection_area_rects,
        },
    })
}

const fn get_original_bounds_rqrr<G>(origin: Point<PixelUnit>, qr_code: &rqrr::Grid<G>) -> Rect {
    let [top_left, top_right, _bottom_right, bottom_left] = qr_code.bounds;
    Rect::new(
        origin.x as i32 + top_left.x,
        origin.y as i32 + top_left.y,
        (top_right.x - top_left.x) as u32,
        (bottom_left.y - top_left.y) as u32,
    )
}
