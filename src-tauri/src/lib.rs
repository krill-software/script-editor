use std::fs;
use std::io::{ErrorKind, Write};
use std::path::Path;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use krill_desktop_core::{dev as kdev, fs as kfs, state as kstate, updater::BuilderExt};

const SLUG: &str = "krill-script-editor";

#[derive(Debug, Serialize)]
struct FileRead {
    path: String,
    contents: String,
}

#[tauri::command]
fn read_file(path: String) -> Result<FileRead, String> {
    let p = Path::new(&path);
    let contents = fs::read_to_string(p).map_err(|e| kfs::format_io_err(&path, e))?;
    Ok(FileRead {
        path: kfs::absolute_path(p),
        contents,
    })
}

#[tauri::command]
fn write_file(path: String, contents: String) -> Result<String, String> {
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| kfs::format_io_err(&path, e))?;
        }
    }
    fs::write(p, contents).map_err(|e| kfs::format_io_err(&path, e))?;
    Ok(kfs::absolute_path(p))
}

#[tauri::command]
fn remove_file(path: String) -> Result<(), String> {
    match fs::remove_file(&path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(kfs::format_io_err(&path, e)),
        _ => Ok(()),
    }
}

#[derive(Debug, Serialize, Deserialize, Default)]
struct AppState {
    font_size: Option<u32>,
    sidebar_hidden: Option<bool>,
    window: Option<kstate::WindowGeometry>,
}

#[tauri::command]
fn load_state() -> Option<AppState> {
    kstate::load(SLUG, "state.json")
}

#[tauri::command]
fn save_state(state: AppState) -> Result<(), String> {
    kstate::save(SLUG, "state.json", &state)
}

#[tauri::command]
fn dev_test_file() -> Option<String> {
    kdev::test_file(env!("CARGO_MANIFEST_DIR"), &["test.sh"])
}

// ---- Lint ---------------------------------------------------------------
//
// sh / bash go through the system `shellcheck`. shellcheck has no zsh
// support, so zsh falls back to `zsh -n` (syntax errors only). Both read
// the buffer from stdin, so unsaved edits are linted too.
//
// A missing checker binary returns the sentinel error "NOT_INSTALLED".

/// One finding. 1-based line / column, same shape as shellcheck's json1.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Finding {
    line: usize,
    end_line: usize,
    column: usize,
    end_column: usize,
    level: String,
    code: Option<u32>,
    message: String,
}

#[derive(Deserialize)]
struct ShellcheckReport {
    comments: Vec<Finding>,
}

fn pipe(program: &str, args: &[&str], body: &str) -> Result<std::process::Output, String> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| match e.kind() {
            ErrorKind::NotFound => "NOT_INSTALLED".to_string(),
            _ => format!("{program}: {e}"),
        })?;
    if let Some(mut stdin) = child.stdin.take() {
        // A checker that exits early closes the pipe; its output still matters.
        let _ = stdin.write_all(body.as_bytes());
    }
    child
        .wait_with_output()
        .map_err(|e| format!("{program}: {e}"))
}

fn zsh_findings(stderr: &str) -> Vec<Finding> {
    // Lines look like: `/dev/stdin:5: parse error near `\n'`
    stderr
        .lines()
        .filter_map(|l| {
            let rest = l.strip_prefix("/dev/stdin:")?;
            let (line, message) = rest.split_once(':')?;
            let line = line.parse().ok()?;
            Some(Finding {
                line,
                end_line: line,
                column: 1,
                end_column: 1,
                level: "error".into(),
                code: None,
                message: message.trim().to_string(),
            })
        })
        .collect()
}

#[tauri::command(async)]
fn lint(body: String, dialect: String) -> Result<Vec<Finding>, String> {
    match dialect.as_str() {
        "sh" | "bash" => {
            let shell = format!("--shell={dialect}");
            // shellcheck exits non-zero when there are findings; only the
            // JSON on stdout matters.
            let out = pipe("shellcheck", &[&shell, "--format=json1", "-"], &body)?;
            let report: ShellcheckReport = serde_json::from_slice(&out.stdout)
                .map_err(|e| format!("shellcheck: {e}"))?;
            Ok(report.comments)
        }
        "zsh" => {
            let out = pipe("zsh", &["-n", "/dev/stdin"], &body)?;
            Ok(zsh_findings(&String::from_utf8_lossy(&out.stderr)))
        }
        other => Err(format!("unknown dialect: {other}")),
    }
}

// ---- Run in terminal ----------------------------------------------------
//
// Hands the script to the user's own terminal emulator. Each entry is the
// binary plus the flag that introduces the command to run.

const TERMINALS: &[(&str, &[&str])] = &[
    ("xdg-terminal-exec", &[]),
    ("x-terminal-emulator", &["-e"]),
    ("cosmic-term", &["--"]),
    ("gnome-terminal", &["--"]),
    ("ptyxis", &["--"]),
    ("kgx", &["-e"]),
    ("konsole", &["-e"]),
    ("alacritty", &["-e"]),
    ("kitty", &[]),
    ("foot", &[]),
    ("xterm", &["-e"]),
];

/// Run the script, report its exit code, then stay in an interactive shell
/// so the terminal window (and the output) doesn't vanish.
const RUN_AND_HOLD: &str = r#""$@"; printf '\n[exit %s]\n' "$?"; exec "${SHELL:-sh}""#;

#[tauri::command]
fn run_in_terminal(path: String, dialect: String, env: Vec<(String, String)>) -> Result<(), String> {
    let interpreter = match dialect.as_str() {
        "sh" | "bash" | "zsh" => dialect.as_str(),
        other => return Err(format!("unknown dialect: {other}")),
    };
    let dir = Path::new(&path)
        .parent()
        .filter(|d| !d.as_os_str().is_empty())
        .unwrap_or(Path::new("."));

    // The variables ride inside the command (`env K=V … bash script`) rather
    // than on the terminal process: single-instance terminals hand the
    // command to an already-running server that never sees our environment.
    let mut command: Vec<String> = Vec::new();
    if !env.is_empty() {
        command.push("env".into());
        for (key, value) in &env {
            if key.is_empty() || key.contains('=') {
                return Err(format!("invalid variable name: {key:?}"));
            }
            command.push(format!("{key}={value}"));
        }
    }
    command.push(interpreter.into());
    command.push(path.clone());

    let from_env = std::env::var("TERMINAL").ok().filter(|t| !t.is_empty());
    let candidates = TERMINALS[..1]
        .iter()
        .map(|(bin, flag)| (bin.to_string(), *flag))
        .chain(from_env.map(|t| (t, &["-e"][..])))
        .chain(TERMINALS[1..].iter().map(|(bin, flag)| (bin.to_string(), *flag)));

    for (bin, flag) in candidates {
        let spawned = Command::new(&bin)
            .args(flag)
            .args(["sh", "-c", RUN_AND_HOLD, "sh"])
            .args(&command)
            .current_dir(dir)
            .stdin(Stdio::null())
            .spawn();
        match spawned {
            Ok(mut child) => {
                // Reap it when the terminal closes so it doesn't linger as a zombie.
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok(());
            }
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("{bin}: {e}")),
        }
    }
    Err("No terminal emulator found. Install one, or set $TERMINAL.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .with_updater()
        .plugin(tauri_plugin_cli::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            read_file,
            write_file,
            remove_file,
            load_state,
            save_state,
            dev_test_file,
            lint,
            run_in_terminal,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_zsh_syntax_errors() {
        let f = zsh_findings("/dev/stdin:5: parse error near `\\n'\nnoise\n");
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].line, 5);
        assert_eq!(f[0].message, "parse error near `\\n'");
    }
}
