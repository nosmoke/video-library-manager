//! Still images from videos, made by Windows itself. It uses the same codecs as
//! the thumbnails in File Explorer, so whatever shows a picture there works here.

use crate::disc::{self, Sample};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, imageops::FilterType, RgbImage};
use serde::Serialize;
use std::{path::PathBuf, time::Duration};
use tokio::{sync::oneshot, time::timeout};

/// How large a picture may become. Both are well below MAX_THUMBNAIL_BYTES in
/// packages/core/src/format.ts.
#[derive(Clone, Copy)]
pub struct Limit {
    side: u32,
    bytes: usize,
}
pub const FRAME: Limit = Limit {
    side: 400,
    bytes: 30_000,
};
/// A poster has small print, and is shown larger.
pub const POSTER: Limit = Limit {
    side: 600,
    bytes: 45_000,
};
const TIME_TO_READ: Duration = Duration::from_secs(60);

#[derive(Serialize)]
pub struct Still {
    width: u32,
    height: u32,
    /// JPEG, as base64.
    image: String,
}

/// None when Windows cannot make a picture of this video, such as a damaged one.
#[tauri::command]
pub async fn still_image(path: PathBuf) -> Result<Option<Still>, String> {
    // A drive that is offline says nothing about the video.
    let Some(video) = tokio::task::spawn_blocking(move || video_at(path))
        .await
        .unwrap_or(None)
    else {
        return Err("the file cannot be reached".into());
    };
    let (send, receive) = oneshot::channel();
    // A thread of its own: a codec can hang, and must then not block anything else.
    std::thread::spawn(move || {
        let _ = send.send(frame(video.path()));
    });
    let frame = match timeout(TIME_TO_READ, receive).await {
        Ok(Ok(Some(frame))) => frame,
        _ => return Ok(None),
    };
    still(&frame, FRAME).map(Some)
}

pub fn still(picture: &RgbImage, limit: Limit) -> Result<Still, String> {
    let ((width, height), jpeg) = compress(picture, limit)?;
    Ok(Still {
        width,
        height,
        image: STANDARD.encode(jpeg),
    })
}

/// The file to look into: that of the video, or one from the film on a disc.
pub fn video_at(path: PathBuf) -> Option<Sample> {
    match disc::find(&path).ok()? {
        Some(disc) => disc.sample(),
        None => path.is_file().then(|| path.into()),
    }
}

fn compress(frame: &RgbImage, limit: Limit) -> Result<((u32, u32), Vec<u8>), String> {
    let (width, height) = frame.dimensions();
    let scale = f64::from(limit.side) / f64::from(width.max(height).max(1));
    let size = |side: u32| ((f64::from(side) * scale.min(1.0)).round() as u32).max(1);
    let (width, height) = (size(width), size(height));
    let small = image::imageops::resize(frame, width, height, FilterType::Triangle);
    let mut jpeg = Vec::new();
    for quality in [75, 60, 45, 30] {
        jpeg.clear();
        JpegEncoder::new_with_quality(&mut jpeg, quality)
            .encode_image(&small)
            .map_err(|error| error.to_string())?;
        if jpeg.len() <= limit.bytes {
            break;
        }
    }
    Ok(((width, height), jpeg))
}

#[cfg(not(windows))]
fn frame(_: &std::path::Path) -> Option<RgbImage> {
    None
}

#[cfg(windows)]
fn frame(path: &std::path::Path) -> Option<RgbImage> {
    use windows::{
        core::HSTRING,
        Win32::{
            Foundation::SIZE,
            Graphics::Gdi::DeleteObject,
            System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
            UI::Shell::{
                IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_THUMBNAILONLY,
            },
        },
    };
    let side = FRAME.side as i32;
    // The shell takes backslashes only. Going through the parts of the path writes them.
    let path: PathBuf = path.components().collect();
    // SAFETY: COM is started and ended on this thread, which belongs to this
    // call, and the bitmap is freed exactly once.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().ok()?;
        let frame = (|| {
            let item: IShellItemImageFactory =
                SHCreateItemFromParsingName(&HSTRING::from(path.as_path()), None).ok()?;
            let bitmap = item
                .GetImage(SIZE { cx: side, cy: side }, SIIGBF_THUMBNAILONLY)
                .ok()?;
            let frame = pixels(bitmap);
            let _ = DeleteObject(bitmap.into());
            frame
        })();
        CoUninitialize();
        frame
    }
}

#[cfg(windows)]
unsafe fn pixels(bitmap: windows::Win32::Graphics::Gdi::HBITMAP) -> Option<RgbImage> {
    use windows::Win32::Graphics::Gdi::{
        GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
        DIB_RGB_COLORS,
    };
    let mut about = BITMAP::default();
    let size = std::mem::size_of::<BITMAP>() as i32;
    if GetObjectW(bitmap.into(), size, Some((&raw mut about).cast())) == 0 {
        return None;
    }
    let (width, height) = (about.bmWidth, about.bmHeight.abs());
    if width <= 0 || height <= 0 {
        return None;
    }
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height, // from top to bottom
            biPlanes: 1,
            biBitCount: 32,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bgra = vec![0u8; width as usize * height as usize * 4];
    let screen = GetDC(None);
    let lines = GetDIBits(
        screen,
        bitmap,
        0,
        height as u32,
        Some(bgra.as_mut_ptr().cast()),
        &mut info,
        DIB_RGB_COLORS,
    );
    ReleaseDC(None, screen);
    if lines != height {
        return None;
    }
    let rgb = bgra
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|[blue, green, red, _]| [*red, *green, *blue])
        .collect();
    RgbImage::from_raw(width as u32, height as u32, rgb)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// The color in the middle of a picture.
    pub fn middle(still: &Still) -> [u8; 3] {
        let jpeg = STANDARD.decode(&still.image).unwrap();
        let decoded = image::load_from_memory(&jpeg).unwrap().to_rgb8();
        decoded.get_pixel(still.width / 2, still.height / 2).0
    }

    #[test]
    fn a_large_and_noisy_frame_becomes_small_enough() {
        let mut state = 1u32;
        let noise = RgbImage::from_fn(1920, 1080, |_, _| {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            image::Rgb(state.to_le_bytes()[..3].try_into().unwrap())
        });
        let (size, jpeg) = compress(&noise, FRAME).unwrap();
        assert_eq!(size, (400, 225));
        assert!(jpeg.len() < 60_000, "{} bytes", jpeg.len());
        assert!(compress(&noise, POSTER).unwrap().1.len() <= 60_000);
        let small = RgbImage::new(100, 50);
        assert_eq!(compress(&small, FRAME).unwrap().0, (100, 50));
    }

    #[tokio::test]
    async fn a_missing_file_is_not_a_damaged_one() {
        assert!(still_image("no such file.mp4".into()).await.is_err());
    }

    #[cfg(windows)]
    fn sample(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/videos")
            .join(name)
    }

    /// The samples are red, so the result shows that a real frame was read.
    #[cfg(windows)]
    #[tokio::test]
    async fn common_formats_give_a_still() {
        for name in ["h264.mp4", "h264.mkv", "mpeg4.avi", "wmv2.wmv"] {
            let still = still_image(sample(name)).await.unwrap();
            let still = still.unwrap_or_else(|| panic!("no still from {name}"));
            let [red, green, blue] = middle(&still);
            assert!(
                red > 150 && green < 90 && blue < 90,
                "{name}: {red} {green} {blue}"
            );
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_damaged_file_gives_none() {
        assert!(still_image(sample("damaged.mp4")).await.unwrap().is_none());
    }
}
