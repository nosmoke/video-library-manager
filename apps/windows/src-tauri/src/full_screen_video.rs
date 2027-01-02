//! Opens a video on YouTube in the person's browser, and presses F there, which is YouTube's own key
//! for full screen. No address asks for full screen, and a page may only do it after a real key or
//! click. ROADMAP.md says which other ways there are, and why they do not fit.

use std::time::Duration;

/// How often to look at the window in front.
const LOOK_EVERY: Duration = Duration::from_millis(200);
/// A window must show the video this many times in a row, so that the page is there and not only
/// its name, and the browser is not just passing another tab.
const STEADY_LOOKS: u32 = 6;
/// How many looks to wait for full screen before pressing again. Pressing too early does nothing,
/// and pressing again too soon would end a full screen that is only slow to begin.
const WAIT_LOOKS: u32 = 15;
const MOST_PRESSES: u32 = 4;
/// Later than this, the person is doing something else.
const GIVE_UP_AFTER: Duration = Duration::from_secs(40);

const BROWSERS: [&str; 9] = [
    "arc", "brave", "chrome", "chromium", "firefox", "msedge", "opera", "vivaldi", "zen",
];

/// The window in front.
#[derive(Clone, Default, PartialEq)]
struct Front {
    /// Tells it from other windows.
    id: isize,
    title: String,
    /// The name of its program, without ".exe".
    program: String,
    covers_screen: bool,
    /// Whether Ctrl, Shift, Alt or the Windows key is down, which would make F mean something else.
    has_modifier: bool,
}

fn words(name: &str) -> impl Iterator<Item = String> + '_ {
    name.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
}

/// The first of the longest. One word is enough to tell the page from others, and the list of purchases writes some names
/// with a part that the page lacks. Empty when the name has no words.
fn longest_word(name: &str) -> String {
    words(name)
        .min_by_key(|word| std::cmp::Reverse(word.chars().count()))
        .unwrap_or_default()
}

/// Whether a browser shows this video on YouTube. Before the page is there, its title is the address.
fn shows(front: &Front, word: &str) -> bool {
    BROWSERS.contains(&front.program.to_lowercase().as_str())
        && front
            .title
            .rfind(" - YouTube")
            .is_some_and(|end| words(&front.title[..end]).any(|each| each == word))
}

#[derive(Debug, PartialEq)]
enum Step {
    Wait,
    Press,
    /// It is in full screen, or there is no use in going on.
    Stop,
}

#[derive(Default)]
struct Watch {
    word: String,
    last: Front,
    steady: u32,
    since_press: u32,
    presses: u32,
}

impl Watch {
    fn new(name: &str) -> Self {
        Self {
            word: longest_word(name),
            ..Self::default()
        }
    }

    /// What to do about the window that is in front now.
    fn look(&mut self, front: Front) -> Step {
        self.since_press += 1;
        if !shows(&front, &self.word) {
            self.steady = 0;
            return Step::Wait;
        }
        if front.covers_screen {
            return Step::Stop;
        }
        let is_same = front.id == self.last.id && front.title == self.last.title;
        self.steady = if is_same { self.steady + 1 } else { 1 };
        let has_modifier = front.has_modifier;
        self.last = front;
        if has_modifier
            || self.steady < STEADY_LOOKS
            || (self.presses > 0 && self.since_press < WAIT_LOOKS)
        {
            return Step::Wait;
        }
        if self.presses == MOST_PRESSES {
            return Step::Stop;
        }
        self.presses += 1;
        self.since_press = 0;
        Step::Press
    }
}

#[cfg(windows)]
mod system {
    use super::Front;
    use std::path::Path;
    use windows_sys::Win32::{
        Foundation::{CloseHandle, HWND, RECT},
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD,
                KEYBDINPUT, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VK_CONTROL, VK_F, VK_LWIN, VK_MENU,
                VK_RWIN, VK_SHIFT,
            },
            WindowsAndMessaging::{
                GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
                GetWindowThreadProcessId, GWL_STYLE, WS_THICKFRAME,
            },
        },
    };

    fn program_of(window: HWND) -> Option<String> {
        let mut process = 0;
        let mut path = [0u16; 1024];
        let mut length = path.len() as u32;
        let is_known = unsafe {
            GetWindowThreadProcessId(window, &mut process);
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, process);
            if handle.is_null() {
                return None;
            }
            let done = QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut length);
            CloseHandle(handle);
            done != 0
        };
        let path = String::from_utf16_lossy(&path[..length as usize]);
        let stem = Path::new(&path).file_stem()?.to_str()?.to_owned();
        is_known.then_some(stem)
    }

    /// A maximized window covers the screen too, but still has its frame.
    fn covers_screen(window: HWND) -> bool {
        let mut own = RECT::default();
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        unsafe {
            let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST);
            if GetWindowRect(window, &mut own) == 0 || GetMonitorInfoW(monitor, &mut info) == 0 {
                return false;
            }
            let screen = info.rcMonitor;
            own.left <= screen.left
                && own.top <= screen.top
                && own.right >= screen.right
                && own.bottom >= screen.bottom
                && GetWindowLongW(window, GWL_STYLE) as u32 & WS_THICKFRAME == 0
        }
    }

    pub fn front() -> Front {
        let window = unsafe { GetForegroundWindow() };
        if window.is_null() {
            return Front::default();
        }
        let mut title = [0u16; 512];
        let length = unsafe { GetWindowTextW(window, title.as_mut_ptr(), title.len() as i32) };
        let modifiers = [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN];
        Front {
            id: window as isize,
            title: String::from_utf16_lossy(&title[..length.max(0) as usize]),
            program: program_of(window).unwrap_or_default(),
            covers_screen: covers_screen(window),
            has_modifier: modifiers
                .iter()
                .any(|key| unsafe { GetAsyncKeyState((*key).into()) } < 0),
        }
    }

    /// The same key as on the keyboard, whatever language it is set to.
    pub fn press_f() {
        let key = |flags| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VK_F,
                    wScan: unsafe { MapVirtualKeyW(VK_F.into(), MAPVK_VK_TO_VSC) } as u16,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let keys = [key(0), key(KEYEVENTF_KEYUP)];
        unsafe { SendInput(2, keys.as_ptr(), size_of::<INPUT>() as i32) };
    }
}

#[cfg(not(windows))]
mod system {
    pub fn front() -> super::Front {
        super::Front::default()
    }
    pub fn press_f() {}
}

/// Returns whether a browser has the video in full screen.
async fn make_full_screen(name: &str) -> bool {
    let mut watch = Watch::new(name);
    let end = tokio::time::Instant::now() + GIVE_UP_AFTER;
    while tokio::time::Instant::now() < end {
        let front = system::front();
        let covers_screen = front.covers_screen;
        match watch.look(front) {
            Step::Wait => {}
            Step::Press => system::press_f(),
            Step::Stop => return covers_screen,
        }
        tokio::time::sleep(LOOK_EVERY).await;
    }
    false
}

/// Opening another video ends the watch for the last one.
#[derive(Default)]
pub struct Current(std::sync::Mutex<Option<tauri::async_runtime::JoinHandle<()>>>);

/// Opens the page, and returns before it is in full screen.
#[tauri::command]
pub fn open_full_screen(
    app: tauri::AppHandle,
    current: tauri::State<'_, Current>,
    url: String,
    name: String,
) -> Result<(), String> {
    if !url.starts_with("https://www.youtube.com/watch?") {
        return Err("only videos on YouTube can be opened in full screen".into());
    }
    super::open_link(app, url)?;
    let watch = tauri::async_runtime::spawn(async move {
        make_full_screen(&name).await;
    });
    let last = current
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .replace(watch);
    if let Some(last) = last {
        last.abort();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn front(program: &str, title: &str) -> Front {
        Front {
            id: 1,
            title: title.into(),
            program: program.into(),
            ..Front::default()
        }
    }
    const NEVER: [u32; 0] = [];
    const TITLE: &str = "(2) LANTERN, THE - YouTube - Google Chrome";

    fn steps(watch: &mut Watch, front: &Front, looks: u32) -> Vec<u32> {
        (1..=looks)
            .filter(|_| watch.look(front.clone()) == Step::Press)
            .collect()
    }

    #[test]
    fn only_a_browser_with_this_video_gets_the_key() {
        let is_shown = |program, title| shows(&front(program, title), &longest_word("The Lantern"));
        assert!(is_shown("chrome", TITLE));
        assert!(is_shown(
            "MSEDGE",
            "The Lantern - YouTube - Personal - Edge"
        ));
        assert!(!is_shown("notepad", TITLE));
        assert!(!is_shown("chrome", "Compass - YouTube - Google Chrome"));
        assert!(!is_shown("chrome", "The Lantern - Search - Google Chrome"));
        assert!(!is_shown("chrome", "Compass - YouTube - Lantern"));
        assert!(!is_shown("chrome", "Lanterns - YouTube - Google Chrome"));
        assert!(!shows(&front("chrome", TITLE), &longest_word("?!")));
        assert_eq!(longest_word("מגדל האור (1976)"), "מגדל");
    }

    #[test]
    fn waits_for_the_page_and_stops_in_full_screen() {
        let mut watch = Watch::new("The Lantern");
        let page = front("chrome", TITLE);
        assert_eq!(steps(&mut watch, &page, STEADY_LOOKS - 1), NEVER);
        // Another window came in between, so it starts over.
        watch.look(front("notepad", "Notes"));
        assert_eq!(steps(&mut watch, &page, STEADY_LOOKS), [STEADY_LOOKS]);
        assert_eq!(steps(&mut watch, &page, WAIT_LOOKS - 1), NEVER);
        let covering = Front {
            covers_screen: true,
            ..page
        };
        assert_eq!(watch.look(covering), Step::Stop);
    }

    #[test]
    fn presses_again_but_not_forever_and_not_with_ctrl() {
        let mut watch = Watch::new("Lantern");
        let page = front("chrome", TITLE);
        let held = Front {
            has_modifier: true,
            ..page.clone()
        };
        assert_eq!(steps(&mut watch, &held, 50), NEVER);
        assert_eq!(steps(&mut watch, &page, 200).len(), MOST_PRESSES as usize);
        assert_eq!(watch.look(page), Step::Stop);
    }

    /// A page with the name and the key of YouTube, in the browser that every Windows has.
    /// It opens a window and presses a key, so it runs alone; see ci.yml.
    #[cfg(windows)]
    #[test]
    #[ignore = "takes the screen; run with --ignored"]
    fn a_real_browser_goes_into_full_screen() {
        let folder = tempfile::tempdir().unwrap();
        let page = folder.path().join("page.html");
        std::fs::write(
            &page,
            "<title>Lantern - YouTube</title><script>onkeydown = (event) => {
                if (event.keyCode !== 70) return;
                if (document.fullscreenElement) document.exitFullscreen();
                else document.documentElement.requestFullscreen();
            }</script>",
        )
        .unwrap();
        let edge = ["ProgramFiles(x86)", "ProgramFiles"]
            .iter()
            .filter_map(std::env::var_os)
            .map(|root| std::path::Path::new(&root).join(r"Microsoft\Edge\Application\msedge.exe"))
            .find(|path| path.exists())
            .expect("Edge is a part of Windows");
        let mut browser = std::process::Command::new(edge)
            .arg(format!(
                "--user-data-dir={}",
                folder.path().join("profile").display()
            ))
            .args(["--no-first-run", "--no-default-browser-check"])
            .arg(&page)
            .spawn()
            .unwrap();
        let is_full = tauri::async_runtime::block_on(make_full_screen("The Lantern"));
        let last = system::front();
        let _ = browser.kill();
        let _ = browser.wait();
        assert!(
            is_full,
            "{} shows \"{}\" in front",
            last.program, last.title
        );
    }
}
