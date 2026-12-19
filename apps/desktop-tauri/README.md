# desktop-tauri

Tauri v2 shell for the WASD Engine Web UI, built beside `apps/desktop` (Electron). First slice: Host process over Node IPC, `dsh-app` protocol, main window, external links, single instance, `wasdengine://` deep link, clean Host shutdown. Unix only.

Required environment: `DSH_TAURI_RUNTIME_DIR`, `DSH_TAURI_PROJECT_DIR`, `DSH_TAURI_SHELL_DIR` (contains `renderer/` and `lib/welcome/`). Optional: `DSH_TAURI_NODE`, `DSH_TAURI_PRIMARY_RUNTIME`, `DSH_TAURI_WEB_DIST`.

```sh
cd src-tauri && cargo test && cargo build --release
```
