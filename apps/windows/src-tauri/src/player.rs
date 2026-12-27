//! Starts a video in the person's own media player, and measures how much of
//! it was watched until the player closes.

mod disc;
mod image;
pub mod locate;
#[cfg_attr(not(windows), allow(dead_code))]
mod mpc;

use disc::Disc;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    ffi::OsString,
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;
use tokio::sync::oneshot;

/// How the player is told what to do, and how it can be asked for its position.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Mpc,
    Vlc,
    Other,
}

impl Kind {
    /// Goes by the program and not by the setting, so that an MPC chosen by
    /// hand is measured as well as one that was found.
    fn of(program: &Path) -> Self {
        let name = program
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_lowercase();
        if ["mpc-hc", "mpc-be", "mplayerc"]
            .iter()
            .any(|known| name.starts_with(known))
        {
            Kind::Mpc
        } else if name == "vlc" {
            Kind::Vlc
        } else {
            Kind::Other
        }
    }
}

const FILE_PLACEHOLDER: &str = "{file}";

/// The full argument list. The file goes where the person put `{file}`, or at
/// the end. Each argument stays separate, so nothing in a file name can turn
/// into another argument. `start` is in seconds, and 0 means the beginning, also
/// when the player itself remembers another place. Discs always begin at the start.
fn arguments(
    kind: Kind,
    own: &[String],
    file: &Path,
    listener: Option<i32>,
    start: Option<f64>,
) -> Vec<OsString> {
    let disc = Disc::of(file);
    let start = start.filter(|_| disc.is_none());
    let file = match &disc {
        None => file.into(),
        Some(disc) if kind == Kind::Vlc => disc.vlc_address().into(),
        // MPC plays a DVD with its menus only when it is given the folder.
        Some(disc) if kind == Kind::Mpc && disc.kind == disc::Kind::Dvd => {
            disc.folder.clone().into_os_string()
        }
        Some(disc) => disc.first_file().into_os_string(),
    };
    let mut placed = false;
    let mut all: Vec<OsString> = Vec::new();
    if kind == Kind::Vlc {
        // Otherwise the file may go to an open window, and this process ends at once.
        all.push("--no-one-instance".into());
        if let Some(seconds) = start {
            all.push(format!("--start-time={seconds:.0}").into());
        }
    }
    for argument in own {
        let mut parts = argument.split(FILE_PLACEHOLDER);
        let mut filled = OsString::from(parts.next().unwrap_or_default());
        for part in parts {
            placed = true;
            filled.push(&file);
            filled.push(part);
        }
        all.push(filled);
    }
    if !placed {
        all.push(file);
    }
    if kind == Kind::Mpc {
        // A window of its own, even when MPC is set to reuse an open one.
        all.extend(["/play".into(), "/new".into()]);
        if let Some(seconds) = start {
            // In whole milliseconds. MPC takes 0 for no place at all.
            let place = (seconds * 1000.0).max(1.0);
            all.extend(["/start".into(), format!("{place:.0}").into()]);
        }
        if disc.is_some_and(|disc| disc.kind == disc::Kind::Dvd) {
            all.push("/dvd".into());
        }
        if let Some(window) = listener {
            all.extend(["/slave".into(), window.to_string().into()]);
        }
    }
    all
}

/// See PlaybackReport in packages/core/src/viewing.ts.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    open_seconds: f64,
    handed_over: bool,
    played_seconds: Option<f64>,
    furthest_seconds: Option<f64>,
    stopped_seconds: Option<f64>,
    duration_seconds: Option<f64>,
}

/// A player that ends sooner than this most likely passed the file on.
const HANDED_OVER_SECONDS: f64 = 10.0;

/// Adds up the time a player is open, leaving out the time the PC was asleep.
struct OpenTime {
    last: Instant,
    seconds: f64,
}

impl OpenTime {
    fn start() -> Self {
        Self {
            last: Instant::now(),
            seconds: 0.0,
        }
    }

    fn tick(&mut self) {
        let now = Instant::now();
        self.add(now.duration_since(self.last));
        self.last = now;
    }

    fn add(&mut self, elapsed: Duration) {
        self.seconds += elapsed.as_secs_f64().min(10.0);
    }
}

/// Waits for a player that cannot be asked for its position.
fn wait(mut child: Child) -> Report {
    let mut open = OpenTime::start();
    while matches!(child.try_wait(), Ok(None)) {
        thread::sleep(Duration::from_millis(250));
        open.tick();
    }
    Report {
        open_seconds: open.seconds,
        handed_over: open.seconds < HANDED_OVER_SECONDS,
        ..Report::default()
    }
}

/// Whether Windows has to open an image as a drive first. Only VLC surely opens one by itself.
fn image_to_open(kind: Kind, file: &Path) -> bool {
    let name = file.file_name().unwrap_or_default();
    kind != Kind::Vlc && disc::is_image(&name.to_string_lossy())
}

/// Starts the player on a thread of its own and reports twice: when it has
/// started, and when it has closed.
fn open_player(
    program: PathBuf,
    own_arguments: Vec<String>,
    file: PathBuf,
    from: Option<f64>,
    ended: impl FnOnce(Report) + Send + 'static,
) -> Result<(), PlayError> {
    let (started, has_started) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let kind = Kind::of(&program);
        let image = match image_to_open(kind, &file).then(|| image::Image::open(&file)) {
            Some(Err(error)) => {
                let _ = started.send(Err(PlayError::new("image-failed", error)));
                return;
            }
            Some(Ok(image)) => Some(image),
            None => None,
        };
        let file = image.as_ref().map_or(file, |image| image.folder().into());
        let is_dvd = Disc::of(&file).is_some_and(|disc| disc.kind == disc::Kind::Dvd);
        let listener = (kind == Kind::Mpc)
            .then(|| mpc::Listener::open(is_dvd))
            .flatten();
        let window = listener.as_ref().map(mpc::Listener::window);
        let child = Command::new(&program)
            .args(arguments(kind, &own_arguments, &file, window, from))
            .spawn();
        match child {
            Err(error) => {
                let _ = started.send(Err(PlayError::new("start-failed", error)));
            }
            Ok(child) => {
                let _ = started.send(Ok(()));
                let report = match listener {
                    Some(listener) => listener.follow(child),
                    None => wait(child),
                };
                if let Some(image) = image {
                    // Another window may play it now.
                    image.close(report.handed_over);
                }
                ended(report);
            }
        }
    });
    has_started
        .recv()
        .unwrap_or_else(|error| Err(PlayError::new("start-failed", error)))
}

#[derive(Debug, Serialize)]
pub struct PlayError {
    /// `folder-unreachable`, `file-missing`, `player-missing`, `image-failed` or `start-failed`.
    code: &'static str,
    detail: String,
}

impl PlayError {
    pub fn new(code: &'static str, detail: impl ToString) -> Self {
        Self {
            code,
            detail: detail.to_string(),
        }
    }
}

/// The player in localSettingsSchema, packages/core/src/format.ts.
#[derive(Deserialize)]
pub struct PlayerSettings {
    preset: locate::Preset,
    path: String,
    arguments: Vec<String>,
}

impl PlayerSettings {
    fn program(&self) -> Result<PathBuf, PlayError> {
        let chosen = self.path.trim();
        if chosen.is_empty() {
            return locate::find(self.preset)
                .ok_or_else(|| PlayError::new("player-missing", "not installed"));
        }
        let path = PathBuf::from(chosen);
        // An absolute path only: a bare name would be searched for in other folders.
        if path.is_absolute() && path.is_file() {
            Ok(path)
        } else {
            Err(PlayError::new("player-missing", chosen))
        }
    }
}

/// The players that are open, or whose result is not saved yet.
#[derive(Default)]
pub struct Plays(Mutex<Open>);

#[derive(Default)]
struct Open {
    last_id: u32,
    unsaved: HashSet<u32>,
    reports: HashMap<u32, oneshot::Receiver<Report>>,
}

impl Plays {
    fn lock(&self) -> std::sync::MutexGuard<'_, Open> {
        self.0.lock().unwrap_or_else(|broken| broken.into_inner())
    }

    fn begin(&self) -> (u32, oneshot::Sender<Report>) {
        let (sender, receiver) = oneshot::channel();
        let mut open = self.lock();
        open.last_id += 1;
        let id = open.last_id;
        open.unsaved.insert(id);
        open.reports.insert(id, receiver);
        (id, sender)
    }

    fn forget(&self, id: u32) {
        let mut open = self.lock();
        open.unsaved.remove(&id);
        open.reports.remove(&id);
    }

    /// True while closing the app would lose what is being watched.
    pub fn any(&self) -> bool {
        !self.lock().unsaved.is_empty()
    }
}

/// How long the interface gets to save a result before the app may close.
const SAVING_TIME: Duration = Duration::from_secs(30);

/// Ends a play, and closes the app if its window was closed in the meantime.
fn finish(app: &tauri::AppHandle, id: u32) {
    let plays = app.state::<Plays>();
    plays.forget(id);
    let hidden = app
        .get_webview_window("main")
        .is_some_and(|window| matches!(window.is_visible(), Ok(false)));
    if hidden && !plays.any() {
        app.exit(0);
    }
}

/// Plays a file, or a disc named by its folder, from `start` in seconds. Returns a number for `playback_report`.
#[tauri::command]
pub async fn play_video(
    app: tauri::AppHandle,
    folder: PathBuf,
    file: PathBuf,
    player: PlayerSettings,
    start: Option<f64>,
) -> Result<u32, PlayError> {
    let (id, sender) = app.state::<Plays>().begin();
    let handle = app.clone();
    // An unreachable share can take many seconds to answer.
    let started = tauri::async_runtime::spawn_blocking(move || {
        let is_there =
            file.is_file() || Disc::of(&file).is_some_and(|disc| disc.first_file().is_file());
        if !is_there {
            return Err(if folder.is_dir() {
                PlayError::new("file-missing", file.display())
            } else {
                PlayError::new("folder-unreachable", folder.display())
            });
        }
        let program = player.program()?;
        open_player(program, player.arguments, file, start, move |report| {
            let _ = sender.send(report);
            thread::sleep(SAVING_TIME);
            finish(&handle, id);
        })
    })
    .await
    .unwrap_or_else(|error| Err(PlayError::new("start-failed", error)));
    if started.is_err() {
        finish(&app, id);
    }
    started.map(|()| id)
}

/// Answers when the player has closed.
#[tauri::command]
pub async fn playback_report(plays: tauri::State<'_, Plays>, id: u32) -> Result<Report, String> {
    let receiver = plays.lock().reports.remove(&id);
    receiver
        .ok_or("this playback is not known")?
        .await
        .map_err(|_| "the player could not be followed".into())
}

/// The interface has saved the report, so the app is free to close.
#[tauri::command]
pub fn playback_saved(app: tauri::AppHandle, id: u32) {
    finish(&app, id);
}

/// Where a player is installed on this PC, for the settings.
#[tauri::command]
pub async fn find_player(preset: locate::Preset) -> Option<PathBuf> {
    locate::find(preset)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(arguments: Vec<OsString>) -> Vec<String> {
        arguments
            .into_iter()
            .map(|a| a.into_string().unwrap())
            .collect()
    }

    #[test]
    fn recognizes_players_by_their_program() {
        for name in ["mpc-hc64.exe", "MPC-BE64.exe", "mpc-hc.exe", "mplayerc.exe"] {
            assert_eq!(Kind::of(Path::new(name)), Kind::Mpc, "{name}");
        }
        assert_eq!(Kind::of(Path::new("vlc.exe")), Kind::Vlc);
        assert_eq!(Kind::of(Path::new("PotPlayerMini64.exe")), Kind::Other);
    }

    #[test]
    fn passes_the_file_as_one_argument() {
        let file = Path::new("D:\\סרטים\\It's 100% \"&\" /close.mkv");
        let name = file.to_str().unwrap();
        assert_eq!(
            texts(arguments(Kind::Mpc, &[], file, Some(-5), None)),
            [name, "/play", "/new", "/slave", "-5"]
        );
        assert_eq!(texts(arguments(Kind::Other, &[], file, None, None)), [name]);
        assert_eq!(
            texts(arguments(Kind::Vlc, &["-f".into()], file, None, None)),
            ["--no-one-instance", "-f", name]
        );
        let own = ["--open={file}".into(), "--x".into()];
        assert_eq!(
            texts(arguments(Kind::Other, &own, file, None, None)),
            [format!("--open={name}"), "--x".into()]
        );
    }

    #[test]
    fn starts_where_the_person_stopped() {
        let file = Path::new("a.mkv");
        let from = |kind, seconds| texts(arguments(kind, &[], file, Some(7), Some(seconds)));
        assert_eq!(
            from(Kind::Mpc, 2590.5),
            ["a.mkv", "/play", "/new", "/start", "2590500", "/slave", "7"]
        );
        assert_eq!(from(Kind::Mpc, 0.0)[3..5], ["/start", "1"]);
        assert_eq!(
            from(Kind::Vlc, 2590.0),
            ["--no-one-instance", "--start-time=2590", "a.mkv"]
        );
        assert_eq!(from(Kind::Other, 2590.0), ["a.mkv"]);
    }

    #[test]
    fn opens_a_disc_as_each_player_wants_it() {
        let movie = Path::new("movies").join("Up 1");
        let name = |path: PathBuf| path.into_os_string().into_string().unwrap();
        let dvd = movie.join("VIDEO_TS");
        assert_eq!(
            texts(arguments(Kind::Mpc, &[], &dvd, Some(7), Some(60.0))),
            [&name(dvd.clone()), "/play", "/new", "/dvd", "/slave", "7"]
        );
        let loose = movie.join("VIDEO_TS.IFO");
        assert_eq!(
            texts(arguments(Kind::Mpc, &[], &loose, None, None)),
            [&name(movie.clone()), "/play", "/new", "/dvd"]
        );
        let blu_ray = movie.join("BDMV");
        let index = name(blu_ray.join("index.bdmv"));
        assert_eq!(
            texts(arguments(Kind::Mpc, &[], &blu_ray, None, None)),
            [&index, "/play", "/new"]
        );
        assert_eq!(
            texts(arguments(
                Kind::Other,
                &["--open={file}".into()],
                &blu_ray,
                None,
                None
            )),
            [format!("--open={index}")]
        );
        assert_eq!(
            texts(arguments(Kind::Other, &[], &dvd, None, Some(60.0))),
            [name(dvd.join("VIDEO_TS.IFO"))]
        );
        assert_eq!(
            texts(arguments(Kind::Vlc, &[], &dvd, None, Some(60.0))),
            ["--no-one-instance", "dvd:///movies/Up%201/VIDEO_TS"]
        );
    }

    #[test]
    fn only_vlc_opens_an_image_by_itself() {
        let image = Path::new("movies").join("Up 1.iso");
        assert_eq!(
            texts(arguments(Kind::Vlc, &[], &image, None, Some(60.0))),
            ["--no-one-instance", "dvd:///movies/Up%201.iso"]
        );
        assert!(!image_to_open(Kind::Vlc, &image));
        assert!(image_to_open(Kind::Mpc, &image));
        assert!(image_to_open(Kind::Other, &image));
        assert!(!image_to_open(Kind::Mpc, Path::new("Up.mkv")));
    }

    #[test]
    fn time_asleep_does_not_count_as_open() {
        let mut open = OpenTime::start();
        open.add(Duration::from_secs(1));
        open.add(Duration::from_secs(8 * 3600));
        assert_eq!(open.seconds, 11.0);
    }

    #[test]
    fn a_chosen_player_must_be_a_full_path_to_a_program() {
        for path in ["cmd.exe", "C:\\missing\\player.exe", "/missing/player"] {
            let settings = PlayerSettings {
                preset: locate::Preset::Custom,
                path: path.into(),
                arguments: vec![],
            };
            assert_eq!(settings.program().unwrap_err().code, "player-missing");
        }
    }

    #[test]
    fn an_app_with_an_open_player_waits_for_its_result() {
        let plays = Plays::default();
        let (first, _sender) = plays.begin();
        let (second, _sender) = plays.begin();
        assert_ne!(first, second);
        plays.forget(first);
        assert!(plays.any());
        plays.forget(second);
        assert!(!plays.any());
    }

    /// Starts this test program itself as the player.
    #[test]
    fn reports_when_a_player_starts_and_ends() {
        let (sender, receiver) = std::sync::mpsc::channel();
        let program = std::env::current_exe().unwrap();
        open_player(
            program,
            vec!["--list".into()],
            "ignored".into(),
            None,
            move |report| sender.send(report).unwrap(),
        )
        .unwrap();
        let report = receiver.recv_timeout(Duration::from_secs(20)).unwrap();
        assert!(report.handed_over);
        assert_eq!(report.furthest_seconds, None);

        let missing = open_player(
            "/missing/player.exe".into(),
            vec![],
            "x".into(),
            None,
            |_| {},
        );
        assert_eq!(missing.unwrap_err().code, "start-failed");
    }
}
