// A chat's conversation, read from Claude Code's transcript (~/.claude/projects/<project>/<session id>.jsonl).
// shortcut: the transcript format is internal to Claude Code and changes between versions; unknown entries and blocks
// are skipped, so a change hides things rather than breaking the view. Switch if Claude Code documents a stream.
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Value};

/// Messages per page when reading back from the end.
const PAGE: usize = 120;
const TEXT_CAP: usize = 8_000;
const RESULT_CAP: usize = 6_000;
const INPUT_STRING_CAP: usize = 30_000;

#[derive(Serialize, Default)]
pub struct Page {
    entries: Vec<Value>,
    /// Byte offset of the first line read: pass it as `before` for the page above.
    start: u64,
    /// Byte offset after the last complete line: pass it as `from` to follow the chat.
    end: u64,
    /// The transcript read. A chat can move on to another one (a resume): following it, pass this back.
    file: String,
}

pub fn config_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("USERPROFILE").map(|home| PathBuf::from(home).join(".claude")))
}

pub(crate) fn session_id_ok(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// The project folder's name encodes the path lossily, so look for the session id in every project.
fn find_in(config: &Path, session_id: &str) -> Option<PathBuf> {
    if !session_id_ok(session_id) {
        return None;
    }
    let name = format!("{session_id}.jsonl");
    std::fs::read_dir(config.join("projects")).ok()?.flatten().map(|dir| dir.path().join(&name)).find(|p| p.is_file())
}

/// The transcript a background chat writes now. `claude agents` can report the conversation a chat started with while
/// it went on in another (a resume after a restart, /clear); its job file names that one. Of the candidates, the
/// transcript written last wins.
fn resolve_in(config: &Path, chat_id: &str, session_id: &str) -> Result<PathBuf, String> {
    let resumed = crate::chats::job_state(config, chat_id).and_then(|s| s["resumeSessionId"].as_str().map(String::from));
    [Some(session_id.to_string()), resumed]
        .into_iter()
        .flatten()
        .filter_map(|id| find_in(config, &id))
        .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
        .ok_or_else(|| {
            "No transcript for this chat on this computer: Claude Code deletes old ones. The Terminal tab shows what \
             Claude still has."
                .into()
        })
}

fn resolve(chat_id: &str, session_id: &str) -> Result<PathBuf, String> {
    resolve_in(&config_dir().ok_or("no home folder")?, chat_id, session_id)
}

fn cap(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((i, _)) => format!("{}\n… ({} more characters)", &text[..i], text.len() - i),
        None => text.to_string(),
    }
}

/// Long strings inside a tool's input (a whole written file) are cut so a page stays small.
fn cap_value(v: &Value) -> Value {
    match v {
        Value::String(s) => Value::String(cap(s, INPUT_STRING_CAP)),
        Value::Array(a) => Value::Array(a.iter().map(cap_value).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), cap_value(v))).collect()),
        other => other.clone(),
    }
}

/// Claude Code adds `<system-reminder>` notes to user turns; they aren't what the user wrote.
fn strip_reminders(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(i) = rest.find("<system-reminder>") {
        out.push_str(&rest[..i]);
        match rest[i..].find("</system-reminder>") {
            Some(j) => rest = &rest[i + j + "</system-reminder>".len()..],
            None => return out.trim().to_string(),
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

fn image_src(source: &Value) -> Option<String> {
    match source["type"].as_str()? {
        "base64" => Some(format!("data:{};base64,{}", source["media_type"].as_str()?, source["data"].as_str()?)),
        _ => None, // a remote url: the page doesn't load remote images
    }
}

fn text_block(text: &str) -> Option<Value> {
    let text = strip_reminders(text);
    (!text.is_empty()).then(|| json!({ "type": "text", "text": cap(&text, TEXT_CAP) }))
}

/// A tool result's content: a string, or text and image blocks.
fn result_parts(content: &Value) -> (String, Vec<String>) {
    match content {
        Value::String(s) => (s.clone(), Vec::new()),
        Value::Array(parts) => {
            let text = parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n");
            let images = parts.iter().filter(|p| p["type"] == "image").filter_map(|p| image_src(&p["source"])).collect();
            (text, images)
        }
        _ => (String::new(), Vec::new()),
    }
}

fn block(b: &Value) -> Option<Value> {
    Some(match b["type"].as_str()? {
        "text" => return text_block(b["text"].as_str()?),
        "thinking" => {
            let text = b["thinking"].as_str().filter(|t| !t.trim().is_empty())?;
            json!({ "type": "thinking", "text": cap(text, TEXT_CAP) })
        }
        "tool_use" => json!({ "type": "tool_use", "id": b["id"], "name": b["name"], "input": cap_value(&b["input"]) }),
        "tool_result" => {
            let (text, images) = result_parts(&b["content"]);
            json!({
                "type": "tool_result",
                "id": b["tool_use_id"],
                "text": cap(&strip_reminders(&text), RESULT_CAP),
                "images": images,
                "error": b["is_error"].as_bool().unwrap_or(false),
            })
        }
        "image" => json!({ "type": "image", "src": image_src(&b["source"])? }),
        _ => return None,
    })
}

/// A message you sent while Claude worked reaches it inside the running turn, so the transcript keeps it only as a
/// queued_command attachment, not as a user message: shown as yours, marked `queued`. Task notifications and other
/// sessions' messages queue the same way, and aren't yours: left out.
fn queued(v: &Value) -> Option<Value> {
    let a = &v["attachment"];
    if a["type"] != "queued_command" || v["isSidechain"] == true || a["origin"]["kind"].as_str().is_some_and(|k| k != "human") {
        return None;
    }
    let blocks: Vec<Value> = match &a["prompt"] {
        Value::String(s) if !s.trim_start().starts_with('<') => text_block(s).into_iter().collect(),
        Value::Array(items) => items.iter().filter_map(block).collect(),
        _ => return None,
    };
    (!blocks.is_empty()).then(|| json!({ "uuid": v["uuid"], "role": "user", "time": v["timestamp"], "blocks": blocks, "queued": true }))
}

/// A user or assistant message from the main conversation, in the page's shape; None for everything else.
fn entry(line: &[u8]) -> Option<Value> {
    // Most lines are bookkeeping (some megabytes long): skip them before parsing. The field can come after the message.
    let has = |needle: &[u8]| line.windows(needle.len()).any(|w| w == needle);
    if !has(br#""type":"user""#) && !has(br#""type":"assistant""#) && !has(br#""queued_command""#) {
        return None;
    }
    let v: Value = serde_json::from_slice(line).ok()?;
    if v["type"] == "attachment" {
        return queued(&v);
    }
    let role = v["type"].as_str().filter(|t| *t == "user" || *t == "assistant")?;
    if v["isSidechain"] == true || v["isMeta"] == true {
        return None;
    }
    let mut blocks: Vec<Value> = match &v["message"]["content"] {
        Value::String(s) => text_block(s).into_iter().collect(),
        Value::Array(items) => items.iter().filter_map(block).collect(),
        _ => return None,
    };
    // The summary Claude Code writes when it compacts the conversation: stored as a message of yours, but it's Claude's
    // notes to itself; one block, shown folded as a marker.
    if v["isCompactSummary"] == true {
        let text = blocks.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n\n");
        blocks = vec![json!({ "type": "compact", "text": text })];
    }
    (!blocks.is_empty()).then(|| json!({ "uuid": v["uuid"], "role": role, "time": v["timestamp"], "blocks": blocks }))
}

/// Up to `want` messages ending before byte `before` (a line boundary), oldest first.
fn read_back(file: &mut File, before: u64, want: usize) -> std::io::Result<Page> {
    let mut found: Vec<Value> = Vec::new(); // newest first
    let mut tail = before; // everything from here on is read
    let mut start = before;
    let mut chunk: u64 = 1 << 20;
    while tail > 0 && found.len() < want {
        let from = tail.saturating_sub(chunk);
        let mut buf = vec![0u8; (tail - from) as usize];
        file.seek(SeekFrom::Start(from))?;
        file.read_exact(&mut buf)?;
        // Bytes before the first newline belong to a line that starts before `from`. The chunk's last byte is the
        // newline ending the line before `tail`: when it's the only one, that line is longer than the chunk.
        let skip = if from == 0 {
            0
        } else {
            match buf[..buf.len() - 1].iter().position(|&b| b == b'\n') {
                Some(i) => i + 1,
                None => {
                    chunk *= 2; // one line longer than the chunk
                    continue;
                }
            }
        };
        let mut lines: Vec<(u64, &[u8])> = Vec::new();
        let mut offset = from + skip as u64;
        for line in buf[skip..].split(|&b| b == b'\n') {
            lines.push((offset, line));
            offset += line.len() as u64 + 1;
        }
        for (offset, line) in lines.into_iter().rev() {
            if found.len() >= want {
                break;
            }
            start = offset;
            if let Some(e) = entry(line) {
                found.push(e);
            }
        }
        if found.len() < want {
            start = from + skip as u64;
        }
        tail = from + skip as u64;
    }
    found.reverse();
    Ok(Page { entries: found, start, end: before, file: String::new() })
}

/// The messages written from byte `from` to the last complete line.
fn read_from(file: &mut File, from: u64) -> std::io::Result<Page> {
    let mut buf = Vec::new();
    file.seek(SeekFrom::Start(from))?;
    file.read_to_end(&mut buf)?;
    let complete = buf.iter().rposition(|&b| b == b'\n').map_or(0, |i| i + 1); // a line still being written waits
    let entries = buf[..complete].split(|&b| b == b'\n').filter_map(entry).collect();
    Ok(Page { entries, start: from, end: from + complete as u64, file: String::new() })
}

/// Where the last complete line ends: a line still being written isn't read yet.
fn last_line_end(file: &mut File) -> std::io::Result<u64> {
    let mut end = file.metadata()?.len();
    let mut byte = [0u8; 1];
    while end > 0 {
        file.seek(SeekFrom::Start(end - 1))?;
        file.read_exact(&mut byte)?;
        if byte[0] == b'\n' {
            break;
        }
        end -= 1;
    }
    Ok(end)
}

/// The latest page (no `before`) or the page above `before`, of the chat's current transcript.
#[tauri::command]
pub async fn chat_history(chat_id: String, session_id: String, before: Option<u64>) -> Result<Page, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&chat_id, &session_id)?;
        let mut file = File::open(&path).map_err(|e| e.to_string())?;
        let before = match before {
            Some(b) => b,
            None => last_line_end(&mut file).map_err(|e| e.to_string())?,
        };
        let page = read_back(&mut file, before, PAGE).map_err(|e| e.to_string())?;
        Ok(Page { file: path.display().to_string(), ..page })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What was written since `from` in `file`. "reload" when the chat moved to another transcript or the file was
/// rewritten (shorter than `from`): the page reads it again.
#[tauri::command]
pub async fn chat_tail(chat_id: String, session_id: String, from: u64, file: String) -> Result<Page, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&chat_id, &session_id)?;
        if path.display().to_string() != file {
            return Err("reload".into());
        }
        let mut f = File::open(&path).map_err(|e| e.to_string())?;
        let len = f.metadata().map_err(|e| e.to_string())?.len();
        if len < from {
            return Err("reload".into());
        }
        let page = if len == from { Page { start: from, end: from, ..Page::default() } } else { read_from(&mut f, from).map_err(|e| e.to_string())? };
        Ok(Page { file, ..page })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn line(v: Value) -> String {
        format!("{v}\n")
    }

    fn transcript() -> String {
        [
            line(json!({"type":"user","uuid":"u1","message":{"content":"hello <system-reminder>secret</system-reminder>"}})),
            line(json!({"type":"api-request-blob","data":"x".repeat(3000)})),
            line(json!({"type":"assistant","uuid":"a1","message":{"content":[
                {"type":"thinking","thinking":"","signature":"s"},
                {"type":"tool_use","id":"t1","name":"Read","input":{"file_path":"C:\\a.txt"}}]}})),
            line(json!({"type":"user","uuid":"u2","message":{"content":[
                {"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"file body"},
                 {"type":"image","source":{"type":"base64","media_type":"image/png","data":"AAA"}}]}]}})),
            line(json!({"type":"user","uuid":"m","isMeta":true,"message":{"content":"caveat"}})),
            line(json!({"type":"assistant","uuid":"side","isSidechain":true,"message":{"content":[{"type":"text","text":"sub"}]}})),
            line(json!({"type":"assistant","uuid":"a2","message":{"content":[{"type":"text","text":"done"}]}})),
        ]
        .concat()
    }

    #[test]
    fn a_compaction_summary_is_one_marker_not_a_message() {
        let summary = line(json!({"type":"user","uuid":"s","isCompactSummary":true,"message":{"content":"This session is being continued...\n\nSummary:\n1. x"}}));
        let e = entry(summary.as_bytes()).unwrap();
        assert_eq!(e["blocks"].as_array().unwrap().len(), 1);
        assert_eq!(e["blocks"][0]["type"], "compact");
        assert!(e["blocks"][0]["text"].as_str().unwrap().contains("Summary:"));
        let mine = line(json!({"type":"user","uuid":"m","message":{"content":"hi"}}));
        assert_eq!(entry(mine.as_bytes()).unwrap()["blocks"][0]["type"], "text", "only the summary");
    }

    #[test]
    fn a_message_sent_mid_turn_is_yours_and_queued() {
        let att = |a: Value| line(json!({"type":"attachment","uuid":"q","timestamp":"2026-12-04T02:04:25.701Z","attachment":a})).into_bytes();
        let mine = entry(&att(json!({"type":"queued_command","prompt":"also the scroller","origin":{"kind":"human"}}))).unwrap();
        assert_eq!(mine["role"], "user");
        assert_eq!(mine["queued"], true);
        assert_eq!(mine["time"], "2026-12-04T02:04:25.701Z");
        assert_eq!(mine["blocks"][0]["text"], "also the scroller");
        // Text and an image pasted together come as blocks.
        let both = entry(&att(json!({"type":"queued_command","prompt":[{"type":"text","text":"look"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AA=="}}],"origin":{"kind":"human"}}))).unwrap();
        assert_eq!(both["blocks"].as_array().unwrap().len(), 2);
        // Not yours: a task's notification, another session's message, any other attachment.
        assert!(entry(&att(json!({"type":"queued_command","prompt":"<task-notification>x</task-notification>","origin":{"kind":"task-notification"}}))).is_none());
        assert!(entry(&att(json!({"type":"queued_command","prompt":"hi","origin":{"kind":"peer"}}))).is_none());
        assert!(entry(&att(json!({"type":"queued_command","prompt":"<task-notification>x</task-notification>"}))).is_none());
        assert!(entry(&att(json!({"type":"file","prompt":"x"}))).is_none());
    }

    #[test]
    fn reads_back_past_a_line_longer_than_a_chunk() {
        // A pasted image makes one line megabytes long; reading back used to spin forever on it.
        let dir = std::env::temp_dir().join(format!("wow-longline-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.jsonl");
        let big = json!({"type":"user","uuid":"big","message":{"content":[{"type":"text","text":"x".repeat(1_500_000)}]}});
        let text = [line(json!({"type":"user","uuid":"u1","message":{"content":"first"}})), line(big), line(json!({"type":"assistant","uuid":"a1","message":{"content":"last"}}))].concat();
        std::fs::write(&path, text).unwrap();
        let mut file = File::open(&path).unwrap();
        let len = file.metadata().unwrap().len();
        let page = read_back(&mut file, len, 10).unwrap();
        let uuids: Vec<&str> = page.entries.iter().map(|e| e["uuid"].as_str().unwrap()).collect();
        assert_eq!(uuids, ["u1", "big", "a1"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn follows_the_chat_to_its_current_transcript() {
        use std::time::{Duration, SystemTime};
        let config = std::env::temp_dir().join(format!("wow-resolve-{}", std::process::id()));
        let started = "aaaa1111-0000-4000-8000-000000000001";
        let resumed = "bbbb2222-0000-4000-8000-000000000002";
        for (dir, id, age) in [("p1", started, 100), ("p2", resumed, 10)] {
            std::fs::create_dir_all(config.join("projects").join(dir)).unwrap();
            let path = config.join("projects").join(dir).join(format!("{id}.jsonl"));
            std::fs::write(&path, "{}\n").unwrap();
            let when = SystemTime::now() - Duration::from_secs(age);
            std::fs::File::options().write(true).open(&path).unwrap().set_modified(when).unwrap();
        }
        // No job file: the reported conversation
        assert!(resolve_in(&config, "chat1", started).unwrap().ends_with(format!("{started}.jsonl")));
        // The job file names the resumed one, written later: it wins
        std::fs::create_dir_all(config.join("jobs/chat1")).unwrap();
        std::fs::write(config.join("jobs/chat1/state.json"), format!(r#"{{"resumeSessionId":"{resumed}"}}"#)).unwrap();
        assert!(resolve_in(&config, "chat1", started).unwrap().ends_with(format!("{resumed}.jsonl")));
        // Neither exists: a clear error
        assert!(resolve_in(&config, "chat2", "cccc3333-0000-4000-8000-000000000003").unwrap_err().contains("No transcript"));
        std::fs::remove_dir_all(&config).unwrap();
    }

    #[test]
    fn keeps_the_conversation_only() {
        let text = transcript();
        let entries: Vec<Value> = text.as_bytes().split(|&b| b == b'\n').filter_map(entry).collect();
        let uuids: Vec<&str> = entries.iter().map(|e| e["uuid"].as_str().unwrap()).collect();
        assert_eq!(uuids, ["u1", "a1", "u2", "a2"]);
        assert_eq!(entries[0]["blocks"][0]["text"], "hello");
        assert_eq!(entries[1]["blocks"].as_array().unwrap().len(), 1, "empty thinking is dropped");
        assert_eq!(entries[2]["blocks"][0]["images"][0], "data:image/png;base64,AAA");
    }

    #[test]
    fn pages_back_and_follows() {
        let dir = std::env::temp_dir().join(format!("wow-transcript-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.jsonl");
        std::fs::write(&path, transcript()).unwrap();
        let mut file = File::open(&path).unwrap();
        let len = file.metadata().unwrap().len();

        let last = read_back(&mut file, len, 2).unwrap();
        let uuids: Vec<&str> = last.entries.iter().map(|e| e["uuid"].as_str().unwrap()).collect();
        assert_eq!(uuids, ["u2", "a2"]);
        let above = read_back(&mut file, last.start, 10).unwrap();
        let uuids: Vec<&str> = above.entries.iter().map(|e| e["uuid"].as_str().unwrap()).collect();
        assert_eq!(uuids, ["u1", "a1"]);
        assert_eq!(above.start, 0);

        let mut f = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        write!(f, "{}{{\"type\":\"assistant\",\"uuid\":\"half", line(json!({"type":"assistant","uuid":"a3","message":{"content":"next"}}))).unwrap();
        let mut file = File::open(&path).unwrap();
        let tail = read_from(&mut file, len).unwrap();
        assert_eq!(tail.entries.len(), 1, "the half-written line waits");
        assert_eq!(tail.entries[0]["uuid"], "a3");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
