//! The `dsh-app` custom protocol: shell documents, the Web frontend bundle, and the authenticated Host proxy.
//!
//! Mirrors `protocol.handle` in `apps/desktop/src/main.ts` and `forwardWebRequest`/`serveWebDocument` in
//! `apps/desktop/src/web-document.ts`.
//!
//! No CSP is applied to `dsh-app://app` (Electron sets none; `tauri.conf.json` `csp` is null), so the Host's own
//! `content-security-policy` response headers are relayed unchanged.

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

/// Join `pathname` onto `root` lexically; `None` when it escapes `root`. Symlinks are not resolved: those
/// inside `root` are trusted packaged assets.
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

/// Insert [`BOOT`] after the first `<head>` start tag (attributes allowed, case-insensitive) without decoding
/// the document; `None` when the document has no `<head>` tag.
fn inject_boot(html: &[u8]) -> Option<Vec<u8>> {
    let mut from = 0;
    while let Some(offset) = html[from..].windows(5).position(|w| w.eq_ignore_ascii_case(b"<head")) {
        let start = from + offset;
        let after = start + 5;
        if matches!(html.get(after), Some(b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r' | 0x0c)) {
            let end = after + html[after..].iter().position(|&b| b == b'>')? + 1;
            let mut out = Vec::with_capacity(html.len() + BOOT.len());
            out.extend_from_slice(&html[..end]);
            out.extend_from_slice(BOOT.as_bytes());
            out.extend_from_slice(&html[end..]);
            return Some(out);
        }
        from = after;
    }
    None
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
        match inject_boot(&body) { Some(body) => body, None => return status(500) }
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

/// Map an absolute `location` on the Host's origin to the same path on `dsh-app://app`; `None` leaves it as is.
fn rewrite_location(location: &str, host_url: &str) -> Option<String> {
    let host = url::Url::parse(host_url).ok()?;
    let parsed = url::Url::parse(location).ok()?;
    if parsed.origin() != host.origin() { return None; }
    let query = parsed.query().map(|q| format!("?{q}")).unwrap_or_default();
    let fragment = parsed.fragment().map(|f| format!("#{f}")).unwrap_or_default();
    Some(format!("dsh-app://app{}{query}{fragment}", parsed.path()))
}

/// Forward `request` to the Host with its credential cookie and return the Host's response without
/// connection-level headers. A Host connection failure answers 502. A request without `Origin` is
/// forwarded and a foreign `Origin` answers 403, as `forwardWebRequest` does.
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
        if WITHHELD_RESPONSE_HEADERS.contains(&name.as_str()) { continue; }
        if name == http::header::LOCATION {
            // Electron relays `location` unchanged; here a redirect to the raw Host origin would leave the application origin.
            match value.to_str().ok().and_then(|v| rewrite_location(v, &host.url)) {
                Some(rewritten) => out = out.header(name, rewritten),
                None => out = out.header(name, value),
            }
            continue;
        }
        out = out.header(name, value);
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

    fn dist() -> tempfile::TempDir { tempfile::tempdir().unwrap() }

    #[test]
    fn static_serving() {
        let d = dist();
        std::fs::create_dir_all(d.path().join("assets")).unwrap();
        std::fs::File::create(d.path().join("index.html")).unwrap().write_all(b"<html><head></head></html>").unwrap();
        std::fs::File::create(d.path().join("assets/a.css")).unwrap().write_all(b"a{}").unwrap();
        let g = http::Method::GET;
        let r = serve_static(&g, "/", d.path());
        assert_eq!(r.status(), 200);
        assert!(String::from_utf8(r.body().clone()).unwrap().contains("<head><script>globalThis.__DSH_BOOT_READY__"));
        let r = serve_static(&g, "/assets/a.css", d.path());
        assert_eq!((r.status().as_u16(), r.headers()["content-type"].to_str().unwrap()), (200, "text/css; charset=utf-8"));
        assert_eq!(serve_static(&g, "/assets/missing.js", d.path()).status(), 404);
        assert_eq!(serve_static(&g, "/../etc/passwd", d.path()).status(), 403);
        assert_eq!(serve_static(&g, "/assets/%2e%2e/%2e%2e/x", d.path()).status(), 403);
        assert_eq!(serve_static(&g, "/%ff", d.path()).status(), 400);
        assert_eq!(serve_static(&http::Method::POST, "/", d.path()).status(), 405);
        let r = serve_static(&http::Method::HEAD, "/assets/a.css", d.path());
        assert!(r.status() == 200 && r.body().is_empty());
    }

    fn config(dir: &tempfile::TempDir, host: Option<HostTarget>) -> ProtocolConfig {
        std::fs::write(dir.path().join("index.html"), "<head>").unwrap();
        let root = dir.path().to_path_buf();
        ProtocolConfig {
            web_dist: root.clone(), renderer_dir: root.clone(), welcome_dir: root,
            host: Arc::new(RwLock::new(host)),
            client: reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).build().unwrap(),
        }
    }

    fn req(uri: &str) -> http::Request<Vec<u8>> { http::Request::builder().uri(uri).body(Vec::new()).unwrap() }

    #[tokio::test]
    async fn handle_503_static_404() {
        let dir = dist();
        let c = config(&dir, None);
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
        let dir = dist();
        let c = config(&dir, Some(HostTarget { url: format!("http://127.0.0.1:{port}/"), cookie: "dsh-desktop-session=s3cret".into() }));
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

    /// One-shot Host stub: answers the first request with `respond(port)` and returns the request text.
    async fn host_stub(respond: impl FnOnce(u16) -> String + Send + 'static) -> (u16, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let mut seen = Vec::new();
            let mut buf = [0u8; 4096];
            loop {
                let n = s.read(&mut buf).await.unwrap();
                seen.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&seen).to_lowercase();
                if let Some(end) = text.find("\r\n\r\n") {
                    let wanted = text.lines().find_map(|l| l.strip_prefix("content-length: "))
                        .and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
                    if seen.len() >= end + 4 + wanted { break; }
                }
                if n == 0 { break; }
            }
            s.write_all(respond(port).as_bytes()).await.unwrap();
            String::from_utf8_lossy(&seen).into_owned()
        });
        (port, task)
    }

    fn target(port: u16) -> HostTarget {
        HostTarget { url: format!("http://127.0.0.1:{port}/"), cookie: "dsh-desktop-session=s3cret".into() }
    }

    fn app_request(method: &str, uri: &str, origin: Option<&str>, body: &[u8]) -> http::Request<Vec<u8>> {
        let mut builder = http::Request::builder().method(method).uri(uri);
        if let Some(origin) = origin { builder = builder.header("origin", origin); }
        builder.body(body.to_vec()).unwrap()
    }

    #[tokio::test]
    async fn redirect_to_host_origin_is_rewritten() {
        let (port, server) = host_stub(|port| format!(
            "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/login?next=%2F\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")).await;
        let dir = dist();
        let c = config(&dir, Some(target(port)));
        let r = handle(&c, app_request("GET", "dsh-app://app/api/x", Some("dsh-app://app"), b"")).await;
        assert_eq!(r.status(), 302);
        assert_eq!(r.headers()["location"], "dsh-app://app/login?next=%2F");
        server.await.unwrap();
    }

    #[test]
    fn location_rewriting_rules() {
        let host = "http://127.0.0.1:9/";
        assert_eq!(rewrite_location("http://127.0.0.1:9/a?b=1#c", host).as_deref(), Some("dsh-app://app/a?b=1#c"));
        assert_eq!(rewrite_location("/relative", host), None);
        assert_eq!(rewrite_location("https://other.example/x", host), None);
        assert_eq!(rewrite_location("http://127.0.0.1:10/x", host), None);
    }

    #[tokio::test]
    async fn missing_origin_is_forwarded_and_foreign_origin_refused() {
        let (port, server) = host_stub(|_| "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".into()).await;
        let dir = dist();
        let c = config(&dir, Some(target(port)));
        // Electron's `forwardWebRequest` rejects only a present, non-matching Origin.
        let r = handle(&c, app_request("POST", "dsh-app://app/api/x", None, b"{}")).await;
        assert_eq!(r.status(), 204);
        let seen = server.await.unwrap();
        assert!(seen.starts_with("POST /api/x "), "{seen}");
        let r = handle(&c, app_request("POST", "dsh-app://app/api/x", Some("https://evil.example"), b"{}")).await;
        assert_eq!(r.status(), 403);
    }

    #[tokio::test]
    async fn post_body_is_proxied() {
        let (port, server) = host_stub(|_| "HTTP/1.1 201 Created\r\nContent-Length: 3\r\nConnection: close\r\n\r\nnew".into()).await;
        let dir = dist();
        let c = config(&dir, Some(target(port)));
        let r = handle(&c, app_request("POST", "dsh-app://app/api/items", Some("dsh-app://app"), br#"{"a":1}"#)).await;
        assert_eq!((r.status().as_u16(), r.body().as_slice()), (201, b"new".as_slice()));
        let seen = server.await.unwrap();
        assert!(seen.starts_with("POST /api/items ") && seen.ends_with(r#"{"a":1}"#), "{seen}");
    }

    #[tokio::test]
    async fn head_is_proxied_without_body() {
        let (port, server) = host_stub(|_| "HTTP/1.1 200 OK\r\nX-Keep: y\r\nContent-Length: 5\r\nConnection: close\r\n\r\n".into()).await;
        let dir = dist();
        let c = config(&dir, Some(target(port)));
        let r = handle(&c, app_request("HEAD", "dsh-app://app/api/x", Some("dsh-app://app"), b"")).await;
        assert_eq!(r.status(), 200);
        assert_eq!(r.headers()["x-keep"], "y");
        assert!(r.body().is_empty());
        assert!(server.await.unwrap().starts_with("HEAD /api/x "));
    }

    #[test]
    fn boot_injection_handles_attributes_and_non_utf8() {
        let injected = inject_boot(b"<!doctype html><HEAD lang=\"en\"><title>\xff</title></HEAD>").unwrap();
        let mut expected = b"<!doctype html><HEAD lang=\"en\">".to_vec();
        expected.extend_from_slice(BOOT.as_bytes());
        assert!(injected.starts_with(&expected));
        assert!(injected.contains(&0xff), "non-UTF-8 bytes are preserved");
        assert_eq!(inject_boot(b"<header></header>"), None);
    }
}
