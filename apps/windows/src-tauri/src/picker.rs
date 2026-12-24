//! The normal Windows dialogs for choosing a folder or a program.

use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;

pub async fn chosen(answer: oneshot::Receiver<Option<FilePath>>) -> Result<Option<String>, String> {
    let Some(path) = answer.await.map_err(|error| error.to_string())? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    path.into_os_string()
        .into_string()
        .map(Some)
        .map_err(|_| "this name contains characters that cannot be stored".into())
}

#[tauri::command]
pub async fn pick_folder(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let (send, answer) = oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .pick_folder(move |path| {
            let _ = send.send(path);
        });
    chosen(answer).await
}

#[tauri::command]
pub async fn pick_program(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let (send, answer) = oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Programs", &["exe"])
        .pick_file(move |path| {
            let _ = send.send(path);
        });
    chosen(answer).await
}
