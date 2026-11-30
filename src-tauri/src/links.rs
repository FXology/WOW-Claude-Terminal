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
}
