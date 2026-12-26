//! Pictures from videos that Windows cannot decode, such as Indeo and Cinepak
//! from the 1990s. It uses the ffmpeg that the person installed, if any. The
//! app does not bring one along.

use image::RgbImage;
use std::{
    env,
    ffi::{OsStr, OsString},
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::mpsc,
    time::Duration,
};

/// One picture takes a moment. A damaged file can keep it busy forever.
const TIME_TO_RUN: Duration = Duration::from_secs(20);

/// Installers put it in one of these. Not all of them add it to PATH.
fn candidates(variable: impl Fn(&str) -> Option<OsString>) -> Vec<PathBuf> {
    let name = format!("ffmpeg{}", env::consts::EXE_SUFFIX);
    let mut found: Vec<PathBuf> = variable("PATH")
        .iter()
        .flat_map(env::split_paths)
        // A relative entry would look in whatever folder the app runs in.
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(&name))
        .collect();
    for (base, below) in [
        ("ProgramFiles", "ffmpeg/bin"),
        ("LOCALAPPDATA", "Microsoft/WinGet/Links"),
    ] {
        if let Some(base) = variable(base) {
            found.push(PathBuf::from(base).join(below).join(&name));
        }
    }
    found
}

fn find() -> Option<PathBuf> {
    candidates(|name| env::var_os(name))
        .into_iter()
        .find(|path| path.is_file())
}

/// Whether there is an ffmpeg on this PC.
#[tauri::command]
pub async fn has_ffmpeg() -> bool {
    find().is_some()
}

/// Like `decode::each` in frames.rs, but the times are the wanted ones.
pub fn each(
    path: &Path,
    moments: impl FnOnce(f64) -> Vec<f64>,
    mut show: impl FnMut(f64, RgbImage) -> bool,
) {
    let Some(program) = find() else { return };
    let Some(duration) = duration(&program, path) else {
        return;
    };
    for moment in moments(duration) {
        // There is none at the very end, or in a gap.
        let Some(picture) = picture(&program, path, moment) else {
            continue;
        };
        if !show(moment, picture) {
            return;
        }
    }
}

fn duration(program: &Path, path: &Path) -> Option<f64> {
    // Without anything to make of it, ffmpeg only describes the file.
    let about = run(program, &input(path), Output::Errors)?;
    seconds(&String::from_utf8_lossy(&about))
}

/// From a line such as "  Duration: 00:15:01.60, start: 0.000000".
fn seconds(about: &str) -> Option<f64> {
    let (_, rest) = about.split_once("Duration: ")?;
    let mut total = 0.0;
    for part in rest.split(',').next()?.trim().split(':') {
        total = total * 60.0 + part.parse::<f64>().ok()?;
    }
    (total > 0.0).then_some(total)
}

fn picture(program: &Path, path: &Path, moment: f64) -> Option<RgbImage> {
    let mut arguments: Vec<OsString> = ["-v", "error", "-ss"].map(Into::into).into();
    arguments.push(format!("{moment:.3}").into());
    arguments.extend(input(path));
    // The pixels of a DVD are not square.
    arguments.extend(
        "-an -sn -dn -frames:v 1 -vf scale=trunc(iw*sar):ih,setsar=1 -c:v png -f image2pipe -"
            .split(' ')
            .map(Into::into),
    );
    let png = run(program, &arguments, Output::Data)?;
    Some(image::load_from_memory(&png).ok()?.to_rgb8())
}

/// Nothing but this file: a playlist could name addresses on the web.
fn input(path: &Path) -> Vec<OsString> {
    let before = ["-nostdin", "-protocol_whitelist", "file", "-i"];
    let mut all: Vec<OsString> = before.map(Into::into).into();
    // Otherwise a colon in a name could be read as the end of a protocol.
    let mut address = OsString::from("file:");
    address.push(path);
    all.push(address);
    all
}

#[derive(PartialEq)]
enum Output {
    Data,
    Errors,
}

/// What it wrote. None when it cannot be started or takes too long.
fn run(program: &Path, arguments: &[impl AsRef<OsStr>], wanted: Output) -> Option<Vec<u8>> {
    let pipe = |is_wanted| {
        if is_wanted {
            Stdio::piped()
        } else {
            Stdio::null()
        }
    };
    let mut command = Command::new(program);
    command
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(pipe(wanted == Output::Data))
        .stderr(pipe(wanted == Output::Errors));
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000); // CREATE_NO_WINDOW
    let mut process = command.spawn().ok()?;
    let mut output: Box<dyn Read + Send> = match wanted {
        Output::Data => Box::new(process.stdout.take()?),
        Output::Errors => Box::new(process.stderr.take()?),
    };
    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        let mut written = Vec::new();
        let _ = send.send(output.read_to_end(&mut written).map(|_| written));
    });
    let written = receive.recv_timeout(TIME_TO_RUN);
    let _ = process.kill();
    let _ = process.wait();
    written.ok()?.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_where_the_installers_put_it() {
        let home = env::temp_dir();
        let path = env::join_paths([home.join("bin"), PathBuf::from("relative")]).unwrap();
        let found = candidates(|name| match name {
            "PATH" => Some(path.clone()),
            "ProgramFiles" => Some(home.clone().into()),
            _ => None,
        });
        let name = format!("ffmpeg{}", env::consts::EXE_SUFFIX);
        assert_eq!(
            found,
            [
                home.join("bin").join(&name),
                home.join("ffmpeg/bin").join(&name)
            ]
        );
    }

    #[test]
    fn reads_the_length() {
        let about = "Input #0, avi, from 'a.avi':\n  Duration: 01:15:01.60, start: 0.0, bitrate";
        assert_eq!(seconds(about), Some(4501.6));
        assert_eq!(seconds("  Duration: N/A, start: 0.0"), None);
        assert_eq!(seconds("Invalid data found"), None);
    }
}
