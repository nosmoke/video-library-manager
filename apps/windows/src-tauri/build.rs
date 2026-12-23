use std::env;

/// Compiles in the Google desktop client from the GOOGLE_DESKTOP_CLIENT
/// variable, which holds the JSON file that Google Cloud offers to download.
/// Without it the app builds, but says that sign-in is not set up.
fn main() {
    println!("cargo:rerun-if-env-changed=GOOGLE_DESKTOP_CLIENT");
    if let Some(json) = env::var("GOOGLE_DESKTOP_CLIENT")
        .ok()
        .filter(|v| !v.trim().is_empty())
    {
        let value: serde_json::Value =
            serde_json::from_str(&json).expect("GOOGLE_DESKTOP_CLIENT is not JSON");
        let client = value
            .get("installed")
            .expect("GOOGLE_DESKTOP_CLIENT must be a client of the type \"Desktop app\"");
        for (key, name) in [
            ("client_id", "GOOGLE_CLIENT_ID"),
            ("client_secret", "GOOGLE_CLIENT_SECRET"),
        ] {
            let text = client[key]
                .as_str()
                .unwrap_or_else(|| panic!("GOOGLE_DESKTOP_CLIENT has no {key}"));
            assert!(
                text.chars().all(|c| c.is_ascii_graphic() && c != '*'),
                "the {key} in GOOGLE_DESKTOP_CLIENT is hidden or damaged"
            );
            println!("cargo:rustc-env={name}={text}");
        }
    }
    tauri_build::build();
}
