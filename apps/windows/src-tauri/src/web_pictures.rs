//! Fetches the main picture of web pages, to find a poster. The addresses come
//! from a search of the web, so nothing about them is trusted: only public
//! servers are asked, and only a picture that can be decoded is kept.

use crate::{
    ocr::{self, Line},
    still::{still, Still, POSTER},
};
use image::{ImageReader, Limits, RgbImage};
use reqwest::{
    dns::{Addrs, Name, Resolve, Resolving},
    header::CONTENT_TYPE,
    redirect, Client, ClientBuilder,
};
use serde::Serialize;
use std::{
    io::Cursor,
    net::{IpAddr, Ipv6Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use url::{Host, Url};

const MOST_PAGES: usize = 6;
const PAGE_BYTES: usize = 3_000_000;
const PICTURE_BYTES: usize = 15_000_000;
const LARGEST_SIDE: u32 = 10_000;
/// Smaller ones are icons.
const SMALLEST_SIDE: u32 = 180;

#[derive(Serialize)]
pub struct WebPicture {
    /// The page it is from, as asked for.
    page: String,
    #[serde(flatten)]
    still: Still,
    /// The words in it.
    lines: Vec<Line>,
}

/// The pictures of those pages that have one, in the same order.
#[tauri::command]
pub async fn web_pictures(pages: Vec<String>) -> Result<Vec<WebPicture>, String> {
    let client = client().build().map_err(|error| error.to_string())?;
    let tasks: Vec<_> = pages
        .into_iter()
        .take(MOST_PAGES)
        .map(|page| {
            let client = client.clone();
            tokio::spawn(async move {
                let bytes = picture_of(&client, &page).await?;
                let found = tokio::task::spawn_blocking(move || {
                    let picture = decode(&bytes)?;
                    let still = still(&picture, POSTER).ok()?;
                    Some((still, read(picture)))
                });
                let (still, lines) = found.await.ok()??;
                Some(WebPicture { page, still, lines })
            })
        })
        .collect();
    let mut found = Vec::new();
    for task in tasks {
        found.extend(task.await.ok().flatten());
    }
    Ok(found)
}

/// Asks only public servers, and gives up after a while.
pub(crate) fn client() -> ClientBuilder {
    Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("video-library-manager")
        .https_only(true)
        .dns_resolver(Arc::new(PublicOnly))
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5 && is_allowed(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
}

/// An address made of numbers would go around the check of the names.
pub(crate) fn is_allowed(address: &Url) -> bool {
    address.scheme() == "https"
        && address.port().is_none()
        && matches!(address.host(), Some(Host::Domain(_)))
}

/// Finds no server in the person's own network, whatever its name says.
struct PublicOnly;

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
                .await?
                .filter(|address| is_public(address.ip()))
                .collect();
            if found.is_empty() {
                return Err("not a public server".into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && (18..20).contains(&b)))
        }
        IpAddr::V6(v6) => {
            // The global part of the network, without the addresses that hold one of version 4.
            let [first, second, ..] = v6.segments();
            let embedded =
                v6.to_ipv4().is_some() || first == 0x2002 || (first, second) == (0x2001, 0);
            v6 != Ipv6Addr::LOCALHOST && first & 0xe000 == 0x2000 && !embedded
        }
    }
}

async fn picture_of(client: &Client, page: &str) -> Option<Vec<u8>> {
    let address = Url::parse(page).ok()?;
    let (kind, bytes, address) = fetch(client, address, PAGE_BYTES.max(PICTURE_BYTES)).await?;
    if kind.starts_with("image/") {
        return Some(bytes);
    }
    if !kind.contains("html") || bytes.len() > PAGE_BYTES {
        return None;
    }
    let picture = main_picture(&String::from_utf8_lossy(&bytes))?;
    let picture = address.join(&picture).ok()?;
    let (_, bytes, _) = fetch(client, picture, PICTURE_BYTES).await?;
    Some(bytes)
}

/// The kind of the content, the content, and the address that it is from.
pub(crate) async fn fetch(
    client: &Client,
    address: Url,
    most: usize,
) -> Option<(String, Vec<u8>, Url)> {
    if !is_allowed(&address) {
        return None;
    }
    let mut response = client.get(address).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let kind = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|kind| kind.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();
    let address = response.url().clone();
    let mut bytes = Vec::new();
    while let Some(part) = response.chunk().await.ok()? {
        if bytes.len() + part.len() > most {
            return None;
        }
        bytes.extend_from_slice(&part);
    }
    Some((kind, bytes, address))
}

/// The picture that a page wants to be shown with, by its `meta` elements.
fn main_picture(html: &str) -> Option<String> {
    const NAMES: [&str; 5] = [
        "og:image:secure_url",
        "og:image",
        "og:image:url",
        "twitter:image",
        "twitter:image:src",
    ];
    let mut best: Option<(usize, String)> = None;
    // Only ASCII changes, so that places in both texts are the same.
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(start) = lower[from..].find("<meta").map(|at| from + at + 5) {
        let end = tag_end(html, start);
        from = end;
        let attributes = attributes(&html[start..end]);
        let get = |wanted: &str| {
            let mut all = attributes.iter();
            all.find(|(name, _)| name == wanted).map(|(_, value)| value)
        };
        let Some(content) = get("content").filter(|content| !content.trim().is_empty()) else {
            continue;
        };
        let name = get("property").or_else(|| get("name"));
        let rank =
            name.and_then(|name| NAMES.iter().position(|one| name.eq_ignore_ascii_case(one)));
        if let Some(rank) = rank {
            if best.as_ref().is_none_or(|(other, _)| rank < *other) {
                best = Some((rank, content.trim().to_owned()));
            }
        }
    }
    best.map(|(_, content)| content)
}

/// Where the element ends. A ">" in quotes belongs to a value.
fn tag_end(html: &str, start: usize) -> usize {
    let mut quote = None;
    for (at, byte) in html.bytes().enumerate().skip(start) {
        match (quote, byte) {
            (None, b'>') => return at,
            (None, b'"' | b'\'') => quote = Some(byte),
            (Some(open), _) if open == byte => quote = None,
            _ => {}
        }
    }
    html.len()
}

fn attributes(tag: &str) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut rest = tag;
    while let Some((name, after)) = rest.split_once('=') {
        let name = name.split_whitespace().last().unwrap_or_default();
        let after = after.trim_start();
        let (value, next) = match after.chars().next() {
            Some(quote @ ('"' | '\'')) => after[1..].split_once(quote).unwrap_or((&after[1..], "")),
            _ => after.split_once(char::is_whitespace).unwrap_or((after, "")),
        };
        found.push((name.to_ascii_lowercase(), unescape(value)));
        rest = next;
    }
    found
}

/// Only what is used in addresses.
fn unescape(value: &str) -> String {
    value
        .replace("&#x2F;", "/")
        .replace("&#47;", "/")
        .replace("&#38;", "&")
        .replace("&#038;", "&")
        .replace("&amp;", "&")
}

fn decode(bytes: &[u8]) -> Option<RgbImage> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(LARGEST_SIDE);
    limits.max_image_height = Some(LARGEST_SIDE);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let is_large = picture.width() >= SMALLEST_SIDE && picture.height() >= SMALLEST_SIDE;
    is_large.then(|| picture.to_rgb8())
}

fn read(picture: RgbImage) -> Vec<Line> {
    // Text recognition refuses very large pictures, and needs no more than this.
    let (width, height) = picture.dimensions();
    let scale = (1600.0 / f64::from(width.max(height))).min(1.0);
    let size = |side: u32| ((f64::from(side) * scale) as u32).max(1);
    let small = image::imageops::thumbnail(&picture, size(width), size(height));
    // A thread of its own, so that starting COM there disturbs nothing.
    let task = std::thread::spawn(move || {
        #[cfg(windows)]
        // SAFETY: it is ended on this thread, after everything made with it is gone.
        unsafe {
            use windows::Win32::System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED,
            };
            if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() {
                return Vec::new();
            }
            let lines = ocr::read(&small);
            CoUninitialize();
            lines
        }
        #[cfg(not(windows))]
        ocr::read(&small)
    });
    task.join().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_picture_of_a_page() {
        let picture = |html: &str| main_picture(html);
        assert_eq!(
            picture(r#"<META content='/a.jpg?w=1&amp;h=2' data-x="a > b" property="og:image"/>"#),
            Some("/a.jpg?w=1&h=2".into())
        );
        // The one for sharing wins over the others, wherever it is.
        let both = r#"<meta name="twitter:image" content="b.jpg"><p>é</p><meta property=og:image content=a.jpg >"#;
        assert_eq!(picture(both), Some("a.jpg".into()));
        for nothing in [
            "",
            "<meta",
            r#"<meta property="og:image" content="">"#,
            r#"<meta property="og:title" content="a.jpg">"#,
        ] {
            assert_eq!(picture(nothing), None, "{nothing}");
        }
    }

    #[test]
    fn stays_out_of_the_persons_own_network() {
        for private in [
            "127.0.0.1",
            "10.0.0.8",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "::1",
            "fd00::1",
            "fe80::1",
            "::ffff:192.168.1.1",
            "2002:c0a8:0101::1",
        ] {
            assert!(!is_public(private.parse().unwrap()), "{private}");
        }
        for public in ["93.184.215.14", "2606:4700::1111"] {
            assert!(is_public(public.parse().unwrap()), "{public}");
        }
        let allowed = |address: &str| is_allowed(&Url::parse(address).unwrap());
        assert!(allowed("https://example.com/a"));
        for refused in [
            "http://example.com/",
            "https://192.168.1.1/",
            "https://[::1]/",
            "https://example.com:8443/",
            "file:///C:/a",
        ] {
            assert!(!allowed(refused), "{refused}");
        }
    }

    #[tokio::test]
    async fn a_name_of_this_pc_leads_nowhere() {
        let found = web_pictures(vec!["https://localhost/".into(), "no address".into()]);
        assert!(found.await.unwrap().is_empty());
    }

    #[test]
    fn icons_and_broken_pictures_are_left_out() {
        let png = |width, height| {
            let mut bytes = Cursor::new(Vec::new());
            RgbImage::new(width, height)
                .write_to(&mut bytes, image::ImageFormat::Png)
                .unwrap();
            bytes.into_inner()
        };
        assert!(decode(&png(200, 300)).is_some());
        assert!(decode(&png(64, 64)).is_none());
        assert!(decode(b"<html>").is_none());
    }
}
