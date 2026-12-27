//! Asks the Claude Code that the person installed, unmodified and with their
//! own sign-in. This app never sees that sign-in. Someone without a Claude
//! plan can save an API key instead, which stays in Windows Credential Manager.

use std::{env, ffi::OsString, path::PathBuf, process::Stdio, time::Duration};
use tauri::Manager;
use tokio::{io::AsyncWriteExt, process::Command, time::timeout};

const TIME_TO_ANSWER: Duration = Duration::from_secs(10 * 60);
/// The interface recognises this text and explains how to install it.
const NOT_INSTALLED: &str = "claude-not-installed";

fn key_entry() -> Result<keyring::Entry, String> {
    // The former name of the app: a key that was saved under it is found only by it.
    keyring::Entry::new("Video Library Manager", "Claude API key")
        .map_err(|error| error.to_string())
}

fn api_key() -> Result<Option<String>, String> {
    match key_entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
pub fn has_claude_api_key() -> Result<bool, String> {
    Ok(api_key()?.is_some())
}

/// Saves a key, or removes it when there is none.
#[tauri::command]
pub fn set_claude_api_key(key: Option<String>) -> Result<(), String> {
    let entry = key_entry()?;
    match key {
        Some(key) => entry.set_password(&key).map_err(|error| error.to_string()),
        None => match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(error.to_string()),
        },
    }
}

/// Places where Claude Code's installers put it. An app that was started before
/// the installation does not have the new PATH yet, so PATH alone is not enough.
fn candidates(variable: impl Fn(&str) -> Option<OsString>) -> Vec<PathBuf> {
    let name = format!("claude{}", env::consts::EXE_SUFFIX);
    let mut found: Vec<PathBuf> = variable("PATH")
        .iter()
        .flat_map(env::split_paths)
        // A relative entry would look in whatever folder the app runs in.
        .filter(|folder| folder.is_absolute())
        .map(|folder| folder.join(&name))
        .collect();
    let mut add = |base: &str, below: &str| {
        if let Some(base) = variable(base) {
            found.push(PathBuf::from(base).join(below).join(&name));
        }
    };
    add("USERPROFILE", ".local/bin");
    add("LOCALAPPDATA", "Microsoft/WinGet/Links");
    // npm puts only a script in PATH, and the program itself here.
    add("APPDATA", "npm/node_modules/@anthropic-ai/claude-code/bin");
    found
}

fn find_claude() -> Option<PathBuf> {
    candidates(|name| env::var_os(name))
        .into_iter()
        .find(|path| path.is_file())
}

/// No settings, no plugins and no saved conversation, and no tools except a
/// search of the web where the question needs it: file names come from anywhere,
/// and the only thing an answer can do is be read by this app.
/// Keep this the same as in scripts/accuracy.ts.
fn arguments<'a>(
    model: &'a str,
    instructions: &'a str,
    schema: &'a str,
    search: bool,
) -> Vec<&'a str> {
    let tools = if search { "WebSearch" } else { "" };
    let mut arguments = vec![
        "-p",
        "--output-format",
        "json",
        "--model",
        model,
        "--effort",
        "low",
        "--tools",
        tools,
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--no-session-persistence",
        "--system-prompt",
        instructions,
        "--json-schema",
        schema,
        "--disable-slash-commands",
    ];
    if search {
        // Nobody is there to allow it.
        arguments.extend(["--allowedTools", tools]);
    }
    arguments
}

/// Returns what Claude Code prints: one JSON object, also when it failed.
#[tauri::command]
pub async fn ask_claude(
    app: tauri::AppHandle,
    model: String,
    instructions: String,
    schema: String,
    question: String,
    search: bool,
) -> Result<String, String> {
    let program = find_claude().ok_or(NOT_INSTALLED)?;
    // An empty folder of its own, so that no project's files or settings apply.
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?
        .join("claude");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;

    let mut command = Command::new(program);
    command
        .current_dir(folder)
        .args(arguments(&model, &instructions, &schema, search))
        // Otherwise a key meant for other programs would be used, and billed,
        // in place of the person's plan.
        .env_remove("ANTHROPIC_API_KEY")
        .env_remove("ANTHROPIC_AUTH_TOKEN");
    if let Some(key) = api_key()? {
        command.arg("--bare").env("ANTHROPIC_API_KEY", key);
    }
    run(command, &question).await
}

async fn run(mut command: Command, input: &str) -> Result<String, String> {
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut process = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("Claude Code could not be started: {error}"))?;
    let mut stdin = process.stdin.take().expect("stdin is piped");
    let finished = async {
        // It may stop reading early, and then its output says why.
        let write = async {
            let _ = stdin.write_all(input.as_bytes()).await;
            drop(stdin);
        };
        tokio::join!(write, process.wait_with_output()).1
    };
    let output = timeout(TIME_TO_ANSWER, finished)
        .await
        .map_err(|_| "Claude Code did not answer within 10 minutes".to_string())?
        .map_err(|error| error.to_string())?;
    let answer = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if answer.is_empty() {
        let reason = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Claude Code gave no answer. {}", reason.trim()));
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn looks_where_the_installers_put_it() {
        let home = env::temp_dir();
        let path = env::join_paths([home.join("bin"), PathBuf::from("relative")]).unwrap();
        let found = candidates(|name| match name {
            "PATH" => Some(path.clone()),
            "USERPROFILE" => Some(home.clone().into()),
            _ => None,
        });
        let name = format!("claude{}", env::consts::EXE_SUFFIX);
        assert_eq!(
            found,
            [
                home.join("bin").join(&name),
                home.join(".local/bin").join(&name)
            ]
        );
    }

    #[test]
    fn only_a_search_gets_a_tool_and_only_that_one() {
        let tools = |search| {
            let all = arguments("haiku", "", "{}", search);
            let after = |name: &str| {
                let at = all.iter().position(|one| *one == name)?;
                Some(all[at + 1])
            };
            (after("--tools"), after("--allowedTools"))
        };
        assert_eq!(tools(false), (Some(""), None));
        assert_eq!(tools(true), (Some("WebSearch"), Some("WebSearch")));
    }

    #[tokio::test]
    async fn sends_the_question_and_returns_the_output() {
        // Sorting one line gives the same line back, on Windows and elsewhere.
        let answer = run(Command::new("sort"), "{\"n\":0}\n").await;
        assert_eq!(answer.unwrap(), "{\"n\":0}");
    }

    #[tokio::test]
    async fn no_output_is_an_error() {
        assert!(run(Command::new("sort"), "").await.is_err());
        assert!(run(Command::new("no-such-program"), "").await.is_err());
    }
}
