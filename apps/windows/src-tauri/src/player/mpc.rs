//! Asks MPC-HC and MPC-BE for their real position. Both report to a window
//! named with `/slave`, described in MPC-HC's MpcApi.h. Unlike MPC's web
//! interface, this opens nothing to the network and needs no setting.

use super::Report;

/// Follows what MPC says about one file. MPC may go on to other files in the
/// same window, and those do not count.
#[derive(Default)]
struct Position {
    connected: bool,
    /// How MPC names the first file it opened, which is ours.
    ours: Option<String>,
    is_ours: bool,
    duration: Option<f64>,
    /// The last position, and when it was given.
    last: Option<(f64, f64)>,
    played: f64,
    furthest: Option<f64>,
}

/// Fastest playing speed still taken for watching.
const FASTEST: f64 = 4.0;

impl Position {
    /// `title|author|description|file|seconds`
    fn now_playing(&mut self, text: &str) {
        let fields = split(text);
        let [_, _, _, file, duration] = fields.as_slice() else {
            return;
        };
        let ours = self.ours.get_or_insert_with(|| file.clone());
        let is_ours = ours == file;
        // MPC repeats this message all the time, and only another file starts anew.
        if is_ours != self.is_ours {
            self.last = None;
        }
        self.is_ours = is_ours;
        if self.is_ours {
            self.duration = duration
                .parse()
                .ok()
                .filter(|seconds| *seconds > 0.0)
                .or(self.duration);
        }
    }

    /// `now` only needs to be a clock in seconds. A step that is longer than
    /// the time that passed was a jump, and is not counted as watched.
    fn position(&mut self, text: &str, now: f64) {
        let Ok(at) = text.trim().replace(',', ".").parse::<f64>() else {
            return;
        };
        if !self.is_ours {
            return;
        }
        let furthest = self.furthest.get_or_insert(0.0);
        if let Some((before, then)) = self.last {
            let step = at - before;
            if step > 0.0 && step <= (now - then) * FASTEST + 0.5 {
                self.played += step;
                *furthest = furthest.max(at);
            }
        }
        self.last = Some((at, now));
    }

    fn report(&self, open_seconds: f64) -> Report {
        // MPC answered but never opened the file, so nothing of it was watched.
        let never_opened = self.connected && self.ours.is_none();
        let furthest = self.furthest.or(never_opened.then_some(0.0));
        Report {
            open_seconds,
            handed_over: !self.connected && open_seconds < super::HANDED_OVER_SECONDS,
            played_seconds: furthest.map(|_| self.played),
            furthest_seconds: furthest,
            duration_seconds: self.duration,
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
    pub fn open() -> Option<Self> {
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
        pub fn open() -> Option<Self> {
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
                position: Position::default(),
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
            while matches!(child.try_wait(), Ok(None)) {
                pump();
                open.tick();
                if asked.elapsed().as_secs_f64() >= 1.0 {
                    asked = Instant::now();
                    self.ask_position();
                }
            }
            let position = FOLLOWING.take().map(|following| following.position);
            position.unwrap_or_default().report(open.seconds)
        }

        fn ask_position(&self) {
            let player =
                FOLLOWING.with_borrow(|f| f.as_ref().map_or(ptr::null_mut(), |f| f.player));
            if player.is_null() {
                return;
            }
            let empty = [0u16];
            let data = COPYDATASTRUCT {
                dwData: GET_CURRENT_POSITION,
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
        eprintln!("DEBUG mpc {command:#x} {text:?}");
        FOLLOWING.with_borrow_mut(|following| {
            let Some(following) = following else { return };
            match command {
                CONNECT => {
                    following.position.connected = true;
                    following.player = wparam as HWND;
                }
                NOW_PLAYING => following.position.now_playing(&text),
                CURRENT_POSITION => {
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
