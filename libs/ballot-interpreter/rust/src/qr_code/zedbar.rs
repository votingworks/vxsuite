use image::{EncodableLayout, GrayImage};
use types_rs::geometry::{PixelUnit, Point, Rect};
use zedbar::{DecoderConfig, Image, Scanner, SymbolType, config};

use super::detect::{Detected, DetectionArea, Detector, Error, Result, unwrap_qr_payload};

/// Uses the `zedbar` QR code library to detect a ballot QR code in the given
/// detection areas.
pub fn detect_in_areas(detection_areas: &[DetectionArea<'_>]) -> Result {
    let detection_area_rects = detection_areas.iter().map(DetectionArea::bounds).collect();
    for area in detection_areas {
        match scan_image_for_qr_codes(area.image()) {
            Ok(qr_codes) => {
                if let Some((data, bounds)) = qr_codes
                    .into_iter()
                    .find_map(|(data, bounds)| Some((unwrap_qr_payload(&data)?, bounds)))
                {
                    let bounds = offset_bounds(area.origin(), &bounds);
                    return Ok(Detected::new(
                        Detector::Zedbar,
                        detection_area_rects,
                        data,
                        bounds,
                        area.orientation(),
                    ));
                }
            }
            Err(e) => {
                return Err(Error::DetectFailed {
                    detection_areas: detection_area_rects,
                    message: e.to_string(),
                });
            }
        }
    }

    Err(Error::NoQrCodeDetected {
        detection_areas: detection_area_rects,
    })
}

/// Configures a `zedbar` scanner to only look for QR codes and returns the
/// results of the scan.
fn scan_image_for_qr_codes(
    image: &GrayImage,
) -> std::result::Result<Vec<(Vec<u8>, Rect)>, zedbar::Error> {
    // When the fast search isn't enough, scan every other row and column rather
    // than every one. The ballot QR codes are ~118px with ~25px finder patterns
    // at scan resolution, so a density of 2 still crosses each finder pattern
    // many times.
    let config = DecoderConfig::new()
        .enable(config::QrCode)
        .qr_scan_mode(config::QrScanMode::FastFirst)
        .scan_density(2, 2);
    let mut scanner = Scanner::with_config(config);
    let mut img = Image::from_gray(image.as_bytes(), image.width(), image.height())?;
    let symbols = scanner.scan(&mut img);
    let crop_bounds = Rect::new(0, 0, image.width(), image.height());
    Ok(symbols
        .into_iter()
        .filter(|s| s.symbol_type() == SymbolType::QrCode)
        .map(|s| {
            let bounds = s
                .bounds()
                .map_or(crop_bounds, |b| Rect::new(b.x, b.y, b.width, b.height));
            (s.raw_data().unwrap_or_else(|| s.data()).to_vec(), bounds)
        })
        .collect())
}

fn offset_bounds(origin: Point<PixelUnit>, bounds: &Rect) -> Rect {
    Rect::new(
        origin.x as i32 + bounds.left(),
        origin.y as i32 + bounds.top(),
        bounds.width(),
        bounds.height(),
    )
}
