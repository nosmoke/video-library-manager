mod claude;
mod google;
mod picker;
mod still;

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
            picker::pick_folder,
            picker::pick_program,
        ])
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
