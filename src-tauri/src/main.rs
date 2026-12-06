#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod changes;
mod chats;
mod links;
mod pty;
mod transcript;

/// Set in a process started from inside a Claude chat; a chat opened from here must not think it is nested in that one.
const PARENT_SESSION_VARS: [&str; 11] = [
    "CLAUDECODE",
    "CLAUDE_CODE_CHILD_SESSION",
    "CLAUDE_CODE_SESSION_ID",
    "CLAUDE_PID",
    "CLAUDE_CODE_MESSAGING_SOCKET",
    "CLAUDE_CODE_MESSAGING_TOKEN",
    "CLAUDE_CODE_CHILD_NOTES_DIR",
    "CLAUDE_CODE_SESSION_ATTENDED",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_VERSION",
    "CLAUDE_CODE_EXECPATH",
];

/// Lets other apps open a chat here (the usage widget's "Open chats in WOW Claude Terminal"): the wow-claude-terminal: link
/// scheme for this user, pointed at this exe, set at every start, so a moved or portable copy keeps working. Only the real
/// app's: a test build would point the links at itself.
fn register_link(app: &tauri::AppHandle) {
    use std::os::windows::process::CommandExt;
    if app.config().identifier != "com.fxology.wow-claude-terminal" {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    let key = r"HKCU\Software\Classes\wow-claude-terminal";
    let open = format!("\"{}\" \"%1\"", exe.display());
    for args in [
        vec!["add", key, "/ve", "/d", "URL:WOW Claude Terminal", "/f"],
        vec!["add", key, "/v", "URL Protocol", "/d", "", "/f"],
        vec!["add", &format!(r"{key}\shell\open\command"), "/ve", "/d", &open, "/f"],
    ] {
        let _ = std::process::Command::new("reg").args(&args).creation_flags(0x0800_0000).output();
    }
}

/// Brings the window up, showing that chat if one is named.
fn show_chat(app: &tauri::AppHandle, chat: Option<String>) {
    use tauri::{Emitter, Manager};
    if let Some(id) = chat {
        let _ = app.emit("open-chat", id);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// The taskbar button's icon, Windows' "big" window icon, from square RGBA pixels: the page's setIcon only sets the
/// title bar's small one. The look's icon goes to both (app.js windowIcon).
#[tauri::command]
fn set_taskbar_icon(window: tauri::WebviewWindow, rgba: Vec<u8>, size: i32) -> Result<(), String> {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{CreateIcon, DestroyIcon, SendMessageW, HICON, ICON_BIG, WM_SETICON};
    if size <= 0 || rgba.len() != (size * size * 4) as usize {
        return Err("not a square RGBA image".into());
    }
    let bgra: Vec<u8> = rgba.chunks(4).flat_map(|p| [p[2], p[1], p[0], p[3]]).collect();
    let mask = vec![0u8; (size * size / 8) as usize]; // alpha decides; nothing masked out
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe {
        let icon = CreateIcon(None, size, size, 1, 32, mask.as_ptr(), bgra.as_ptr()).map_err(|e| e.to_string())?;
        let old = SendMessageW(hwnd, WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(icon.0 as isize)));
        if old.0 != 0 {
            let _ = DestroyIcon(HICON(old.0 as *mut _));
        }
    }
    Ok(())
}

fn main() {
    for var in PARENT_SESSION_VARS {
        std::env::remove_var(var);
    }
    tauri::Builder::default()
        // One window: a second launch (the widget opening a chat) shows its chat here instead.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| show_chat(app, chats::chat_arg(&args))))
        .plugin(tauri_plugin_dialog::init())
        // Toasts when a chat needs you or finishes (sent from the page); a click on one opens its chat.
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            register_link(app.handle());
            use tauri_plugin_notification::NotificationExt;
            let handle = app.handle().clone();
            app.notification().on_action(move |a| {
                let chat = a.notification().and_then(|n| n.extra().get("chat")?.as_str().filter(|id| chats::plain(id)).map(String::from));
                show_chat(&handle, chat);
            })?;
            Ok(())
        })
        .manage(pty::Ptys::default())
        .invoke_handler(tauri::generate_handler![
            chats::list_chats,
            chats::new_chat,
            chats::startup_chat,
            chats::chat_action,
            chats::usage,
            chats::share_colors,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            transcript::chat_history,
            transcript::chat_tail,
            links::open_link,
            links::save_image,
            links::sounds,
            links::pick_folder,
            changes::git_changes,
            set_taskbar_icon,
        ])
        .run(tauri::generate_context!())
        .expect("couldn't start the window");
}
