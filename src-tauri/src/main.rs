#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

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

fn main() {
    for var in PARENT_SESSION_VARS {
        std::env::remove_var(var);
    }
    tauri::Builder::default()
        // One window: a second launch (the widget opening a chat) shows its chat here instead.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            use tauri::{Emitter, Manager};
            if let Some(id) = chats::chat_arg(&args) {
                let _ = app.emit("open-chat", id);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(pty::Ptys::default())
        .invoke_handler(tauri::generate_handler![
            chats::list_chats,
            chats::new_chat,
            chats::startup_chat,
            chats::chat_action,
            pty::pty_open,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_close,
            transcript::chat_history,
            transcript::chat_tail,
            links::open_link,
            links::read_image,
            links::save_image,
            links::pick_folder,
        ])
        .run(tauri::generate_context!())
        .expect("couldn't start the window");
}
