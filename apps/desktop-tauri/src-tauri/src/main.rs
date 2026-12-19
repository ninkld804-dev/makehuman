#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> std::process::ExitCode {
    match wasdengine_desktop_tauri::run() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("dsh desktop: {e}");
            std::process::ExitCode::FAILURE
        }
    }
}
