//! Looks at several moments of a video, to find the one that shows its title.
//! Windows decodes the video, with the same codecs as for its own player, or
//! else ffmpeg does where it is installed. What neither can decode still has the
//! one picture from still.rs.

use crate::{
    ffmpeg,
    ocr::Line,
    still::{self, Still, FRAME},
};
use image::RgbImage;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio::{sync::oneshot, time::timeout};

/// Titles are nearly always in the first minutes, also after a scene before them.
const BEGINNING: f64 = 8.0 * 60.0;
const STEP: f64 = 4.0;
/// Then it goes on with what it has. A slow network must not hold up the rest.
const TIME_TO_LOOK: Duration = Duration::from_secs(60);
const TIME_TO_ANSWER: Duration = Duration::from_secs(120);
/// Enough to read a title, and little enough to be quick.
const WIDTH_TO_READ: u32 = 960;

/// What there is to see at one moment. The app chooses with it; see pictures.ts.
#[derive(Debug, Serialize)]
pub struct Frame {
    seconds: f64,
    lines: Vec<Line>,
    /// 0 for black and 1 for white.
    brightness: f32,
    /// How much the brightness differs within the picture: 0 for one plain color.
    contrast: f32,
}

/// The moments to look at: many at the beginning, and a few later for a picture
/// of the video itself.
fn moments(duration: f64) -> Vec<f64> {
    let end = BEGINNING.min(duration * 0.25).max(duration.min(60.0));
    let step = STEP.min(end / 12.0).max(0.5);
    let mut all: Vec<f64> = (0..)
        .map(|n| f64::from(n) * step)
        .take_while(|at| *at < end)
        .collect();
    all.extend(
        [0.3, 0.45, 0.6]
            .map(|part| part * duration)
            .into_iter()
            .filter(|at| *at >= end && *at > 0.0),
    );
    all
}

fn brightness_and_contrast(picture: &RgbImage) -> (f32, f32) {
    let values: Vec<f32> = picture
        .pixels()
        .step_by(7)
        .map(|p| (0.3 * f32::from(p[0]) + 0.59 * f32::from(p[1]) + 0.11 * f32::from(p[2])) / 255.0)
        .collect();
    let count = values.len().max(1) as f32;
    let mean = values.iter().sum::<f32>() / count;
    let spread = values.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / count;
    (mean, spread.sqrt())
}

/// The moments that a person's click asked for, as parts of the video from 0 to 1.
fn moments_at(parts: &[f64], duration: f64) -> Vec<f64> {
    let inside = parts.iter().filter(|part| (0.0..1.0).contains(*part));
    inside.map(|part| part * duration).collect()
}

/// What can be seen at several moments: at these parts of the video, or else
/// where a title is likely. Empty when this video cannot be decoded, and an
/// error when the file is out of reach.
#[tauri::command]
pub async fn read_frames(path: PathBuf, parts: Option<Vec<f64>>) -> Result<Vec<Frame>, String> {
    on_video(path, move |path| {
        let started = Instant::now();
        let mut frames: Vec<Frame> = Vec::new();
        let mut last = -1.0;
        let wanted = |duration| match &parts {
            Some(parts) => moments_at(parts, duration),
            None => moments(duration),
        };
        each(path, wanted, |seconds, picture| {
            // Several moments can lead to the same picture.
            if seconds != last {
                last = seconds;
                let small = to_read(picture);
                let (brightness, contrast) = brightness_and_contrast(&small);
                // Nothing can be read in a black picture.
                let lines = if contrast < 0.01 {
                    Vec::new()
                } else {
                    crate::ocr::read(&small)
                };
                frames.push(Frame {
                    seconds,
                    lines,
                    brightness,
                    contrast,
                });
            }
            started.elapsed() < TIME_TO_LOOK
        });
        frames
    })
    .await
}

/// The pictures at moments that `read_frames` gave, in the same order.
#[tauri::command]
pub async fn pictures_at(path: PathBuf, seconds: Vec<f64>) -> Result<Vec<Still>, String> {
    on_video(path, move |path| {
        let mut stills = Vec::new();
        each(
            path,
            // A little later, or rounding could lead to the picture before it.
            |_| seconds.iter().map(|at| at + 0.001).collect(),
            |_, picture| match still::still(&picture, FRAME) {
                Ok(still) => {
                    stills.push(still);
                    true
                }
                Err(_) => false,
            },
        );
        // Without all of them, it is not known which is which.
        if stills.len() == seconds.len() {
            stills
        } else {
            Vec::new()
        }
    })
    .await
}

/// Calls `show` with the picture at each of the moments and its time, until it
/// returns false.
fn each(
    path: &Path,
    moments: impl Fn(f64) -> Vec<f64>,
    mut show: impl FnMut(f64, RgbImage) -> bool,
) {
    let mut has_any = false;
    decode::each(path, &moments, |seconds, picture| {
        has_any = true;
        show(seconds, picture)
    });
    if !has_any {
        ffmpeg::each(path, moments, show);
    }
}

fn to_read(picture: RgbImage) -> RgbImage {
    let (width, height) = picture.dimensions();
    if width <= WIDTH_TO_READ {
        return picture;
    }
    let height = (height * WIDTH_TO_READ / width).max(1);
    image::imageops::thumbnail(&picture, WIDTH_TO_READ, height)
}

async fn on_video<T: Default + Send + 'static>(
    path: PathBuf,
    look: impl FnOnce(&Path) -> T + Send + 'static,
) -> Result<T, String> {
    let video = tokio::task::spawn_blocking(move || still::video_at(path));
    let Some(video) = video.await.unwrap_or(None) else {
        return Err("the file cannot be reached".into());
    };
    let (send, receive) = oneshot::channel();
    // A thread of its own: a codec can hang, and must then not block anything else.
    std::thread::spawn(move || {
        let _ = send.send(look(video.path()));
    });
    Ok(match timeout(TIME_TO_ANSWER, receive).await {
        Ok(Ok(found)) => found,
        _ => T::default(),
    })
}

#[cfg(not(windows))]
mod decode {
    use super::*;
    pub fn each(_: &Path, _: impl FnOnce(f64) -> Vec<f64>, _: impl FnMut(f64, RgbImage) -> bool) {}
}

#[cfg(windows)]
mod decode {
    use super::*;
    use windows::{
        core::{Result, GUID, HSTRING},
        Win32::{
            Media::MediaFoundation::*,
            System::Com::{
                CoInitializeEx, CoUninitialize, StructuredStorage::PROPVARIANT,
                COINIT_MULTITHREADED,
            },
        },
    };

    const VIDEO: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
    const TICKS: f64 = 10_000_000.0;

    /// Calls `show` with the picture at each of the moments and its own time,
    /// until it returns false. A video that cannot be decoded shows nothing.
    pub fn each(
        path: &Path,
        moments: impl FnOnce(f64) -> Vec<f64>,
        show: impl FnMut(f64, RgbImage) -> bool,
    ) {
        // SAFETY: COM and Media Foundation are started and ended on this
        // thread, and everything made with them is gone before they end.
        unsafe {
            if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                return;
            }
            if MFStartup(MF_VERSION, MFSTARTUP_LITE).is_ok() {
                let _ = all(path, moments, show);
                let _ = MFShutdown();
            }
            CoUninitialize();
        }
    }

    unsafe fn all(
        path: &Path,
        moments: impl FnOnce(f64) -> Vec<f64>,
        mut show: impl FnMut(f64, RgbImage) -> bool,
    ) -> Result<()> {
        let mut attributes = None;
        MFCreateAttributes(&mut attributes, 1)?;
        if let Some(attributes) = &attributes {
            // Converts the colors to RGB.
            attributes.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1)?;
        }
        let path: PathBuf = path.components().collect();
        let reader =
            MFCreateSourceReaderFromURL(&HSTRING::from(path.as_path()), attributes.as_ref())?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false)?;
        reader.SetStreamSelection(VIDEO, true)?;
        let wanted = MFCreateMediaType()?;
        wanted.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        wanted.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
        reader.SetCurrentMediaType(VIDEO, None, &wanted)?;

        let length = reader
            .GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)?;
        let duration = u64::try_from(&length)? as f64 / TICKS;
        for moment in moments(duration) {
            let position = PROPVARIANT::from((moment * TICKS) as i64);
            // To the last key frame before it, which needs no other frames.
            reader.SetCurrentPosition(&GUID::zeroed(), &position)?;
            let Some((time, sample)) = next(&reader)? else {
                continue;
            };
            let Some(picture) = pixels(&reader, &sample)? else {
                return Ok(());
            };
            if !show(time as f64 / TICKS, picture) {
                break;
            }
        }
        Ok(())
    }

    /// None at the end of the video.
    unsafe fn next(reader: &IMFSourceReader) -> Result<Option<(i64, IMFSample)>> {
        // A gap in the video gives no picture. This many are not normal.
        for _ in 0..100 {
            let (mut flags, mut time, mut sample) = (0u32, 0i64, None);
            reader.ReadSample(
                VIDEO,
                0,
                None,
                Some(&mut flags),
                Some(&mut time),
                Some(&mut sample),
            )?;
            if let Some(sample) = sample {
                return Ok(Some((time, sample)));
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        Ok(None)
    }

    unsafe fn pixels(reader: &IMFSourceReader, sample: &IMFSample) -> Result<Option<RgbImage>> {
        // It can change within a video.
        let format = reader.GetCurrentMediaType(VIDEO)?;
        let pair = |value: u64| ((value >> 32) as u32, value as u32);
        let (width, height) = pair(format.GetUINT64(&MF_MT_FRAME_SIZE)?);
        let stride = format
            .GetUINT32(&MF_MT_DEFAULT_STRIDE)
            .map_or(width as i32 * 4, |stride| stride as i32);
        let row = stride.unsigned_abs() as usize;
        let buffer = sample.ConvertToContiguousBuffer()?;
        let (mut data, mut length) = (std::ptr::null_mut(), 0u32);
        buffer.Lock(&mut data, None, Some(&mut length))?;
        // The buffer stays locked until this copy is made.
        let bytes = std::slice::from_raw_parts(data, length as usize).to_vec();
        buffer.Unlock()?;
        let (columns, rows) = (width as usize, height as usize);
        if columns == 0 || rows == 0 || row < columns * 4 || bytes.len() < row * rows {
            return Ok(None);
        }
        let mut rgb = Vec::with_capacity(columns * rows * 3);
        for y in 0..rows {
            // With a negative stride, the lowest row comes first.
            let y = if stride < 0 { rows - 1 - y } else { y };
            for pixel in bytes[y * row..][..columns * 4].as_chunks::<4>().0 {
                rgb.extend([pixel[2], pixel[1], pixel[0]]);
            }
        }
        let picture = RgbImage::from_raw(width, height, rgb);
        let (across, down) = format
            .GetUINT64(&MF_MT_PIXEL_ASPECT_RATIO)
            .map_or((1, 1), pair);
        // The pixels of a DVD are not square.
        Ok(picture.map(|picture| {
            if across == down || across == 0 || down == 0 {
                return picture;
            }
            let wide = (u64::from(width) * u64::from(across) / u64::from(down)).clamp(1, 8192);
            image::imageops::thumbnail(&picture, wide as u32, height)
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_mostly_at_the_beginning() {
        let film = moments(2.0 * 3600.0);
        assert_eq!(film.len(), 123);
        assert_eq!(&film[..3], [0.0, 4.0, 8.0]);
        assert_eq!(film.last(), Some(&(0.6 * 7200.0)));
        // A short clip is seen from beginning to end, and a damaged length ends it.
        let clip = moments(24.0);
        assert!(clip.len() >= 12 && clip.iter().all(|at| *at < 24.0));
        assert!(moments(0.0).is_empty());
    }

    #[test]
    fn parts_outside_the_video_are_left_out() {
        assert_eq!(
            moments_at(&[0.0, 0.25, 1.0, -1.0, f64::NAN], 200.0),
            [0.0, 50.0]
        );
    }

    #[test]
    fn a_plain_picture_has_no_contrast() {
        let gray = RgbImage::from_pixel(50, 50, image::Rgb([128, 128, 128]));
        let (brightness, contrast) = brightness_and_contrast(&gray);
        assert!((brightness - 0.5).abs() < 0.01 && contrast < 0.001);
    }

    #[tokio::test]
    async fn a_missing_file_is_not_a_damaged_one() {
        assert!(read_frames("no such file.mp4".into(), None).await.is_err());
    }

    /// Windows has no decoder for Cinepak. This needs ffmpeg; see docs/SETUP.md.
    #[tokio::test]
    async fn ffmpeg_reads_what_windows_cannot() {
        assert!(ffmpeg::has_ffmpeg().await, "ffmpeg is not installed");
        let path = sample("cinepak.avi");
        let frames = read_frames(path.clone(), Some(vec![0.1, 0.7]))
            .await
            .unwrap();
        let seconds: Vec<_> = frames.iter().map(|frame| frame.seconds.round()).collect();
        assert_eq!(seconds, [1.0, 8.0]);
        let stills = pictures_at(path, seconds).await.unwrap();
        let colors = stills.iter().map(still::tests::middle).collect::<Vec<_>>();
        let [[red, _, _], [_, _, blue]] = colors[..] else {
            panic!("{colors:?}")
        };
        assert!(red > 150 && blue > 150, "{colors:?}");
    }

    fn sample(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/videos")
            .join(name)
    }

    /// The name is on the screen from 4 to 8 seconds, and there is a plain color before and after.
    #[cfg(windows)]
    #[tokio::test]
    async fn the_moment_with_the_title_is_found() {
        let frames = read_frames(sample("title.mp4"), None).await.unwrap();
        assert!(frames.len() >= 4, "{frames:?}");
        let with_text: Vec<_> = frames.iter().filter(|f| f.contrast > 0.05).collect();
        assert!(!with_text.is_empty(), "{frames:?}");
        let is_in_time = with_text.iter().all(|f| (3.9..8.1).contains(&f.seconds));
        assert!(is_in_time, "{frames:?}");
        let read: String = with_text[0].lines.iter().map(|line| &*line.text).collect();
        assert!(read.to_uppercase().contains("HARBOR"), "{frames:?}");
        let stills = pictures_at(sample("title.mp4"), vec![with_text[0].seconds])
            .await
            .unwrap();
        assert_eq!(stills.len(), 1);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn other_moments_are_looked_at_when_asked() {
        let path = sample("title.mp4");
        let frames = read_frames(path.clone(), Some(vec![0.05, 0.5]))
            .await
            .unwrap();
        assert_eq!(frames.len(), 2, "{frames:?}");
        assert!(frames[0].seconds < 4.0 && frames[1].seconds >= 3.9);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_damaged_video_has_no_frames() {
        assert!(read_frames(sample("damaged.mp4"), None)
            .await
            .unwrap()
            .is_empty());
    }
}
