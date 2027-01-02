mod autostart;
mod claude;
mod covers;
mod disc;
mod dvd_profiler;
mod explorer;
mod ffmpeg;
mod find;
mod frames;
mod full_screen_video;
mod google;
mod in_use;
mod matroska;
mod media;
mod ocr;
mod picker;
mod player;
mod scan;
mod still;
mod tracks;
mod updates;
mod web_pictures;

use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// Signs in with Google in the person's own browser and returns an ID token,
/// which the interface exchanges for a Firebase session.
#[tauri::command]
async fn google_sign_in(
    app: tauri::AppHandle,
    attempts: tauri::State<'_, google::Attempts>,
) -> Result<String, String> {
    let client = google::Client::built_in().ok_or("this build has no Google sign-in settings")?;
    attempts
        .run(google::sign_in(&client, |url| {
            app.opener()
                .open_url(url, None::<&str>)
                .map_err(|error| format!("could not open the browser: {error}"))
        }))
        .await
}

#[tauri::command]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Unknown PC".into())
}

/// Whether this PC shows the time as 21:05. The web view only knows the language
/// of Windows, and not the format that was chosen for the time.
#[tauri::command]
fn has_24_hour_clock() -> bool {
    #[cfg(windows)]
    {
        winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
            .open_subkey(r"Control Panel\International")
            .and_then(|key| key.get_value::<String, _>("sShortTime"))
            // Such as "HH:mm" or "h:mm tt".
            .map_or(true, |format| format.contains('H'))
    }
    #[cfg(not(windows))]
    true
}

/// Opens a web page in the person's own browser.
#[tauri::command]
fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only web pages can be opened".into());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

pub fn run() {
    tauri::Builder::default()
        // Must come first. Starting the app again shows the window that is open.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // For the interface, this is http://cover.localhost.
        .register_asynchronous_uri_scheme_protocol("cover", |context, request, responder| {
            let app = context.app_handle().clone();
            let path = request.uri().path().to_owned();
            tauri::async_runtime::spawn(async move {
                responder.respond(covers::answer(app, path).await);
            });
        })
        .manage(google::Attempts::default())
        .manage(player::Plays::default())
        .manage(full_screen_video::Current::default())
        .on_window_event(|window, event| {
            // While a video plays, closing the app only hides it, so that the
            // viewing is still saved. It closes by itself after that.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<player::Plays>().any() && window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            google_sign_in,
            computer_name,
            has_24_hour_clock,
            autostart::starts_with_windows,
            autostart::set_starts_with_windows,
            claude::ask_claude,
            claude::has_claude_api_key,
            claude::set_claude_api_key,
            still::still_image,
            frames::read_frames,
            frames::pictures_at,
            ffmpeg::has_ffmpeg,
            web_pictures::web_pictures,
            open_link,
            full_screen_video::open_full_screen,
            picker::pick_folder,
            picker::pick_program,
            picker::save_file,
            dvd_profiler::find_dvd_profiler,
            dvd_profiler::export_dvd_profiler,
            dvd_profiler::pick_dvd_export,
            in_use::is_unused,
            find::places_to_search,
            find::search_place,
            scan::video_sizes,
            explorer::show_in_folder,
            player::play_video,
            player::playback_report,
            player::playback_saved,
            player::find_player,
            scan::list_videos,
            scan::inspect_videos,
            scan::read_tracks,
            scan::read_marker,
            scan::write_marker,
            updates::check_for_update,
            updates::install_update
        ])
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
