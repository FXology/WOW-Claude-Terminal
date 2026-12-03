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
        ])
        .run(tauri::generate_context!())
        .expect("couldn't start the window");
}
