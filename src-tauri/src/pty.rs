// One pseudo-console (ConPTY) per open chat, running `claude attach <id>`; its output streams to the page.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Mutex;

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use crate::chats::plain;

struct Pty {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

/// Open terminals by the key the page gave them (unique per terminal, so a reopened chat never meets its old one).
#[derive(Default)]
pub struct Ptys(Mutex<HashMap<String, Pty>>);

#[derive(Clone, Serialize)]
#[serde(tag = "kind", content = "data", rename_all = "lowercase")]
pub enum Out {
    Data(String),
    Exit,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 }
}

/// The text decodable so far; a character split across two reads waits in `pending` for its last bytes.
fn take_utf8(pending: &mut Vec<u8>) -> String {
    let valid = match std::str::from_utf8(pending) {
        Ok(_) => pending.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(), // cut off mid-character: keep the tail
        Err(_) => pending.len(),                               // really invalid: replace it
    };
    let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
    pending.drain(..valid);
    text
}

#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    ptys: State<Ptys>,
    key: String,
    chat_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    out: Channel<Out>,
) -> Result<(), String> {
    if !plain(&chat_id) {
        return Err(format!("not a chat id: {chat_id}"));
    }
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new("claude");
    cmd.args(["attach", &chat_id]);
    // Claude picks 16 basic colors without it; Windows Terminal advertises the same.
    cmd.env("COLORTERM", "truecolor");
    if std::path::Path::new(&cwd).is_dir() {
        cmd.cwd(&cwd);
    }
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("couldn't start claude: {e}"))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let killer = child.clone_killer();
    ptys.0.lock().unwrap().insert(key.clone(), Pty { master: pair.master, writer, killer });

    std::thread::spawn(move || {
        let mut buf = [0u8; 32 * 1024];
        let mut pending = Vec::new();
        while let Ok(n @ 1..) = reader.read(&mut buf) {
            pending.extend_from_slice(&buf[..n]);
            let text = take_utf8(&mut pending);
            if !text.is_empty() && out.send(Out::Data(text)).is_err() {
                break;
            }
        }
        let _ = out.send(Out::Exit);
    });
    // ConPTY doesn't end the output when the program exits; closing the pseudo-console (dropping the master) does.
    std::thread::spawn(move || {
        let _ = child.wait();
        app.state::<Ptys>().0.lock().unwrap().remove(&key);
    });
    Ok(())
}

#[tauri::command]
pub fn pty_write(ptys: State<Ptys>, key: String, data: String) -> Result<(), String> {
    let mut map = ptys.0.lock().unwrap();
    let pty = map.get_mut(&key).ok_or("this chat is closed")?;
    pty.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(ptys: State<Ptys>, key: String, cols: u16, rows: u16) -> Result<(), String> {
    match ptys.0.lock().unwrap().get(&key) {
        Some(pty) => pty.master.resize(size(cols, rows)).map_err(|e| e.to_string()),
        None => Ok(()), // closed meanwhile
    }
}

/// Ends the `claude attach` view only; the background chat keeps running.
#[tauri::command]
pub fn pty_close(ptys: State<Ptys>, key: String) {
    if let Some(mut pty) = ptys.0.lock().unwrap().remove(&key) {
        let _ = pty.killer.kill();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_split_across_reads_waits_for_its_end() {
        let bytes = "a✦b".as_bytes(); // ✦ is 3 bytes
        let mut pending = bytes[..2].to_vec();
        assert_eq!(take_utf8(&mut pending), "a");
        assert_eq!(pending.len(), 1);
        pending.extend_from_slice(&bytes[2..]);
        assert_eq!(take_utf8(&mut pending), "✦b");
        assert!(pending.is_empty());
        let mut bad = vec![b'x', 0xFF, b'y'];
        assert_eq!(take_utf8(&mut bad), "x\u{FFFD}y");
    }
}
