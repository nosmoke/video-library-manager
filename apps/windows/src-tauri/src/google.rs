//! Google sign-in for desktop apps: the browser returns to a one-time address
//! on this PC, and the code it brings is exchanged for an ID token (OAuth 2.0
//! with PKCE). See https://developers.google.com/identity/protocols/oauth2/native-app

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{future::Future, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{oneshot, Mutex},
    time::timeout,
};
use url::Url;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const TIME_TO_SIGN_IN: Duration = Duration::from_secs(5 * 60);
const TIME_TO_READ: Duration = Duration::from_secs(5);
/// The interface recognises this text and does not show it as an error.
const CANCELLED: &str = "sign-in cancelled";

pub struct Client {
    pub id: String,
    pub secret: String,
    pub token_url: String,
}

impl Client {
    pub fn built_in() -> Option<Self> {
        Some(Self {
            id: option_env!("GOOGLE_CLIENT_ID")?.into(),
            // Google does not treat the secret of a desktop client as confidential.
            secret: option_env!("GOOGLE_CLIENT_SECRET")?.into(),
            token_url: TOKEN_URL.into(),
        })
    }
}

/// Lets a new attempt replace one that was abandoned in the browser.
#[derive(Default)]
pub struct Attempts(Mutex<Option<oneshot::Sender<()>>>);

impl Attempts {
    pub async fn run<T>(
        &self,
        attempt: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        let (replace, replaced) = oneshot::channel();
        // Dropping the previous sender ends the previous attempt.
        *self.0.lock().await = Some(replace);
        tokio::select! {
            result = attempt => result,
            _ = replaced => Err(CANCELLED.into()),
        }
    }
}

fn random_text() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 32]>())
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}

fn auth_url(client: &Client, redirect: &str, state: &str, verifier: &str) -> String {
    Url::parse_with_params(
        AUTH_URL,
        [
            ("client_id", client.id.as_str()),
            ("redirect_uri", redirect),
            ("response_type", "code"),
            ("scope", "openid email profile"),
            ("code_challenge", &challenge(verifier)),
            ("code_challenge_method", "S256"),
            ("state", state),
            ("prompt", "select_account"),
        ],
    )
    .expect("a constant address is valid")
    .into()
}

pub async fn sign_in(
    client: &Client,
    open_browser: impl FnOnce(String) -> Result<(), String>,
) -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|error| format!("could not wait for the browser: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let redirect = format!("http://127.0.0.1:{port}");
    let (state, verifier) = (random_text(), random_text());

    open_browser(auth_url(client, &redirect, &state, &verifier))?;
    let code = timeout(TIME_TO_SIGN_IN, wait_for_code(&listener, &state))
        .await
        .map_err(|_| "nobody finished signing in within 5 minutes".to_string())??;
    exchange(client, &code, &redirect, &verifier).await
}

#[derive(Debug, PartialEq)]
enum Callback {
    Code(String),
    Refused(String),
    /// Some other request, such as the browser asking for an icon.
    Unrelated,
}

/// Reads the first line of an HTTP request, such as `GET /?code=…&state=… HTTP/1.1`.
fn parse_callback(request_line: &str, expected_state: &str) -> Callback {
    let mut words = request_line.split_whitespace();
    let (Some("GET"), Some(target)) = (words.next(), words.next()) else {
        return Callback::Unrelated;
    };
    let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Callback::Unrelated;
    };
    let find = |name| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, v)| v.into_owned())
    };
    // Anything without our own state was not started by this sign-in.
    if find("state").as_deref() != Some(expected_state) {
        return Callback::Unrelated;
    }
    match (find("code"), find("error")) {
        (Some(code), _) => Callback::Code(code),
        (None, Some(error)) => Callback::Refused(error),
        (None, None) => Callback::Unrelated,
    }
}

async fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    let mut received = Vec::new();
    let mut buffer = [0; 2048];
    while !received.contains(&b'\n') && received.len() < 16_384 {
        match timeout(TIME_TO_READ, stream.read(&mut buffer)).await {
            Ok(Ok(size)) if size > 0 => received.extend_from_slice(&buffer[..size]),
            _ => break,
        }
    }
    String::from_utf8(received)
        .ok()?
        .lines()
        .next()
        .map(str::to_owned)
}

async fn respond(stream: &mut TcpStream, status: &str, message: &str) {
    let page = format!(
        "<!doctype html><meta charset=utf-8><title>Video Library Manager</title>\
         <body style=\"font:18px system-ui;margin:20vh auto;max-width:26em;padding:0 1em\"><p>{message}"
    );
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{page}",
        page.len()
    );
    // The person may already have closed the tab.
    let _ = stream.write_all(response.as_bytes()).await;
    let _ = stream.shutdown().await;
}

async fn wait_for_code(listener: &TcpListener, state: &str) -> Result<String, String> {
    loop {
        let (mut stream, _) = listener.accept().await.map_err(|error| error.to_string())?;
        let Some(line) = read_request_line(&mut stream).await else {
            continue;
        };
        match parse_callback(&line, state) {
            Callback::Code(code) => {
                respond(
                    &mut stream,
                    "200 OK",
                    "You can close this tab and return to the app.",
                )
                .await;
                return Ok(code);
            }
            Callback::Refused(error) => {
                respond(
                    &mut stream,
                    "200 OK",
                    "Sign-in was cancelled. You can close this tab.",
                )
                .await;
                return Err(if error == "access_denied" {
                    CANCELLED.into()
                } else {
                    error
                });
            }
            Callback::Unrelated => respond(&mut stream, "404 Not Found", "Nothing here.").await,
        }
    }
}

#[derive(Deserialize)]
struct TokenResponse {
    id_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

async fn exchange(
    client: &Client,
    code: &str,
    redirect: &str,
    verifier: &str,
) -> Result<String, String> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;
    let response: TokenResponse = http
        .post(&client.token_url)
        .form(&[
            ("client_id", client.id.as_str()),
            ("client_secret", client.secret.as_str()),
            ("code", code),
            ("code_verifier", verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", redirect),
        ])
        .send()
        .await
        .map_err(|_| "network-request-failed".to_string())?
        .json()
        .await
        .map_err(|_| "Google sent an unexpected answer".to_string())?;
    response.id_token.ok_or_else(|| {
        response
            .error_description
            .or(response.error)
            .unwrap_or_else(|| "Google sent no ID token".into())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn client(token_url: String) -> Client {
        Client {
            id: "id".into(),
            secret: "secret".into(),
            token_url,
        }
    }

    #[test]
    fn challenge_matches_the_example_in_rfc_7636() {
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn callbacks_are_told_apart() {
        let parse = |line| parse_callback(line, "s1");
        assert_eq!(
            parse("GET /?state=s1&code=4%2Fab HTTP/1.1"),
            Callback::Code("4/ab".into())
        );
        assert_eq!(
            parse("GET /?error=access_denied&state=s1 HTTP/1.1"),
            Callback::Refused("access_denied".into())
        );
        for line in [
            "GET /?state=other&code=stolen HTTP/1.1",
            "GET /?code=no-state HTTP/1.1",
            "GET /favicon.ico HTTP/1.1",
            "POST /?state=s1&code=x HTTP/1.1",
            "",
        ] {
            assert_eq!(parse(line), Callback::Unrelated, "{line}");
        }
    }

    async fn request(address: &str, target: &str) -> String {
        let mut stream = TcpStream::connect(address).await.unwrap();
        stream
            .write_all(format!("GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes())
            .await
            .unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).await.unwrap();
        answer
    }

    /// Plays both the browser and Google.
    #[tokio::test]
    async fn a_whole_sign_in_returns_the_id_token() {
        let google = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let token_url = format!("http://{}/token", google.local_addr().unwrap());
        let (opened, address) = oneshot::channel::<String>();

        let browser = tokio::spawn(async move {
            let url = Url::parse(&address.await.unwrap()).unwrap();
            let get = |name: &str| {
                url.query_pairs()
                    .find(|(k, _)| k == name)
                    .unwrap()
                    .1
                    .into_owned()
            };
            let host = get("redirect_uri").replace("http://", "");
            assert!(request(&host, "/favicon.ico")
                .await
                .starts_with("HTTP/1.1 404"));
            let page = request(&host, &format!("/?code=the-code&state={}", get("state"))).await;
            assert!(page.contains("return to the app"));
            get("code_challenge")
        });
        let server = tokio::spawn(async move {
            let (mut stream, _) = google.accept().await.unwrap();
            let mut body = String::new();
            let mut buffer = [0; 4096];
            while !body.contains("redirect_uri=") {
                let size = stream.read(&mut buffer).await.unwrap();
                body.push_str(std::str::from_utf8(&buffer[..size]).unwrap());
            }
            let json = r#"{"id_token":"the-token"}"#;
            let answer = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{json}",
                json.len()
            );
            stream.write_all(answer.as_bytes()).await.unwrap();
            body
        });

        let token = sign_in(&client(token_url), |url| {
            opened.send(url).map_err(|_| "browser gone".into())
        })
        .await;
        assert_eq!(token.unwrap(), "the-token");

        let sent = server.await.unwrap();
        let form = sent.split("\r\n\r\n").nth(1).unwrap();
        let find = |name: &str| {
            url::form_urlencoded::parse(form.as_bytes())
                .find(|(k, _)| k == name)
                .unwrap()
                .1
        };
        assert_eq!(find("code"), "the-code");
        assert_eq!(challenge(&find("code_verifier")), browser.await.unwrap());
    }

    #[tokio::test]
    async fn a_new_attempt_replaces_an_abandoned_one() {
        let attempts = Attempts::default();
        let abandoned = attempts.run(std::future::pending::<Result<(), String>>());
        let next = async {
            tokio::task::yield_now().await;
            attempts.run(async { Ok(()) }).await
        };
        let (first, second) = tokio::join!(abandoned, next);
        assert_eq!(first, Err(CANCELLED.into()));
        assert_eq!(second, Ok(()));
    }
}
