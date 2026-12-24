//! The normal Windows dialogs for choosing a folder or a program, and for saving a file.

use std::path::Path;
use tauri::ipc::{InvokeBody, Request};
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

/// Saves what the interface sends, under a name that the person can change.
/// False when they cancel.
#[tauri::command]
pub async fn save_file(window: tauri::WebviewWindow, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(contents) = request.body() else {
        return Err("the contents of the file did not arrive".into());
    };
    let name = request
        .headers()
        .get("name")
        .and_then(|name| name.to_str().ok())
        .ok_or("the file has no name")?;
    let (send, answer) = oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(name)
        .add_filter("Backup", &["gz"])
        .save_file(move |path| {
            let _ = send.send(path);
        });
    let Some(path) = chosen(answer).await? else {
        return Ok(false);
    };
    write_whole(Path::new(&path), contents).map_err(|error| error.to_string())?;
    Ok(true)
}

/// Writes beside the old file first, so that a full disk does not cost an earlier backup.
fn write_whole(path: &Path, contents: &[u8]) -> std::io::Result<()> {
    let mut beside = path.as_os_str().to_owned();
    beside.push(".part");
    let written = std::fs::write(&beside, contents).and_then(|()| std::fs::rename(&beside, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&beside);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_an_earlier_file_only_when_all_is_written() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("backup.json.gz");
        write_whole(&path, b"first").unwrap();
        write_whole(&path, b"second").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"second");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
        assert!(write_whole(&folder.path().join("no such folder/a.gz"), b"x").is_err());
    }
}
