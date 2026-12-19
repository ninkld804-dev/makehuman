//! The `dsh-app` custom protocol: shell documents, the Web frontend bundle, and the authenticated Host proxy.
//!
//! Mirrors `protocol.handle` in `apps/desktop/src/main.ts` and `apps/desktop/src/web-document.ts`.

use percent_encoding::percent_decode_str;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, RwLock};

/// Script injected after `<head>` of the index document; the Web page awaits it for Host injections.
const BOOT: &str = "<script>globalThis.__DSH_BOOT_READY__ = Promise.withResolvers()</script>";

/// Origins the Web page may send as `Origin` to the proxy (`dsh-app://app`; Windows/Android serve custom schemes over http).
const APP_ORIGINS: &[&str] = &["dsh-app://app", "http://dsh-app.localhost", "https://dsh-app.localhost"];

/// Response headers not relayed to the page: `set-cookie` would expose the Host credential, the rest are connection-level.
const WITHHELD_RESPONSE_HEADERS: &[&str] = &[
    "set-cookie", "content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive", "te",
    "trailer", "upgrade", "proxy-authenticate", "proxy-authorization",
];

/// Request headers replaced or dropped before forwarding to the Host.
const DROPPED_REQUEST_HEADERS: &[&str] = &["host", "origin", "cookie", "sec-fetch-site", "content-length"];

/// Where a request to the protocol is served from.
#[derive(Debug, PartialEq)]
pub enum Route {
    /// Shell-owned document under `renderer/` (or `lib/welcome/` for the design stylesheet).
    Shell { welcome: bool },
    /// Packaged Web frontend `dist`.
    Static,
    /// Forwarded to the Host.
    Proxy,
    /// Host not ready.
    Unavailable,
    /// Unknown protocol host.
    NotFound,
}

/// Choose the route for `hostname` and `pathname`; `host_ready` is whether the Host has announced readiness.
pub fn route(hostname: &str, pathname: &str, host_ready: bool) -> Route {
    match hostname {
        "shell" => Route::Shell { welcome: pathname == "/design-platform.css" },
        "app" => {
            let is_static = pathname == "/" || pathname == "/index.html" || pathname.starts_with("/assets/")
                || pathname == "/favicon.svg" || pathname == "/manifest.webmanifest";
            if is_static { Route::Static } else if host_ready { Route::Proxy } else { Route::Unavailable }
        }
        _ => Route::NotFound,
    }
}

/// Content type by extension, matching the Electron shell's table.
fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|e| format!(".{e}")).as_deref() {
        Some(".html") => "text/html; charset=utf-8",
        Some(".js") => "text/javascript; charset=utf-8",
        Some(".css") => "text/css; charset=utf-8",
        Some(".svg") => "image/svg+xml",
        Some(".json") => "application/json",
        Some(".woff2") => "font/woff2",
        Some(".png") => "image/png",
        Some(".ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}

/// A status-only response.
pub fn status(code: u16) -> http::Response<Vec<u8>> {
    http::Response::builder().status(code).body(Vec::new()).expect("static response")
}

/// Join `pathname` onto `root` lexically; `None` when it escapes `root`.
fn resolve_under(root: &Path, pathname: &str) -> Option<PathBuf> {
    let relative = if pathname == "/" { "/index.html" } else { pathname };
    let mut out = PathBuf::from(root);
    let mut depth = 0usize;
    for component in Path::new(relative.trim_start_matches('/')).components() {
        match component {
            Component::Normal(part) => { out.push(part); depth += 1; }
            Component::ParentDir => { if depth == 0 { return None; } out.pop(); depth -= 1; }
            Component::CurDir => {}
            Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(out)
}

/// Serve an application-owned static asset from `root`; the index waits for asynchronous Host injections.
pub fn serve_static(method: &http::Method, pathname: &str, root: &Path) -> http::Response<Vec<u8>> {
    if method != http::Method::GET && method != http::Method::HEAD { return status(405); }
    let Ok(decoded) = percent_decode_str(pathname).decode_utf8() else { return status(400) };
    let Some(target) = resolve_under(root, &decoded) else { return status(403) };
    let body = match std::fs::read(&target) {
        Ok(body) => body,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return status(404),
        Err(_) => return status(500),
    };
    let is_index = decoded == "/" || decoded == "/index.html";
    let body = if is_index {
        String::from_utf8_lossy(&body).replacen("<head>", &format!("<head>{BOOT}"), 1).into_bytes()
    } else { body };
    let body = if method == http::Method::HEAD { Vec::new() } else { body };
    http::Response::builder().status(200).header("content-type", mime(&target)).body(body).expect("static response")
}

/// A Host that accepts proxied requests: its origin and the credential cookie.
#[derive(Clone, Debug)]
pub struct HostTarget {
    pub url: String,
    pub cookie: String,
}

/// Paths and shared Host readiness consumed by the protocol handler.
pub struct ProtocolConfig {
    pub web_dist: PathBuf,
    pub renderer_dir: PathBuf,
    pub welcome_dir: PathBuf,
    pub host: Arc<RwLock<Option<HostTarget>>>,
    pub client: reqwest::Client,
}

/// Handle one protocol request.
pub async fn handle(config: &ProtocolConfig, request: http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    let uri = request.uri();
    let hostname = uri.host().unwrap_or("");
    let pathname = uri.path();
    let target = config.host.read().expect("host lock").clone();
    match route(hostname, pathname, target.is_some()) {
        Route::Shell { welcome } => {
            serve_static(request.method(), pathname, if welcome { &config.welcome_dir } else { &config.renderer_dir })
        }
        Route::Static => serve_static(request.method(), pathname, &config.web_dist),
        Route::Unavailable => status(503),
        Route::NotFound => status(404),
        Route::Proxy => match target {
            Some(host) => forward(&config.client, request, &host).await,
            None => status(503),
        },
    }
}

/// Forward `request` to the Host with its credential cookie and return the Host's response without
/// connection-level headers. A Host connection failure answers 502.
async fn forward(client: &reqwest::Client, request: http::Request<Vec<u8>>, host: &HostTarget) -> http::Response<Vec<u8>> {
    if let Some(origin) = request.headers().get("origin") {
        if !origin.to_str().map(|o| APP_ORIGINS.contains(&o)).unwrap_or(false) { return status(403); }
    }
    let mut target = match url::Url::parse(&host.url) { Ok(u) => u, Err(_) => return status(502) };
    target.set_path(request.uri().path());
    target.set_query(request.uri().query());
    let mut builder = client.request(request.method().clone(), target);
    for (name, value) in request.headers() {
        if !DROPPED_REQUEST_HEADERS.contains(&name.as_str()) { builder = builder.header(name, value); }
    }
    builder = builder.header("cookie", &host.cookie).body(request.body().clone());
    let response = match builder.send().await { Ok(r) => r, Err(_) => return status(502) };
    let path = request.uri().path().to_string();
    let mut out = http::Response::builder().status(response.status());
    for (name, value) in response.headers() {
        if !WITHHELD_RESPONSE_HEADERS.contains(&name.as_str()) { out = out.header(name, value); }
    }
    if path.starts_with("/plugins/") { out = out.header("cache-control", "no-store"); }
    // The body is buffered: Tauri custom protocol responses are not streamed.
    let body = match response.bytes().await { Ok(b) => b.to_vec(), Err(_) => return status(502) };
    out.body(body).unwrap_or_else(|_| status(502))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn routes_shell() {
        assert_eq!(route("shell", "/x.js", false), Route::Shell { welcome: false });
        assert_eq!(route("shell", "/design-platform.css", false), Route::Shell { welcome: true });
    }

    #[test]
    fn routes_static_proxy_503() {
        for p in ["/", "/index.html", "/assets/a.js", "/favicon.svg", "/manifest.webmanifest"] {
            assert_eq!(route("app", p, false), Route::Static, "{p}");
            assert_eq!(route("app", p, true), Route::Static, "{p}");
        }
        assert_eq!(route("app", "/api/x", true), Route::Proxy);
        assert_eq!(route("app", "/api/x", false), Route::Unavailable);
        assert_eq!(route("app", "/assetsx", true), Route::Proxy);
        assert_eq!(route("other", "/", true), Route::NotFound);
    }

    fn dist() -> tempdir::T { tempdir::T::new() }
    mod tempdir {
        pub struct T(pub std::path::PathBuf);
        impl T {
            pub fn new() -> T {
                let p = std::env::temp_dir().join(format!("dsh-tauri-{}", uuid::Uuid::new_v4()));
                std::fs::create_dir_all(&p).unwrap();
                T(p)
            }
        }
        impl Drop for T { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }
    }

    #[test]
    fn static_serving() {
        let d = dist();
        std::fs::create_dir_all(d.0.join("assets")).unwrap();
        std::fs::File::create(d.0.join("index.html")).unwrap().write_all(b"<html><head></head></html>").unwrap();
        std::fs::File::create(d.0.join("assets/a.css")).unwrap().write_all(b"a{}").unwrap();
        let g = http::Method::GET;
        let r = serve_static(&g, "/", &d.0);
        assert_eq!(r.status(), 200);
        assert!(String::from_utf8(r.body().clone()).unwrap().contains("<head><script>globalThis.__DSH_BOOT_READY__"));
        let r = serve_static(&g, "/assets/a.css", &d.0);
        assert_eq!((r.status().as_u16(), r.headers()["content-type"].to_str().unwrap()), (200, "text/css; charset=utf-8"));
        assert_eq!(serve_static(&g, "/assets/missing.js", &d.0).status(), 404);
        assert_eq!(serve_static(&g, "/../etc/passwd", &d.0).status(), 403);
        assert_eq!(serve_static(&g, "/assets/%2e%2e/%2e%2e/x", &d.0).status(), 403);
        assert_eq!(serve_static(&g, "/%ff", &d.0).status(), 400);
        assert_eq!(serve_static(&http::Method::POST, "/", &d.0).status(), 405);
        let r = serve_static(&http::Method::HEAD, "/assets/a.css", &d.0);
        assert!(r.status() == 200 && r.body().is_empty());
    }

    fn config(host: Option<HostTarget>) -> ProtocolConfig {
        let d = dist();
        std::fs::write(d.0.join("index.html"), "<head>").unwrap();
        let root = d.0.clone();
        std::mem::forget(d);
        ProtocolConfig {
            web_dist: root.clone(), renderer_dir: root.clone(), welcome_dir: root,
            host: Arc::new(RwLock::new(host)), client: reqwest::Client::new(),
        }
    }

    fn req(uri: &str) -> http::Request<Vec<u8>> { http::Request::builder().uri(uri).body(Vec::new()).unwrap() }

    #[tokio::test]
    async fn handle_503_static_404() {
        let c = config(None);
        assert_eq!(handle(&c, req("dsh-app://app/api/session")).await.status(), 503);
        assert_eq!(handle(&c, req("dsh-app://app/")).await.status(), 200);
        assert_eq!(handle(&c, req("dsh-app://nope/")).await.status(), 404);
        assert_eq!(handle(&c, req("dsh-app://shell/index.html")).await.status(), 200);
    }

    #[tokio::test]
    async fn handle_proxies_with_cookie_and_strips_headers() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = vec![0u8; 4096];
            let n = s.read(&mut buf).await.unwrap();
            s.write_all(b"HTTP/1.1 200 OK\r\nSet-Cookie: x=1\r\nX-Keep: y\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok").await.unwrap();
            String::from_utf8_lossy(&buf[..n]).to_lowercase()
        });
        let c = config(Some(HostTarget { url: format!("http://127.0.0.1:{port}/"), cookie: "dsh-desktop-session=s3cret".into() }));
        let request = http::Request::builder().uri("dsh-app://app/api/x?q=1")
            .header("origin", "dsh-app://app").header("cookie", "evil=1").body(Vec::new()).unwrap();
        let r = handle(&c, request).await;
        assert_eq!(r.status(), 200);
        assert_eq!(r.body(), b"ok");
        assert!(r.headers().get("set-cookie").is_none());
        assert_eq!(r.headers()["x-keep"], "y");
        let seen = server.await.unwrap();
        assert!(seen.starts_with("get /api/x?q=1 "), "{seen}");
        assert!(seen.contains("cookie: dsh-desktop-session=s3cret") && !seen.contains("evil=1"), "{seen}");
        // A foreign origin is refused before reaching the Host.
        let request = http::Request::builder().uri("dsh-app://app/api/x").header("origin", "https://evil.example").body(Vec::new()).unwrap();
        assert_eq!(handle(&c, request).await.status(), 403);
    }
}
