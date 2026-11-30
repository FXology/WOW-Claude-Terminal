// Links and paths clicked in a chat, and local images shown in it.
use std::path::{Path, PathBuf};

use base64::Engine;

const IMAGE_MAX_BYTES: u64 = 25 * 1024 * 1024;

/// Opening one of these runs it: a click shows it in Explorer instead.
const RUNNABLE: &[&str] = &[
    "exe", "com", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "msi", "msp", "scr", "lnk", "url",
    "hta", "cpl", "reg", "jar", "pif", "appref-ms",
];

/// A path as Claude writes it, maybe relative to the chat's folder and with `:line:col` after it.
fn resolve(target: &str, cwd: &str) -> PathBuf {
    let mut path = target.trim();
    // `src/main.rs:120:4` -> `src/main.rs` (a drive's colon stays: it comes before any separator)
    while let Some(i) = path.rfind(':') {
        if i > 1 && path[i + 1..].chars().all(|c| c.is_ascii_digit()) && !path[i + 1..].is_empty() {
            path = &path[..i];
        } else {
            break;
        }
    }
    let p = Path::new(path);
    if p.is_absolute() || cwd.is_empty() {
        p.to_path_buf()
    } else {
        Path::new(cwd).join(p)
    }
}

fn runnable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| RUNNABLE.iter().any(|r| r.eq_ignore_ascii_case(e)))
}

/// Opens a web link in the browser, a folder in Explorer, a file in its default app; `reveal` shows it in Explorer.
#[tauri::command]
pub fn open_link(target: String, cwd: String, reveal: bool) -> Result<(), String> {
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("http://") {
        return tauri_plugin_opener::open_url(&target, None::<&str>).map_err(|e| e.to_string());
    }
    let path = resolve(&target, &cwd);
    if !path.exists() {
        return Err(format!("not found: {}", path.display()));
    }
    if reveal || (path.is_file() && runnable(&path)) {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| e.to_string())
    } else {
        tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())
    }
}

fn image_type(path: &Path) -> Option<&'static str> {
    match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        "bmp" => Some("image/bmp"),
        _ => None,
    }
}

/// A local image as a data URL, so the page can show it (animated GIFs included). Images only, 25 MB at most.
#[tauri::command]
pub async fn read_image(path: String, cwd: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve(&path, &cwd);
        let mime = image_type(&path).ok_or("not an image")?;
        let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        if size > IMAGE_MAX_BYTES {
            return Err(format!("too big to preview ({} MB)", size / 1024 / 1024));
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A pasted image saved as a file, so its path can go to Claude (which reads it as an image). Returns the path.
// shortcut: pastes collect in %TEMP%\wow-claude-terminal and are never deleted; Windows' temp cleanup takes them.
#[tauri::command]
pub fn save_image(data_url: String) -> Result<String, String> {
    let (head, data) = data_url.split_once(',').ok_or("not an image")?;
    let ext = match head {
        "data:image/png;base64" => "png",
        "data:image/jpeg;base64" => "jpg",
        "data:image/gif;base64" => "gif",
        "data:image/webp;base64" => "webp",
        _ => return Err("only PNG, JPEG, GIF or WebP images can be pasted".into()),
    };
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > IMAGE_MAX_BYTES {
        return Err("the image is bigger than 25 MB".into());
    }
    let dir = std::env::temp_dir().join("wow-claude-terminal");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis());
    let path = dir.join(format!("paste-{stamp}.{ext}"));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

/// The folder for a new chat, from Windows' folder picker.
#[tauri::command]
pub async fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || app.dialog().file().set_title("Folder for the new chat").blocking_pick_folder())
        .await
        .ok()
        .flatten()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_paths_as_claude_writes_them() {
        assert_eq!(resolve("src/main.rs:120:4", "D:\\Proj"), Path::new("D:\\Proj\\src/main.rs"));
        assert_eq!(resolve("C:\\a\\b.txt", "D:\\Proj"), Path::new("C:\\a\\b.txt"));
        assert_eq!(resolve("C:\\a\\b.txt:7", ""), Path::new("C:\\a\\b.txt"));
        assert_eq!(resolve("C:\\", ""), Path::new("C:\\"));
    }

    #[test]
    fn never_runs_a_program_on_click() {
        assert!(runnable(Path::new("C:\\x\\setup.EXE")) && runnable(Path::new("a.ps1")));
        assert!(!runnable(Path::new("notes.md")) && !runnable(Path::new("folder")));
        assert_eq!(image_type(Path::new("a.GIF")), Some("image/gif"));
        assert_eq!(image_type(Path::new("a.svg")), None);
    }

    #[test]
    fn saves_a_pasted_image_and_refuses_the_rest() {
        let path = save_image("data:image/png;base64,iVBORw0K".into()).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), [0x89, b'P', b'N', b'G', 0x0D, 0x0A]);
        std::fs::remove_file(&path).unwrap();
        assert!(save_image("data:text/html;base64,PGI+".into()).is_err());
        assert!(save_image("no comma".into()).is_err());
    }
}
