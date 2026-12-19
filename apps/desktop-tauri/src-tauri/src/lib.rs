//! Tauri shell for the WASD Engine desktop Web UI.
//!
//! First slice of replacing `apps/desktop` (Electron): Host process, `dsh-app` protocol, main window,
//! external links, single instance, `wasdengine://` deep link, and clean Host shutdown.

#[cfg(not(unix))]
compile_error!("the Tauri shell Host IPC uses a Unix socketpair; the Windows named-pipe IPC port is not implemented");

#[cfg(unix)]
mod host;
mod host_protocol;
mod protocol;

#[cfg(unix)]
use host::{Host, HostConfig, HostNotice};
use protocol::{HostTarget, ProtocolConfig};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;

/// URL scheme registered for deep links (`WASDENGINE_DESKTOP_BRAND.urlScheme`).
const URL_SCHEME: &str = "wasdengine";
const MAIN_WINDOW: &str = "main";

/// Runtime paths, read from the environment until packaging supplies them. Missing required values fail at startup.
struct Paths {
    host: HostConfig,
    web_dist: PathBuf,
    renderer_dir: PathBuf,
    welcome_dir: PathBuf,
}

fn required_env(name: &str) -> Result<PathBuf, String> {
    match std::env::var_os(name) {
        Some(v) if !v.is_empty() => Ok(PathBuf::from(v)),
        _ => Err(format!("{name} must be set")),
    }
}

fn read_paths() -> Result<Paths, String> {
    let runtime_dir = required_env("DSH_TAURI_RUNTIME_DIR")?;
    let project_dir = required_env("DSH_TAURI_PROJECT_DIR")?;
    let shell_dir = required_env("DSH_TAURI_SHELL_DIR")?;
    let web_dist = std::env::var_os("DSH_TAURI_WEB_DIST").map(PathBuf::from)
        .unwrap_or_else(|| runtime_dir.join("node_modules/@deepseek-ai/dsh-web-frontend/dist"));
    Ok(Paths {
        host: HostConfig {
            node: std::env::var_os("DSH_TAURI_NODE").map(PathBuf::from).unwrap_or_else(|| "node".into()),
            runtime_dir,
            project_dir,
            primary_runtime: std::env::var("DSH_TAURI_PRIMARY_RUNTIME").unwrap_or_default(),
        },
        web_dist,
        renderer_dir: shell_dir.join("renderer"),
        welcome_dir: shell_dir.join("lib/welcome"),
    })
}

/// Shell state shared with the quit handler.
struct Shell {
    host: Arc<RwLock<Option<HostTarget>>>,
    process: Mutex<Option<Arc<Host>>>,
}

/// Lock a mutex that a panicked holder may have poisoned; the guarded state stays valid for these uses.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> { mutex.lock().unwrap_or_else(PoisonError::into_inner) }

/// Replace the shared Host target; tolerates a poisoned lock.
fn set_host(host: &RwLock<Option<HostTarget>>, target: Option<HostTarget>) {
    *host.write().unwrap_or_else(PoisonError::into_inner) = target;
}

fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        if window.is_minimized().unwrap_or(false) { let _ = window.unminimize(); }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// `wasdengine://open` focuses the window; other links are ignored until the Web page can take them.
fn handle_deep_link(app: &AppHandle, url: &str) {
    if url == format!("{URL_SCHEME}://open") || url == format!("{URL_SCHEME}://open/") { focus_main_window(app); }
}

fn is_application_url(url: &url::Url) -> bool {
    url.scheme() == "dsh-app" || url.host_str() == Some("dsh-app.localhost")
}

fn open_external(app: &AppHandle, url: &url::Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// Open the main window on the application document; called once the Host is ready, as `enterWorkspace`
/// navigates only after the backend started in `apps/desktop/src/main.ts`.
fn create_main_window(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let url = "dsh-app://app/".parse().map_err(|e: url::ParseError| tauri::Error::Anyhow(e.into()))?;
        return window.navigate(url);
    }
    let nav_app = app.clone();
    let new_app = app.clone();
    let builder = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::External("dsh-app://app/".parse().map_err(|e: url::ParseError| tauri::Error::Anyhow(e.into()))?))
        .title("WASD Engine")
        .inner_size(1280.0, 820.0)
        .min_inner_size(520.0, 600.0)
        // Navigation stays in the application origin; every other http(s) URL opens in the OS browser.
        .on_navigation(move |url| {
            if is_application_url(url) { return true; }
            open_external(&nav_app, url);
            false
        })
        // Pages never open new windows; http(s) targets go to the OS browser.
        .on_new_window(move |url, _features| {
            open_external(&new_app, &url);
            NewWindowResponse::Deny
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 18.0));
    builder.build()?;
    Ok(())
}

/// Run the application; returns an error when startup configuration or the Tauri build fails.
pub fn run() -> Result<(), String> {
    let paths = read_paths()?;
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build()
        .map_err(|e| format!("HTTP client could not be built: {e}"))?;
    let host_target: Arc<RwLock<Option<HostTarget>>> = Arc::new(RwLock::new(None));
    let protocol_config = Arc::new(ProtocolConfig {
        web_dist: paths.web_dist,
        renderer_dir: paths.renderer_dir,
        welcome_dir: paths.welcome_dir,
        host: host_target.clone(),
        client,
    });
    let host_config = paths.host;
    let shell_host = host_target.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // The deep-link plugin (`deep-link` feature of single-instance) forwards a second launch's
            // `wasdengine://` argument; this handler only focuses the window.
            focus_main_window(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol("dsh-app", move |_ctx, request, responder| {
            let config = protocol_config.clone();
            tauri::async_runtime::spawn(async move { responder.respond(protocol::handle(&config, request).await); });
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            app.manage(Shell { host: shell_host, process: Mutex::new(None) });
            // Only installed apps (or an explicit dev flag) register as the scheme handler.
            if !cfg!(debug_assertions) || std::env::var("DSH_DESKTOP_DEV_APP").as_deref() == Ok("1") {
                if let Err(e) = app.deep_link().register(URL_SCHEME) { eprintln!("dsh desktop: deep link registration failed: {e}"); }
            }
            let link_app = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() { handle_deep_link(&link_app, url.as_str()); }
            });

            let (process, mut notices) = host::spawn(&host_config)?;
            let process = Arc::new(process);
            *lock(&app.state::<Shell>().process) = Some(process);
            tauri::async_runtime::spawn(async move {
                while let Some(notice) = notices.recv().await {
                    match notice {
                        HostNotice::Ready { target } => {
                            set_host(&handle.state::<Shell>().host, Some(target));
                            if let Err(e) = create_main_window(&handle) {
                                eprintln!("dsh desktop: main window failed: {e}");
                                handle.exit(1);
                                return;
                            }
                        }
                        HostNotice::Failed(message) => {
                            eprintln!("dsh desktop: {message}");
                            set_host(&handle.state::<Shell>().host, None);
                            handle.exit(1);
                            return;
                        }
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .map_err(|e| format!("failed to build the Tauri application: {e}"))?;

    let mut stopping = false;
    app.run(move |handle, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            if stopping { return; }
            let process = lock(&handle.state::<Shell>().process).take();
            let Some(process) = process else { return };
            // Hold the exit until the Host has torn down its tasks.
            api.prevent_exit();
            stopping = true;
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = process.stop().await { eprintln!("dsh desktop: {e}"); }
                handle.exit(code.unwrap_or(0));
            });
        }
    });
    Ok(())
}
