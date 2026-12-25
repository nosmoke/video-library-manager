//! Shows a video in Windows Explorer, where a person can delete or move it.

use std::path::PathBuf;

use crate::player::PlayError;

/// Opens the folder that a file or a folder is in, with it selected.
#[tauri::command]
pub async fn show_in_folder(folder: PathBuf, file: PathBuf) -> Result<(), PlayError> {
    // An unreachable share can take many seconds to answer.
    tauri::async_runtime::spawn_blocking(move || {
        if !file.exists() {
            return Err(if folder.is_dir() {
                PlayError::new("file-missing", file.display())
            } else {
                PlayError::new("folder-unreachable", folder.display())
            });
        }
        tauri_plugin_opener::reveal_item_in_dir(&file)
            .map_err(|error| PlayError::new("start-failed", error))
    })
    .await
    .unwrap_or_else(|error| Err(PlayError::new("start-failed", error)))
}
