//! Finds, checks and installs a newer release of this app. The latest release on
//! GitHub is always the Windows app; see docs/RELEASING.md.

use semver::Version;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

const LATEST: &str = "https://api.github.com/repos/nosmoke/video-library-manager/releases/latest";
const TAG_PREFIX: &str = "windows-v";
const INSTALLER_SUFFIX: &str = "-setup.exe";
const TIME_TO_CHECK: Duration = Duration::from_secs(20);
const TIME_TO_DOWNLOAD: Duration = Duration::from_secs(10 * 60);

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Clone, Debug, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    /// `sha256:` and the checksum that GitHub computed when the file was published.
    digest: Option<String>,
}

#[derive(Debug)]
struct Update {
    version: Version,
    installer: Asset,
}

/// The version of a newer release, or nothing if this one is the newest.
#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let update = find(LATEST, &app.package_info().version).await?;
    Ok(update.map(|update| update.version.to_string()))
}

/// Downloads the newest release, starts its installer and closes the app. The
/// installer opens the new version when it is done.
#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let update = find(LATEST, &app.package_info().version)
        .await?
        .ok_or("this is already the newest version")?;
    let folder = std::env::temp_dir().join("video-library-manager-update");
    let installer = download(&update.installer, &folder).await?;
    Command::new(installer)
        // Shows only its progress, replaces this version, and starts the app again.
        .args(["/P", "/R", "/UPDATE"])
        .spawn()
        .map_err(|error| format!("the installer could not start: {error}"))?;
    app.exit(0);
    Ok(())
}

async fn get(url: &str, limit: Duration) -> Result<reqwest::Response, String> {
    reqwest::Client::builder()
        // GitHub refuses requests without a name.
        .user_agent("video-library-manager")
        .timeout(limit)
        .build()
        .map_err(|error| error.to_string())?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| match error.status() {
            Some(status) => format!("GitHub answered {status}"),
            None => "GitHub could not be reached".into(),
        })
}

async fn find(url: &str, current: &Version) -> Result<Option<Update>, String> {
    let release: Release = get(url, TIME_TO_CHECK)
        .await?
        .json()
        .await
        .map_err(|_| "GitHub sent an unexpected answer")?;
    let version = release
        .tag_name
        .strip_prefix(TAG_PREFIX)
        .and_then(|version| Version::parse(version).ok())
        .ok_or("the newest release has an unexpected name")?;
    if version <= *current {
        return Ok(None);
    }
    let installer = release
        .assets
        .into_iter()
        .find(|asset| asset.name.ends_with(INSTALLER_SUFFIX))
        .ok_or("the newest release has no installer")?;
    Ok(Some(Update { version, installer }))
}

/// Saves the installer only if it is exactly the file that was published.
async fn download(installer: &Asset, folder: &Path) -> Result<PathBuf, String> {
    let expected = installer
        .digest
        .as_deref()
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .ok_or("the newest release has no checksum")?;
    let contents = get(&installer.browser_download_url, TIME_TO_DOWNLOAD)
        .await?
        .bytes()
        .await
        .map_err(|_| "the download was interrupted")?;
    let actual: String = Sha256::digest(&contents)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !actual.eq_ignore_ascii_case(expected) {
        return Err("the downloaded installer is damaged".into());
    }
    let name = Path::new(&installer.name)
        .file_name()
        .ok_or("the installer has no name")?;
    let path = folder.join(name);
    std::fs::create_dir_all(folder)
        .and_then(|()| std::fs::write(&path, &contents))
        .map_err(|error| format!("the installer could not be saved: {error}"))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    /// Plays GitHub for one request, and returns its address.
    async fn serve(status: &str, body: &str) -> String {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let answer = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let _ = stream.read(&mut [0; 4096]).await.unwrap();
            stream.write_all(answer.as_bytes()).await.unwrap();
        });
        url
    }

    fn release(tag: &str, asset: &str) -> String {
        format!(
            r#"{{"tag_name":"{tag}","assets":[{{"name":"{asset}","browser_download_url":"x","digest":null}}]}}"#
        )
    }

    async fn find_in(body: &str) -> Result<Option<String>, String> {
        let found = find(&serve("200 OK", body).await, &Version::new(0, 9, 0)).await?;
        Ok(found.map(|update| update.version.to_string()))
    }

    #[tokio::test]
    async fn only_a_newer_release_is_an_update() {
        for (version, update) in [
            ("0.8.9", None),
            ("0.9.0", None),
            ("0.10.0", Some("0.10.0")),
            ("1.0.0", Some("1.0.0")),
        ] {
            let body = release(&format!("windows-v{version}"), "App_x64-setup.exe");
            assert_eq!(find_in(&body).await.unwrap().as_deref(), update);
        }
    }

    #[tokio::test]
    async fn unexpected_releases_are_refused() {
        for body in [
            release("web-v9.0.0", "App_x64-setup.exe"),
            release("windows-v9.0.0", "source.zip"),
            "<html>".into(),
        ] {
            assert!(find_in(&body).await.is_err(), "{body}");
        }
        let busy = serve("403 Forbidden", "{}").await;
        let error = find(&busy, &Version::new(0, 9, 0)).await.unwrap_err();
        assert!(error.contains("403"), "{error}");
    }

    #[tokio::test]
    async fn only_the_published_file_is_saved() {
        let folder = std::env::temp_dir().join(format!("vlm-update-test-{}", std::process::id()));
        let published = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        let asset = |url, digest: Option<&str>| Asset {
            name: "App-setup.exe".into(),
            browser_download_url: url,
            digest: digest.map(Into::into),
        };

        for (contents, digest) in [("abd", Some(published)), ("abc", None)] {
            let url = serve("200 OK", contents).await;
            assert!(download(&asset(url, digest), &folder).await.is_err());
            assert!(!folder.exists());
        }

        let url = serve("200 OK", "abc").await;
        let path = download(&asset(url, Some(published)), &folder).await;
        assert_eq!(std::fs::read(path.unwrap()).unwrap(), b"abc");
        std::fs::remove_dir_all(folder).unwrap();
    }
}
