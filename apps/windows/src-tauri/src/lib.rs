mod google;
mod picker;
mod player;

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
        .manage(google::Attempts::default())
        .manage(player::Plays::default())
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
            picker::pick_folder,
            picker::pick_program,
            player::play_video,
            player::playback_report,
            player::playback_saved,
            player::find_player,
        ])
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
