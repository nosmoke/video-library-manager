// Without this, a console window opens next to the app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    video_library_manager_lib::run();
}
