mod claude;
mod find;
mod google;
mod matroska;
mod media;
mod picker;
mod scan;
mod still;
mod tracks;
mod updates;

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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(google::Attempts::default())
        .invoke_handler(tauri::generate_handler![
            google_sign_in,
            computer_name,
            claude::ask_claude,
            claude::has_claude_api_key,
            claude::set_claude_api_key,
            still::still_image,
            open_link,
            picker::pick_folder,
            picker::pick_program,
            find::find_folders,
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
