//! Whether somebody uses this PC right now, so that work with a window of its own can wait.

use std::time::Duration;

/// How long nobody has touched the mouse or keyboard.
#[cfg(windows)]
fn untouched_for() -> Option<Duration> {
    use windows_sys::Win32::{
        System::SystemInformation::GetTickCount,
        UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO},
    };
    let mut last = LASTINPUTINFO {
        cbSize: size_of::<LASTINPUTINFO>() as u32,
        dwTime: 0,
    };
    let is_known = unsafe { GetLastInputInfo(&mut last) } != 0;
    // The count starts again after 49 days.
    is_known
        .then(|| Duration::from_millis(unsafe { GetTickCount() }.wrapping_sub(last.dwTime).into()))
}

/// Whether a program keeps the screen on, as players and browsers do during a video.
#[cfg(windows)]
fn screen_is_kept_on() -> Option<bool> {
    use windows_sys::Win32::System::Power::{
        CallNtPowerInformation, SystemExecutionState, ES_DISPLAY_REQUIRED,
    };
    let mut state = 0u32;
    let failure = unsafe {
        CallNtPowerInformation(
            SystemExecutionState,
            std::ptr::null(),
            0,
            (&mut state as *mut u32).cast(),
            size_of::<u32>() as u32,
        )
    };
    (failure == 0).then_some(state & ES_DISPLAY_REQUIRED != 0)
}

#[cfg(not(windows))]
fn untouched_for() -> Option<Duration> {
    None
}

#[cfg(not(windows))]
fn screen_is_kept_on() -> Option<bool> {
    None
}

/// True when nobody touched this PC for so many seconds and no video plays in any program.
/// What cannot be found out counts as in use.
#[tauri::command]
pub fn is_unused(seconds: u64) -> bool {
    untouched_for().is_some_and(|time| time >= Duration::from_secs(seconds))
        && screen_is_kept_on() == Some(false)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED,
    };

    #[test]
    fn notices_a_program_that_keeps_the_screen_on() {
        assert!(untouched_for().is_some());
        unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED) };
        assert_eq!(screen_is_kept_on(), Some(true));
        assert!(!is_unused(0));
        unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        assert!(screen_is_kept_on().is_some());
    }
}
