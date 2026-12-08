// The Changes tab: what changed in a chat's folder since the last commit, as one unified diff (`git diff HEAD`, and each
// new file as all-added). Big outputs are cut: it's for reviewing what Claude did, the editor has the rest.
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use serde::Serialize;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_DIFF: usize = 2_000_000;
const MAX_NEW_FILE: u64 = 200_000;
const MAX_NEW_FILES: usize = 100;

#[derive(Serialize, Debug)]
pub struct Changes {
    /// False outside a git repository: nothing to compare with.
    repo: bool,
    /// The repository's top folder; the diff's paths are relative to it.
    root: String,
    diff: String,
    /// Some was left out (too big, too many new files).
    cut: bool,
}

fn git(dir: &str, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "core.quotepath=off"])
        .args(args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// A new (untracked) file as a diff that adds every line; binary or big ones as a note.
fn new_file(root: &str, path: &str) -> String {
    let head = format!("diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n");
    let full = Path::new(root).join(path);
    let size = std::fs::metadata(&full).map(|m| m.len()).unwrap_or(0);
    if size > MAX_NEW_FILE {
        return format!("{head}Too big to show ({} KB)\n", size / 1024);
    }
    match std::fs::read(&full) {
        Ok(bytes) if bytes.contains(&0) => format!("{head}Binary file\n"),
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            let lines: Vec<&str> = text.lines().collect();
            let body: String = lines.iter().map(|l| format!("+{l}\n")).collect();
            format!("{head}@@ -0,0 +1,{} @@\n{body}", lines.len())
        }
        Err(e) => format!("{head}Can't read it: {e}\n"),
    }
}

pub fn changes(cwd: &str) -> Changes {
    let Some(root) = git(cwd, &["rev-parse", "--show-toplevel"]).map(|r| r.trim().to_string()) else {
        return Changes { repo: false, root: String::new(), diff: String::new(), cut: false };
    };
    let base = ["diff", "--no-color", "--no-ext-diff", "-M"];
    // No commit yet: HEAD doesn't exist, so the staged and unstaged changes.
    let mut diff = git(&root, &[&base[..], &["HEAD"]].concat())
        .or_else(|| Some(git(&root, &[&base[..], &["--cached"]].concat())? + &git(&root, &base)?))
        .unwrap_or_default();
    let new: Vec<String> = git(&root, &["ls-files", "--others", "--exclude-standard", "-z"])
        .unwrap_or_default()
        .split('\0')
        .filter(|p| !p.is_empty())
        .map(String::from)
        .collect();
    let mut cut = new.len() > MAX_NEW_FILES;
    for path in new.iter().take(MAX_NEW_FILES) {
        diff += &new_file(&root, path);
    }
    if diff.len() > MAX_DIFF {
        let mut end = MAX_DIFF;
        while !diff.is_char_boundary(end) {
            end -= 1;
        }
        diff.truncate(end);
        cut = true;
    }
    Changes { repo: true, root, diff, cut }
}

#[tauri::command]
pub async fn git_changes(cwd: String) -> Result<Changes, String> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!("no such folder: {cwd}"));
    }
    tauri::async_runtime::spawn_blocking(move || changes(&cwd)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_changed_file_and_a_new_one() {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("wow-changes-{}-{nanos}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_str().unwrap();
        let run = |args: &[&str]| {
            // No window: a release test binary is a GUI app, so git would get a console of its own, and closing it kills git.
            let out = Command::new("git").arg("-C").arg(d).args(args).creation_flags(CREATE_NO_WINDOW).output().unwrap();
            assert!(out.status.success(), "git {args:?} ({}): {}", out.status, String::from_utf8_lossy(&out.stderr));
        };
        run(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        run(&["add", "."]);
        run(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"]);
        std::fs::write(dir.join("a.txt"), "one\n2\n").unwrap();
        std::fs::write(dir.join("new é.txt"), "hello\n").unwrap();

        let c = changes(d);
        assert!(c.repo && !c.cut);
        assert!(c.diff.contains("--- a/a.txt") && c.diff.contains("-two") && c.diff.contains("+2"), "{}", c.diff);
        assert!(c.diff.contains("+++ b/new é.txt\n@@ -0,0 +1,1 @@\n+hello"), "{}", c.diff);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
