//! Keeps the album covers that were shown on this PC, because the Cover Art
//! Archive is slow and lets no browser keep its answers. The interface asks for
//! `http://cover.localhost/<release group>`. A kept cover is shown at once, and
//! afterwards the archive is asked whether it has another one by now.

use crate::web_pictures::{client, fetch, is_allowed};
use reqwest::{header::LOCATION, redirect, Client, StatusCode};
use std::{
    collections::HashSet,
    fs,
    future::Future,
    io,
    path::{Path, PathBuf},
    sync::{Arc, LazyLock, Mutex},
    time::Duration,
};
use tauri::{
    http::{header, Response},
    Manager,
};
use tokio::sync::Semaphore;
use url::Url;

const PICTURE_BYTES: usize = 5_000_000;
/// Covers rarely change, and the archive is run by volunteers.
const CHECK_AFTER: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const DOWNLOADS_AT_ONCE: usize = 12;
/// Few, so that covers that are waited for come first.
const CHECKS_AT_ONCE: usize = 2;

/// Where covers come from. Tests have their own.
trait Archive: Send + Sync + 'static {
    /// Where the picture is now, which changes with the picture. None when there is no cover.
    fn address_of(&self, id: &str) -> impl Future<Output = Result<Option<String>, String>> + Send;
    fn picture(&self, address: &str) -> impl Future<Output = Option<Vec<u8>>> + Send;
}

struct CoverArtArchive {
    asks: Client,
    downloads: Client,
}

impl CoverArtArchive {
    fn new() -> reqwest::Result<Self> {
        Ok(Self {
            asks: client().redirect(redirect::Policy::none()).build()?,
            downloads: client().build()?,
        })
    }
}

impl Archive for CoverArtArchive {
    async fn address_of(&self, id: &str) -> Result<Option<String>, String> {
        let address = format!("https://coverartarchive.org/release-group/{id}/front-500");
        let answer = self.asks.get(address).send().await;
        let answer = answer.map_err(|error| error.to_string())?;
        if answer.status() == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        let to = answer
            .headers()
            .get(LOCATION)
            .and_then(|to| to.to_str().ok());
        match to {
            Some(to) if answer.status().is_redirection() => Ok(Some(to.to_owned())),
            _ => Err(format!("the archive answered {}", answer.status())),
        }
    }

    async fn picture(&self, address: &str) -> Option<Vec<u8>> {
        let address = Url::parse(address).ok().filter(is_allowed)?;
        let (_, bytes, _) = fetch(&self.downloads, address, PICTURE_BYTES).await?;
        Some(bytes)
    }
}

struct Covers<A> {
    folder: PathBuf,
    archive: A,
    downloads: Semaphore,
    checks: Semaphore,
    /// By the start of the id, so that two requests for one cover download it once.
    turns: Vec<tokio::sync::Mutex<()>>,
    checking: Mutex<HashSet<String>>,
}

impl<A: Archive> Covers<A> {
    fn new(folder: PathBuf, archive: A) -> Self {
        Self {
            folder,
            archive,
            downloads: Semaphore::new(DOWNLOADS_AT_ONCE),
            checks: Semaphore::new(CHECKS_AT_ONCE),
            turns: (0..256).map(|_| tokio::sync::Mutex::default()).collect(),
            checking: Mutex::default(),
        }
    }

    fn picture_file(&self, id: &str) -> PathBuf {
        self.folder.join(format!("{id}.jpg"))
    }

    /// Holds the address that the picture is from. It was last checked when this file changed.
    fn address_file(&self, id: &str) -> PathBuf {
        self.folder.join(format!("{id}.txt"))
    }

    fn kept(&self, id: &str) -> Option<Vec<u8>> {
        fs::read(self.picture_file(id))
            .ok()
            .filter(|bytes| is_picture(bytes))
    }

    fn is_due(&self, id: &str) -> bool {
        let checked = fs::metadata(self.address_file(id)).and_then(|file| file.modified());
        // A time in the future comes from a clock that was wrong.
        !checked.is_ok_and(|at| at.elapsed().is_ok_and(|age| age < CHECK_AFTER))
    }

    /// The cover from this PC, else from the archive.
    async fn get(self: &Arc<Self>, id: &str) -> Option<Vec<u8>> {
        if let Some(bytes) = self.kept(id) {
            if self.is_due(id) {
                self.check_later(id);
            }
            return Some(bytes);
        }
        let turn = usize::from_str_radix(&id[..2], 16).ok()?;
        let _turn = self.turns[turn].lock().await;
        if let Some(bytes) = self.kept(id) {
            return Some(bytes);
        }
        let _one = self.downloads.acquire().await.ok()?;
        let address = self.archive.address_of(id).await.ok()??;
        self.download(id, &address).await
    }

    async fn download(&self, id: &str, address: &str) -> Option<Vec<u8>> {
        let bytes = self.archive.picture(address).await?;
        if !is_picture(&bytes) {
            return None;
        }
        // The picture first: with an old address it is checked again, and never thought to be newer.
        let saved = write(&self.picture_file(id), &bytes)
            .and_then(|()| write(&self.address_file(id), address.as_bytes()));
        if let Err(error) = saved {
            // It can still be shown.
            eprintln!("a cover could not be saved: {error}");
        }
        Some(bytes)
    }

    fn check_later(self: &Arc<Self>, id: &str) {
        if !self.checking.lock().unwrap().insert(id.to_owned()) {
            return;
        }
        let (covers, id) = (self.clone(), id.to_owned());
        tokio::spawn(async move {
            if let Ok(_one) = covers.checks.acquire().await {
                covers.check(&id).await;
            }
            covers.checking.lock().unwrap().remove(&id);
        });
    }

    /// Replaces the cover if the archive has another one. The next page that shows it has the new one.
    async fn check(&self, id: &str) {
        // Out of reach: it is tried again when the cover is shown again.
        let Ok(now) = self.archive.address_of(id).await else {
            return;
        };
        let before = fs::read_to_string(self.address_file(id)).unwrap_or_default();
        match now {
            Some(address) if address != before => {
                self.download(id, &address).await;
            }
            // Also when the archive has none any more: the one that is here is better than nothing.
            _ => {
                let _ = write(&self.address_file(id), before.as_bytes());
            }
        }
    }
}

fn is_picture(bytes: &[u8]) -> bool {
    image::guess_format(bytes).is_ok()
}

/// Never leaves half a file, also when the app is closed meanwhile.
fn write(file: &Path, contents: &[u8]) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)?;
    }
    let part = file.with_extension(format!("{:x}.part", rand::random::<u64>()));
    let done = fs::write(&part, contents).and_then(|()| fs::rename(&part, file));
    if done.is_err() {
        let _ = fs::remove_file(&part);
    }
    done
}

/// The number of an album in MusicBrainz. It becomes a file name, so nothing else is let through.
fn id_in(path: &str) -> Option<&str> {
    let id = path.strip_prefix('/')?;
    let fits = id.bytes().enumerate().all(|(at, byte)| match at {
        8 | 13 | 18 | 23 => byte == b'-',
        _ => matches!(byte, b'0'..=b'9' | b'a'..=b'f'),
    });
    (id.len() == 36 && fits).then_some(id)
}

static COVERS: LazyLock<Mutex<Option<Arc<Covers<CoverArtArchive>>>>> =
    LazyLock::new(Mutex::default);

fn covers(app: &tauri::AppHandle) -> Option<Arc<Covers<CoverArtArchive>>> {
    let mut covers = COVERS.lock().unwrap();
    if covers.is_none() {
        let folder = app.path().app_local_data_dir().ok()?.join("covers");
        *covers = Some(Arc::new(Covers::new(folder, CoverArtArchive::new().ok()?)));
    }
    covers.clone()
}

/// Answers a request of the interface for a cover.
pub async fn answer(app: tauri::AppHandle, path: String) -> Response<Vec<u8>> {
    let found = match (id_in(&path), covers(&app)) {
        (Some(id), Some(covers)) => covers.get(id).await,
        _ => None,
    };
    let kind = found
        .as_deref()
        .and_then(|bytes| image::guess_format(bytes).ok())
        .map_or("text/plain", |format| format.to_mime_type());
    Response::builder()
        .status(if found.is_some() { 200 } else { 404 })
        .header(header::CONTENT_TYPE, kind)
        // The web view would keep a second copy, and show it after the cover has changed.
        .header(header::CACHE_CONTROL, "no-store")
        // Lets the page read the colors.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(found.unwrap_or_default())
        .expect("the headers are valid")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::SystemTime,
    };

    const ID: &str = "0a1b2c3d-0000-4000-8000-000000000001";

    /// Has one cover, which is at the address and has it as its contents.
    #[derive(Default)]
    struct Fake {
        now: Mutex<Option<String>>,
        is_away: Mutex<bool>,
        asked: AtomicUsize,
        downloaded: AtomicUsize,
    }

    impl Archive for Fake {
        async fn address_of(&self, _: &str) -> Result<Option<String>, String> {
            self.asked.fetch_add(1, Ordering::SeqCst);
            if *self.is_away.lock().unwrap() {
                return Err("away".into());
            }
            Ok(self.now.lock().unwrap().clone())
        }
        async fn picture(&self, address: &str) -> Option<Vec<u8>> {
            self.downloaded.fetch_add(1, Ordering::SeqCst);
            tokio::task::yield_now().await;
            Some(jpeg(address))
        }
    }

    fn jpeg(name: &str) -> Vec<u8> {
        [&[0xff, 0xd8, 0xff], name.as_bytes()].concat()
    }

    fn start(folder: &Path) -> Arc<Covers<Fake>> {
        let covers = Covers::new(folder.join("covers"), Fake::default());
        covers.shows("first");
        Arc::new(covers)
    }

    impl Covers<Fake> {
        fn shows(&self, address: &str) {
            *self.archive.now.lock().unwrap() = Some(address.into());
        }
        fn counts(&self) -> (usize, usize) {
            let count = |of: &AtomicUsize| of.load(Ordering::SeqCst);
            (count(&self.archive.asked), count(&self.archive.downloaded))
        }
        fn pass_a_month(&self) {
            let file = fs::File::options()
                .write(true)
                .open(self.address_file(ID))
                .unwrap();
            let before = SystemTime::now() - Duration::from_secs(30 * 24 * 60 * 60);
            file.set_modified(before).unwrap();
        }
        async fn finish_checks(&self) {
            while !self.checking.lock().unwrap().is_empty() {
                tokio::task::yield_now().await;
            }
        }
    }

    #[tokio::test]
    async fn a_cover_is_downloaded_once() {
        let folder = tempfile::tempdir().unwrap();
        let covers = start(folder.path());
        let (one, other) = tokio::join!(covers.get(ID), covers.get(ID));
        assert_eq!((one, other), (Some(jpeg("first")), Some(jpeg("first"))));
        assert_eq!(covers.counts(), (1, 1));
        // After a restart, also without the internet.
        let covers = start(folder.path());
        *covers.archive.is_away.lock().unwrap() = true;
        assert_eq!(covers.get(ID).await, Some(jpeg("first")));
        covers.finish_checks().await;
        assert_eq!(covers.counts(), (0, 0));
    }

    #[tokio::test]
    async fn a_kept_cover_is_shown_first_and_then_replaced_by_a_newer_one() {
        let folder = tempfile::tempdir().unwrap();
        let covers = start(folder.path());
        covers.get(ID).await;
        covers.shows("second");
        covers.pass_a_month();
        assert_eq!(covers.get(ID).await, Some(jpeg("first")));
        covers.finish_checks().await;
        assert_eq!(covers.get(ID).await, Some(jpeg("second")));
        covers.finish_checks().await;
        assert_eq!(covers.counts(), (2, 2));
    }

    #[tokio::test]
    async fn a_cover_that_is_the_same_is_not_downloaded_again() {
        let folder = tempfile::tempdir().unwrap();
        let covers = start(folder.path());
        covers.get(ID).await;
        for gone in [false, true] {
            covers.pass_a_month();
            if gone {
                *covers.archive.now.lock().unwrap() = None;
            }
            for _ in 0..3 {
                assert_eq!(covers.get(ID).await, Some(jpeg("first")));
                covers.finish_checks().await;
            }
        }
        assert_eq!(covers.counts(), (3, 1));
    }

    #[tokio::test]
    async fn a_check_without_the_internet_is_made_again() {
        let folder = tempfile::tempdir().unwrap();
        let covers = start(folder.path());
        covers.get(ID).await;
        covers.shows("second");
        covers.pass_a_month();
        *covers.archive.is_away.lock().unwrap() = true;
        assert_eq!(covers.get(ID).await, Some(jpeg("first")));
        covers.finish_checks().await;
        *covers.archive.is_away.lock().unwrap() = false;
        covers.get(ID).await;
        covers.finish_checks().await;
        assert_eq!(covers.get(ID).await, Some(jpeg("second")));
    }

    #[tokio::test]
    async fn a_damaged_file_and_a_missing_cover() {
        let folder = tempfile::tempdir().unwrap();
        let covers = start(folder.path());
        write(&covers.picture_file(ID), b"").unwrap();
        assert_eq!(covers.get(ID).await, Some(jpeg("first")));
        fs::remove_file(covers.picture_file(ID)).unwrap();
        *covers.archive.now.lock().unwrap() = None;
        assert_eq!(covers.get(ID).await, None);
    }

    #[test]
    fn only_the_number_of_an_album_becomes_a_file_name() {
        assert_eq!(id_in(&format!("/{ID}")), Some(ID));
        for refused in [
            "",
            "/",
            "/..\\..\\a",
            "/0a1b2c3d-0000-4000-8000-00000000000",
            "/0A1B2C3D-0000-4000-8000-000000000001",
            "/0a1b2c3d-0000-4000-8000-000000000001/a",
            "/0a1b2c3d/0000-4000-8000-000000000001",
        ] {
            assert_eq!(id_in(refused), None, "{refused}");
        }
    }
}
