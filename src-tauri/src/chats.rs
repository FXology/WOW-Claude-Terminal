// Background Claude Code chats, through the CLI's scripting output (`claude agents --json --all`).
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};
use serde_json::Value;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The colors Claude Code's /color takes.
pub const COLORS: [&str; 8] = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub id: String,
    pub name: String,
    pub state: String,
    pub cwd: String,
    /// The conversation's id as `claude agents` reports it (the transcript may have moved on: see transcript::resolve).
    pub session_id: String,
    /// The chat's /color, if it has one.
    pub color: Option<String>,
    /// When a finished chat finished (its job file's updatedAt; still while it sits idle, even attached). Empty unless
    /// done, so a working chat's ticking clock doesn't redraw the list. Unread = finished after you last looked.
    pub done_at: String,
    /// How full its context window is (0-100), as Claude Code's status line last saved it for its conversation; None if
    /// no status line saves it.
    pub context: Option<f64>,
}

/// A background chat's job file. shortcut: ~/.claude/jobs/<id>/state.json is internal to Claude Code (not a stable
/// interface); without it a chat just has no color and its reported conversation is used. Switch if
/// `claude agents --json` reports the current conversation and the color.
pub fn job_state(config: &Path, chat_id: &str) -> Option<Value> {
    if !plain(chat_id) {
        return None;
    }
    let text = std::fs::read_to_string(config.join("jobs").join(chat_id).join("state.json")).ok()?;
    serde_json::from_str(&text).ok()
}

fn color_of(state: &Value) -> Option<String> {
    state["color"].as_str().filter(|c| COLORS.contains(c)).map(String::from)
}

fn done_at(state: &Value) -> String {
    if state["state"] != "done" {
        return String::new();
    }
    state["updatedAt"].as_str().unwrap_or_default().to_string()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw {
    id: Option<String>,
    kind: Option<String>,
    name: Option<String>,
    state: Option<String>,
    cwd: Option<String>,
    session_id: Option<String>,
    status: Option<String>,
}

/// What a chat is doing now. `state` is its job's last recorded one and goes stale: a chat reopened, or a turn ended by a
/// usage limit, can stay "working" while it sits idle at its prompt. A chat whose process is running also has a live
/// `status` (busy, waiting for you, idle), and that wins.
fn live_state(state: Option<String>, status: Option<&str>) -> String {
    let state = state.unwrap_or_default();
    match status {
        Some("busy") => "working".into(),
        Some("waiting") => "blocked".into(),
        Some("idle") if state == "working" || state == "running" => "done".into(),
        _ => state,
    }
}

/// The id goes on a command line (`claude attach <id>`), so only plain ones pass.
pub fn plain(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Runs the CLI hidden. Its error is its last line (a sign-in warning can come first).
fn claude(cwd: Option<&str>, args: &[&str]) -> Result<String, String> {
    let mut c = Command::new("claude");
    c.args(args).creation_flags(CREATE_NO_WINDOW);
    if let Some(dir) = cwd {
        c.current_dir(dir);
    }
    let out = c.output().map_err(|e| match e.kind() {
        // Someone new, without Claude Code (or with it off the PATH): say what to do, not an OS error.
        std::io::ErrorKind::NotFound => "Claude Code isn't installed here (no claude command on the PATH). Install it from code.claude.com, then press F5.".to_string(),
        _ => format!("claude didn't run: {e}"),
    })?;
    if out.status.success() {
        return Ok(String::from_utf8_lossy(&out.stdout).into_owned());
    }
    let err = String::from_utf8_lossy(&out.stderr);
    Err(err.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("claude failed").to_string())
}

/// An unnamed chat is named after its first prompt, which can be a whole pasted log.
fn short_name(name: &str) -> String {
    let line = name.lines().next().unwrap_or("").trim();
    match line.char_indices().nth(120) {
        Some((i, _)) => format!("{}…", &line[..i]),
        None => line.to_string(),
    }
}

fn parse(json: &str) -> Result<Vec<Chat>, String> {
    let raw: Vec<Raw> = serde_json::from_str(json).map_err(|e| format!("unexpected `claude agents` output: {e}"))?;
    Ok(raw
        .into_iter()
        .filter(|r| r.kind.as_deref() == Some("background"))
        .filter_map(|r| {
            let id = r.id.filter(|id| plain(id))?;
            Some(Chat {
                name: short_name(r.name.as_deref().unwrap_or("")),
                state: live_state(r.state, r.status.as_deref()),
                cwd: r.cwd.unwrap_or_default(),
                session_id: r.session_id.unwrap_or_default(),
                color: None,
                done_at: String::new(),
                context: None,
                id,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn list_chats() -> Result<Vec<Chat>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let mut chats = parse(&claude(None, &["agents", "--json", "--all"])?)?;
        let contexts = std::env::var_os("LOCALAPPDATA").map(|d| Path::new(&d).join("ClaudeUsageWidget").join("context"));
        let config = crate::transcript::config_dir();
        for chat in &mut chats {
            let state = config.as_deref().and_then(|c| job_state(c, &chat.id));
            if let Some(state) = &state {
                chat.color = color_of(state);
                chat.done_at = done_at(state);
            }
            // A resumed chat goes on in another conversation: its own first, then the one it started as.
            let resumed = state.as_ref().and_then(|s| s["resumeSessionId"].as_str()).unwrap_or_default().to_string();
            chat.context = contexts.as_deref().and_then(|dir| context_of(dir, &resumed).or_else(|| context_of(dir, &chat.session_id)));
        }
        Ok(chats)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A conversation's context use as the status line saves it (context/<session id>.json, used_percentage).
fn context_of(dir: &Path, session: &str) -> Option<f64> {
    if session.is_empty() || !session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join(format!("{session}.json"))).ok()?).ok()?;
    v["used_percentage"].as_f64().map(|p| p.clamp(0.0, 100.0))
}

/// Starts a background chat in `cwd` with its first prompt.
#[tauri::command]
pub async fn new_chat(cwd: String, prompt: String) -> Result<(), String> {
    if !std::path::Path::new(&cwd).is_dir() {
        return Err(format!("no such folder: {cwd}"));
    }
    if prompt.trim().is_empty() {
        return Err("type what the chat should do".into());
    }
    tauri::async_runtime::spawn_blocking(move || claude(Some(&cwd), &["--bg", &prompt]))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| ())
}

/// Stops a background chat (its conversation is kept) or removes it from the list (`claude rm`, only if safe).
#[tauri::command]
pub async fn chat_action(id: String, action: String) -> Result<(), String> {
    if !plain(&id) {
        return Err(format!("not a chat id: {id}"));
    }
    let verb = match action.as_str() {
        "stop" => "stop",
        "remove" => "rm",
        _ => return Err(format!("unknown action: {action}")),
    };
    tauri::async_runtime::spawn_blocking(move || claude(None, &[verb, &id]))
        .await
        .map_err(|e| e.to_string())?
        .map(|_| ())
}

/// The plan's usage limits as the Claude usage widget's status line saves them (Claude Code hands `rate_limits` only to a
/// status line), if one does; the page draws them in the chats panel.
#[tauri::command]
pub fn usage() -> Option<Value> {
    let dir = std::env::var_os("LOCALAPPDATA")?;
    let text = std::fs::read_to_string(Path::new(&dir).join("ClaudeUsageWidget").join("usage.json")).ok()?;
    serde_json::from_str(&text).ok()
}

/// The colors picked for projects here, by folder, saved beside usage.json for the usage widget, which reads them so a
/// project has the same color in both. Only the real app's: a test build (another identifier) would put its demo picks
/// over the real ones.
#[tauri::command]
pub fn share_colors(app: tauri::AppHandle, colors: std::collections::BTreeMap<String, String>) -> Result<(), String> {
    if app.config().identifier != "com.fxology.wow-claude-terminal" {
        return Ok(());
    }
    let dir = Path::new(&std::env::var_os("LOCALAPPDATA").ok_or("no LOCALAPPDATA")?).join("ClaudeUsageWidget");
    write_colors(&dir, colors)
}

fn write_colors(dir: &Path, colors: std::collections::BTreeMap<String, String>) -> Result<(), String> {
    let hex = |c: &str| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
    let kept: std::collections::BTreeMap<_, _> = colors.into_iter().filter(|(_, c)| hex(c)).collect();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // Written whole, then renamed over the old one: the widget never reads half a file.
    let tmp = dir.join(format!("project-colors.json.{}.tmp", std::process::id()));
    std::fs::write(&tmp, serde_json::to_string(&kept).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join("project-colors.json")).map_err(|e| e.to_string())
}

/// The chat id in `wow-claude-terminal --chat <id>`.
/// Or a link to one, wow-claude-terminal://chat/<id> (how the usage widget, or anything else, opens a chat here).
pub fn chat_arg(args: &[String]) -> Option<String> {
    let id = match args.iter().position(|a| a == "--chat") {
        Some(i) => args.get(i + 1)?.clone(),
        None => args.iter().find_map(|a| a.strip_prefix(LINK).map(|rest| rest.trim_end_matches('/').to_string()))?,
    };
    plain(&id).then_some(id)
}

pub const LINK: &str = "wow-claude-terminal://chat/";

/// `wow-claude-terminal --chat <id>` opens that chat on start.
#[tauri::command]
pub fn startup_chat() -> Option<String> {
    chat_arg(&std::env::args().collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_plain_background_chats() {
        let json = r#"[
            {"id":"98326817","cwd":"D:\\FAB","kind":"background","name":"Niagara\nmore","state":"done","sessionId":"68331bae-d2f5"},
            {"id":"bad id","kind":"background"},
            {"id":"abc","kind":"interactive"},
            {"id":"c9e7f539","kind":"background","extra":1}
        ]"#;
        let chats = parse(json).unwrap();
        assert_eq!(chats.len(), 2);
        assert_eq!(
            chats[0],
            Chat {
                id: "98326817".into(),
                name: "Niagara".into(),
                state: "done".into(),
                cwd: "D:\\FAB".into(),
                session_id: "68331bae-d2f5".into(),
                color: None,
                done_at: String::new(),
                context: None
            }
        );
        assert_eq!(chats[1].name, "");
        assert!(parse("not json").is_err());
    }

    #[test]
    fn a_running_chats_live_status_wins_over_its_stale_state() {
        let json = r#"[
            {"id":"a1","kind":"background","state":"working","status":"idle","pid":1},
            {"id":"a2","kind":"background","state":"done","status":"busy","pid":2},
            {"id":"a3","kind":"background","state":"working","status":"waiting","pid":3},
            {"id":"a4","kind":"background","state":"blocked","status":"idle","pid":4},
            {"id":"a5","kind":"background","state":"working"},
            {"id":"a6","kind":"background","state":"stopped"}
        ]"#;
        let states: Vec<String> = parse(json).unwrap().into_iter().map(|c| c.state).collect();
        assert_eq!(states, ["done", "working", "blocked", "blocked", "working", "stopped"]);
    }

    #[test]
    fn reads_a_job_file_and_only_known_colors() {
        let config = std::env::temp_dir().join(format!("wow-jobs-{}", std::process::id()));
        std::fs::create_dir_all(config.join("jobs").join("abc123")).unwrap();
        std::fs::write(config.join("jobs/abc123/state.json"), r#"{"color":"blue","resumeSessionId":"r-1"}"#).unwrap();
        let state = job_state(&config, "abc123").unwrap();
        assert_eq!(color_of(&state).as_deref(), Some("blue"));
        assert_eq!(color_of(&serde_json::json!({"color":"url(x)"})), None);
        assert_eq!(done_at(&serde_json::json!({"state":"done","updatedAt":"2026-12-01T00:09:14.437Z"})), "2026-12-01T00:09:14.437Z");
        assert_eq!(done_at(&serde_json::json!({"state":"working","updatedAt":"2026-12-01T00:09:14.437Z"})), "", "only finished chats");
        assert!(job_state(&config, "../abc123").is_none(), "a chat id never walks out of the jobs folder");
        assert!(job_state(&config, "missing").is_none());
        std::fs::remove_dir_all(&config).unwrap();
    }

    #[test]
    fn shares_only_real_colors() {
        let dir = std::env::temp_dir().join(format!("wow-colors-{}", std::process::id()));
        let colors = [("d:\\a".to_string(), "#ff6a1a".to_string()), ("d:\\b".to_string(), "url(x)".to_string())].into_iter().collect();
        write_colors(&dir, colors).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("project-colors.json")).unwrap(), r##"{"d:\\a":"#ff6a1a"}"##);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reads_the_chat_argument() {
        let args = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(chat_arg(&args(&["x.exe", "--chat", "98326817"])), Some("98326817".into()));
        assert_eq!(chat_arg(&args(&["x.exe", "--chat", "a b"])), None);
        assert_eq!(chat_arg(&args(&["x.exe", "--chat"])), None);
        assert_eq!(chat_arg(&args(&["x.exe", "wow-claude-terminal://chat/98326817/"])), Some("98326817".into()), "a link");
        assert_eq!(chat_arg(&args(&["x.exe", "wow-claude-terminal://chat/9832 & calc"])), None, "a link's id is plain or nothing");
    }

    #[test]
    fn reads_a_chats_context_use() {
        let dir = std::env::temp_dir().join(format!("wow-context-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("s-1.json"), r#"{"used_percentage":41.5,"updated_at":1}"#).unwrap();
        assert_eq!(context_of(&dir, "s-1"), Some(41.5));
        assert_eq!(context_of(&dir, "missing"), None);
        assert_eq!(context_of(&dir, "../s-1"), None, "never outside the folder");
        assert_eq!(context_of(&dir, ""), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn shortens_long_names_on_a_char_boundary() {
        let long = "é".repeat(200);
        assert_eq!(short_name(&long).chars().count(), 121);
        assert_eq!(short_name("short"), "short");
    }
}
