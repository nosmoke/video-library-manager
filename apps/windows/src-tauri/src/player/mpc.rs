//! Asks MPC-HC and MPC-BE for their real position. Both report to a window
//! named with `/slave`, described in MPC-HC's MpcApi.h. Unlike MPC's web
//! interface, this opens nothing to the network and needs no setting.

use super::Report;
use std::collections::HashMap;

/// Follows what MPC says about one file or DVD. MPC may go on to other files in
/// the same window, and those do not count. Of a DVD it plays one title at a
/// time, such as a trailer or the movie, and gives the position in that one.
#[derive(Default)]
struct Position {
    connected: bool,
    is_dvd: bool,
    /// How MPC names the first file it opened, which is ours.
    ours: Option<String>,
    /// What has been played: our file, or titles of the DVD by their number.
    parts: HashMap<String, Part>,
    /// The one of `parts` that is playing. None in a DVD menu or another file.
    playing: Option<String>,
    /// The last position, and when it was given.
    last: Option<(f64, f64)>,
}

#[derive(Default)]
struct Part {
    duration: Option<f64>,
    played: f64,
    furthest: Option<f64>,
    /// Where it was last playing. MPC's stop button goes back to 0, which is not that.
    stopped: Option<f64>,
}

/// Fastest playing speed still taken for watching.
const FASTEST: f64 = 4.0;

impl Position {
    /// `title|author|description|file|seconds`, and for a DVD
    /// `DVD - Title|title number|chapters|chapter|seconds`, or a menu's name first.
    fn now_playing(&mut self, text: &str) {
        let fields = split(text);
        let [title, number, _, file, duration] = fields.as_slice() else {
            return;
        };
        let playing = if self.is_dvd {
            (title == "DVD - Title").then_some(number)
        } else {
            let ours = self.ours.get_or_insert_with(|| file.clone());
            (ours == file).then_some(file)
        };
        // MPC repeats this message all the time, and only another part starts anew.
        if playing != self.playing.as_ref() {
            self.last = None;
            self.playing = playing.cloned();
        }
        if let Some(name) = playing {
            let part = self.parts.entry(name.clone()).or_default();
            part.duration = duration
                .parse()
                .ok()
                .filter(|seconds| *seconds > 0.0)
                .or(part.duration);
        }
    }

    /// `now` only needs to be a clock in seconds. A step that is longer than
    /// the time that passed was a jump, and is not counted as watched.
    fn position(&mut self, text: &str, now: f64) {
        let Ok(at) = text.trim().replace(',', ".").parse::<f64>() else {
            return;
        };
        let playing = self.playing.as_ref();
        let Some(part) = playing.and_then(|name| self.parts.get_mut(name)) else {
            return;
        };
        let furthest = part.furthest.get_or_insert(0.0);
        if let Some((before, then)) = self.last {
            let step = at - before;
            if step > 0.0 && step <= (now - then) * FASTEST + 0.5 {
                part.played += step;
                *furthest = furthest.max(at);
                part.stopped = Some(at);
            }
        }
        self.last = Some((at, now));
    }

    fn report(&self, open_seconds: f64) -> Report {
        let length = |part: &&Part| part.duration.unwrap_or(0.0);
        // Of a DVD, the movie is the longest title.
        let main = self
            .parts
            .values()
            .max_by(|a, b| length(a).total_cmp(&length(b)));
        // MPC answered but never opened the file, or showed only the menus of a
        // DVD, so nothing of it was watched.
        let furthest = match main {
            Some(part) => part.furthest,
            None => self.connected.then_some(0.0),
        };
        Report {
            open_seconds,
            handed_over: !self.connected && open_seconds < super::HANDED_OVER_SECONDS,
            played_seconds: furthest.map(|_| main.map_or(0.0, |part| part.played)),
            furthest_seconds: furthest,
            // A place in a DVD would also need the number of its title.
            stopped_seconds: main.filter(|_| !self.is_dvd).and_then(|part| part.stopped),
            // The longest title that was played may still be only a trailer. Without
            // this, its position is compared with the length that the scan found.
            duration_seconds: main.filter(|_| !self.is_dvd).and_then(|part| part.duration),
        }
    }
}

/// Splits at `|`, which MPC writes as `\|` inside a value.
fn split(text: &str) -> Vec<String> {
    let mut fields = vec![String::new()];
    for part in text.split_inclusive('|') {
        let field = fields.last_mut().expect("starts with one");
        match (part.strip_suffix("\\|"), part.strip_suffix('|')) {
            (Some(start), _) => {
                field.push_str(start);
                field.push('|');
            }
            (None, Some(whole)) => {
                field.push_str(whole);
                fields.push(String::new());
            }
            (None, None) => field.push_str(part),
        }
    }
    fields
}

#[cfg(not(windows))]
pub struct Listener;

#[cfg(not(windows))]
impl Listener {
    pub fn open(_is_dvd: bool) -> Option<Self> {
        None
    }
    pub fn window(&self) -> i32 {
        0
    }
    pub fn follow(self, child: std::process::Child) -> Report {
        super::wait(child)
    }
}

#[cfg(windows)]
pub use windows::Listener;

#[cfg(windows)]
mod windows {
    use super::{super::OpenTime, Position, Report};
    use std::{cell::RefCell, process::Child, ptr, time::Instant};
    use windows_sys::{
        w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, WPARAM},
            System::{DataExchange::COPYDATASTRUCT, LibraryLoader::GetModuleHandleW},
            UI::WindowsAndMessaging::*,
        },
    };

    const CONNECT: usize = 0x5000_0000;
    const NOW_PLAYING: usize = 0x5000_0003;
    const CURRENT_POSITION: usize = 0x5000_0007;
    /// The position after a jump.
    const NOTIFY_SEEK: usize = 0x5000_0008;
    const GET_NOW_PLAYING: usize = 0xA000_3002;
    const GET_CURRENT_POSITION: usize = 0xA000_3004;

    struct Following {
        position: Position,
        player: HWND,
        since: Instant,
    }

    thread_local! {
        /// Belongs to the one listener of this thread. Its window receives
        /// messages only on the thread that made it.
        static FOLLOWING: RefCell<Option<Following>> = const { RefCell::new(None) };
    }

    /// An invisible window that MPC reports to. It must stay on its thread,
    /// which the raw pointer inside makes the compiler enforce.
    pub struct Listener(HWND);

    impl Listener {
        pub fn open(is_dvd: bool) -> Option<Self> {
            let class = w!("VideoLibraryManagerPlayerListener");
            // SAFETY: the class name and procedure live as long as the program.
            // Registering a class again fails, and the first one stays in use.
            let window = unsafe {
                let instance = GetModuleHandleW(ptr::null());
                RegisterClassW(&WNDCLASSW {
                    lpfnWndProc: Some(receive),
                    hInstance: instance,
                    lpszClassName: class,
                    ..std::mem::zeroed()
                });
                CreateWindowExW(
                    0,
                    class,
                    ptr::null(),
                    0,
                    0,
                    0,
                    0,
                    0,
                    HWND_MESSAGE,
                    ptr::null_mut(),
                    instance,
                    ptr::null(),
                )
            };
            if window.is_null() {
                return None;
            }
            FOLLOWING.set(Some(Following {
                position: Position {
                    is_dvd,
                    ..Position::default()
                },
                player: ptr::null_mut(),
                since: Instant::now(),
            }));
            Some(Self(window))
        }

        /// Window handles fit in 32 bits, also in 64-bit programs.
        pub fn window(&self) -> i32 {
            self.0 as usize as u32 as i32
        }

        /// Asks for the position every second until the player closes.
        pub fn follow(self, mut child: Child) -> Report {
            let mut open = OpenTime::start();
            let mut asked = Instant::now();
            let is_dvd = FOLLOWING.with_borrow(|f| f.as_ref().is_some_and(|f| f.position.is_dvd));
            while matches!(child.try_wait(), Ok(None)) {
                pump();
                open.tick();
                if asked.elapsed().as_secs_f64() >= 1.0 {
                    asked = Instant::now();
                    // MPC does not tell by itself when a DVD goes on to another title.
                    if is_dvd {
                        self.ask(GET_NOW_PLAYING);
                    }
                    self.ask(GET_CURRENT_POSITION);
                }
            }
            let position = FOLLOWING.take().map(|following| following.position);
            position.unwrap_or_default().report(open.seconds)
        }

        fn ask(&self, question: usize) {
            let player =
                FOLLOWING.with_borrow(|f| f.as_ref().map_or(ptr::null_mut(), |f| f.player));
            if player.is_null() {
                return;
            }
            let empty = [0u16];
            let data = COPYDATASTRUCT {
                dwData: question,
                cbData: 2,
                lpData: empty.as_ptr().cast_mut().cast(),
            };
            let mut result = 0;
            // SAFETY: `data` outlives the call. MPC answers by calling `receive`
            // during it, and nothing is borrowed then.
            unsafe {
                SendMessageTimeoutW(
                    player,
                    WM_COPYDATA,
                    self.0 as WPARAM,
                    &data as *const _ as LPARAM,
                    SMTO_ABORTIFHUNG,
                    1000,
                    &mut result,
                );
            }
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            FOLLOWING.set(None);
            // SAFETY: made by this thread, and used nowhere else.
            unsafe { DestroyWindow(self.0) };
        }
    }

    /// Handles what has arrived, waiting up to a quarter of a second for it.
    fn pump() {
        // SAFETY: plain calls with a message structure on the stack.
        unsafe {
            MsgWaitForMultipleObjects(0, ptr::null(), 0, 250, QS_ALLINPUT);
            let mut message: MSG = std::mem::zeroed();
            while PeekMessageW(&mut message, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&message);
            }
        }
    }

    unsafe extern "system" fn receive(
        window: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if message != WM_COPYDATA || lparam == 0 {
            return DefWindowProcW(window, message, wparam, lparam);
        }
        // SAFETY: Windows copies the data into this process and keeps it valid
        // for the length of this call, with the size it gives.
        let (command, units) = unsafe {
            let data = &*(lparam as *const COPYDATASTRUCT);
            let bytes: &[u8] = if data.lpData.is_null() {
                &[]
            } else {
                std::slice::from_raw_parts(data.lpData.cast(), data.cbData as usize)
            };
            let units: Vec<u16> = bytes
                .as_chunks()
                .0
                .iter()
                .map(|pair| u16::from_ne_bytes(*pair))
                .take_while(|unit| *unit != 0)
                .collect();
            (data.dwData, units)
        };
        let text = String::from_utf16_lossy(&units);
        FOLLOWING.with_borrow_mut(|following| {
            let Some(following) = following else { return };
            match command {
                CONNECT => {
                    following.position.connected = true;
                    following.player = wparam as HWND;
                }
                NOW_PLAYING => following.position.now_playing(&text),
                CURRENT_POSITION | NOTIFY_SEEK => {
                    let now = following.since.elapsed().as_secs_f64();
                    following.position.position(&text, now);
                }
                _ => {}
            }
        });
        1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "||| D:\\Movies\\a.mkv|100";

    /// Plays from one second to another, telling the position every second.
    fn play(position: &mut Position, from: u32, to: u32) {
        for second in from..=to {
            position.position(&format!("{second}.000"), f64::from(second));
        }
    }

    #[test]
    fn follows_the_position() {
        let mut position = Position::default();
        position.now_playing(FILE);
        play(&mut position, 0, 90);
        let report = position.report(95.0);
        assert_eq!(report.furthest_seconds, Some(90.0));
        assert_eq!(report.played_seconds, Some(90.0));
        assert_eq!(report.duration_seconds, Some(100.0));
    }

    #[test]
    fn a_repeated_file_does_not_interrupt_watching() {
        let mut position = Position::default();
        for second in 0..=20 {
            position.now_playing(FILE);
            position.position(&format!("{second}.000"), f64::from(second));
        }
        assert_eq!(position.report(20.0).furthest_seconds, Some(20.0));
    }

    #[test]
    fn a_jump_or_a_pause_is_not_watching() {
        let mut position = Position::default();
        position.now_playing(FILE);
        play(&mut position, 0, 10);
        for now in 11..500 {
            position.position("10.000", f64::from(now));
        }
        position.position("95.000", 500.0);
        let report = position.report(500.0);
        assert_eq!(report.furthest_seconds, Some(10.0));
        assert_eq!(report.played_seconds, Some(10.0));

        // Playing on from there does count, and so does double speed.
        position.position("97.000", 501.0);
        assert_eq!(position.report(501.0).furthest_seconds, Some(97.0));
    }

    #[test]
    fn stopping_is_where_it_last_played() {
        let mut position = Position::default();
        position.now_playing(FILE);
        position.position("0", 0.0);
        assert_eq!(position.report(0.0).stopped_seconds, None);
        play(&mut position, 1, 60);
        // Back to an earlier scene, and then the stop button.
        position.position("20.000", 61.0);
        position.position("21.000", 62.0);
        position.position("0", 63.0);
        position.position("0", 64.0);
        let report = position.report(64.0);
        assert_eq!(report.stopped_seconds, Some(21.0));
        assert_eq!(report.furthest_seconds, Some(60.0));
        // The next file in the window changes nothing.
        position.now_playing("Next|||D:\\Movies\\b.mkv|5000");
        play(&mut position, 65, 80);
        assert_eq!(position.report(80.0).stopped_seconds, Some(21.0));
    }

    #[test]
    fn other_files_in_the_same_window_do_not_count() {
        let mut position = Position::default();
        position.now_playing(FILE);
        play(&mut position, 0, 5);
        position.now_playing("Next|||D:\\Movies\\b.mkv|5000");
        play(&mut position, 6, 80);
        let report = position.report(80.0);
        assert_eq!(report.furthest_seconds, Some(5.0));
        assert_eq!(report.duration_seconds, Some(100.0));
        // MPC repeats the message, sometimes with another title.
        position.now_playing("A better title||| D:\\Movies\\a.mkv|100");
        play(&mut position, 81, 90);
        assert_eq!(position.report(90.0).furthest_seconds, Some(90.0));
    }

    #[test]
    fn of_a_dvd_the_longest_title_counts() {
        let mut position = Position {
            connected: true,
            is_dvd: true,
            ..Position::default()
        };
        position.now_playing("DVD - RootMenu||||");
        position.position("0", 0.0);
        assert_eq!(position.report(5.0).furthest_seconds, Some(0.0));

        position.now_playing("DVD - Title|1|1|1|30");
        play(&mut position, 0, 30);
        let report = position.report(35.0);
        assert_eq!(report.furthest_seconds, Some(30.0));
        // This was a trailer, and nothing here can tell.
        assert_eq!(report.duration_seconds, None);

        // Another chapter is still the same title.
        position.now_playing("DVD - Title|2|9|1|5400");
        play(&mut position, 0, 20);
        position.now_playing("DVD - Title|2|9|2|5400");
        play(&mut position, 21, 25);
        position.now_playing("DVD - Title|1|1|1|30");
        play(&mut position, 0, 30);
        let report = position.report(90.0);
        assert_eq!(report.furthest_seconds, Some(25.0));
        assert_eq!(report.played_seconds, Some(25.0));
    }

    #[test]
    fn without_a_position_only_the_time_is_known() {
        let mut position = Position::default();
        assert!(position.report(1.0).handed_over);
        assert!(!position.report(60.0).handed_over);
        position.connected = true;
        position.now_playing(FILE);
        let report = position.report(1.0);
        assert!(!report.handed_over);
        assert_eq!(report.furthest_seconds, None);
    }

    #[test]
    fn a_file_that_mpc_could_not_open_was_not_watched() {
        let position = Position {
            connected: true,
            ..Position::default()
        };
        assert_eq!(position.report(9999.0).furthest_seconds, Some(0.0));
    }

    #[test]
    fn splits_values_that_contain_the_separator() {
        assert_eq!(split("a\\|b||c"), ["a|b", "", "c"]);
        assert_eq!(split(""), [""]);
    }
}
