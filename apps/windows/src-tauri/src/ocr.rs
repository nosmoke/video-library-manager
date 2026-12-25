//! Reads the words in a picture with the text recognition that is part of
//! Windows. Nothing leaves the PC.

use image::RgbImage;
use serde::Serialize;

/// One line of text. All numbers are parts of the picture's height or width.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Line {
    pub text: String,
    pub top: f32,
    pub height: f32,
    pub width: f32,
}

/// Empty also where Windows has no text recognition for the person's languages.
#[cfg(not(windows))]
pub fn read(_: &RgbImage) -> Vec<Line> {
    Vec::new()
}

#[cfg(windows)]
pub fn read(picture: &RgbImage) -> Vec<Line> {
    recognize(picture).unwrap_or_default()
}

/// The thread must have started COM.
#[cfg(windows)]
fn recognize(picture: &RgbImage) -> windows::core::Result<Vec<Line>> {
    use windows::{
        Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
    };
    let (width, height) = picture.dimensions();
    let bgra: Vec<u8> = picture
        .pixels()
        .flat_map(|pixel| [pixel[2], pixel[1], pixel[0], 255])
        .collect();
    let writer = DataWriter::new()?;
    writer.WriteBytes(&bgra)?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Bgra8,
        width as i32,
        height as i32,
    )?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let mut lines = Vec::new();
    for line in engine.RecognizeAsync(&bitmap)?.join()?.Lines()? {
        let (mut top, mut bottom) = (f32::MAX, 0f32);
        let (mut left, mut right) = (f32::MAX, 0f32);
        for word in line.Words()? {
            let place = word.BoundingRect()?;
            top = top.min(place.Y);
            bottom = bottom.max(place.Y + place.Height);
            left = left.min(place.X);
            right = right.max(place.X + place.Width);
        }
        lines.push(Line {
            text: line.Text()?.to_string(),
            top: top / height as f32,
            height: (bottom - top).max(0.0) / height as f32,
            width: (right - left).max(0.0) / width as f32,
        });
    }
    Ok(lines)
}
