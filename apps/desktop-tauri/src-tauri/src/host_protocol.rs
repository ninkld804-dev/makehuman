//! Host lifecycle messages received over the Node IPC channel.
//!
//! Mirrors `apps/desktop/src/host-process.ts` `isDesktopHostEvent` and `isOwnedHostUrl`
//! (lifecycle protocol generation 5, `host-protocol.ts`).

use serde_json::Value;
use url::Url;

/// Message types the Electron shell accepts and routes to features this shell does not yet implement.
const UNHANDLED_TYPES: &[&str] = &[
    "platform-session",
    "update-tasks",
    "file-drag-resource",
    "quit-inspection",
    "idle-inspection",
    "plugin-operation",
];

/// A validated Host message.
#[derive(Debug, PartialEq)]
pub enum HostEvent {
    /// The Host started and announced its run id; the shell answers with the authentication secret.
    Starting { run_id: String },
    /// The Host acknowledged a requested shutdown.
    ShutdownComplete,
    /// The Host serves the Web application at `url`.
    Ready { url: String, injections: Vec<Value> },
    /// The Host failed to start or run.
    Fatal { message: String, diagnostic: Option<String> },
    /// A valid message type whose feature is not implemented in this shell.
    Unhandled(String),
}

/// True when `value` is the Host's own loopback origin: http(s), `127.0.0.1`, no credentials,
/// path `/`, no query, no fragment.
pub fn is_owned_host_url(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else { return false };
    (url.scheme() == "http" || url.scheme() == "https")
        && url.host_str() == Some("127.0.0.1")
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
}

/// Whether `value` is a canonical 8-4-4-4-12 hex UUID with version 1-8 and an RFC variant (or nil/max), as zod's `z.uuid()`.
fn is_uuid(value: &str) -> bool {
    let groups: Vec<&str> = value.split('-').collect();
    if groups.iter().map(|g| g.len()).collect::<Vec<_>>() != [8, 4, 4, 4, 12]
        || !value.bytes().all(|b| b == b'-' || b.is_ascii_hexdigit()) { return false; }
    let lower = value.to_ascii_lowercase();
    if lower == "00000000-0000-0000-0000-000000000000" || lower == "ffffffff-ffff-ffff-ffff-ffffffffffff" { return true; }
    let version = groups[2].as_bytes()[0];
    let variant = groups[3].as_bytes()[0].to_ascii_lowercase();
    (b'1'..=b'8').contains(&version) && matches!(variant, b'8' | b'9' | b'a' | b'b')
}

/// Parse and validate one newline-delimited JSON IPC line.
///
/// Returns an error for malformed JSON, a missing or unknown `type`, or fields that fail the same checks
/// as the Electron shell; callers treat an error as an invalid Host and terminate it.
pub fn parse_host_message(line: &str) -> Result<HostEvent, String> {
    let message: Value = serde_json::from_str(line).map_err(|e| format!("invalid JSON: {e}"))?;
    let kind = message.get("type").and_then(Value::as_str).ok_or("message has no type")?;
    match kind {
        "starting" => {
            let run_id = message.get("runId").and_then(Value::as_str).ok_or("starting: runId must be text")?;
            if !is_uuid(run_id) { return Err("starting: runId must be a UUID".into()); }
            Ok(HostEvent::Starting { run_id: run_id.to_string() })
        }
        "shutdown-complete" => Ok(HostEvent::ShutdownComplete),
        "ready" => {
            let url = message.get("url").and_then(Value::as_str).filter(|u| is_owned_host_url(u));
            let url = url.ok_or("ready: url must be the Host's own http://127.0.0.1 origin")?;
            let injections = match message.get("injections") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(items)) => items.clone(),
                Some(_) => return Err("ready: injections must be an array".into()),
            };
            Ok(HostEvent::Ready { url: url.to_string(), injections })
        }
        "fatal" => {
            let text = message.get("message").and_then(Value::as_str).ok_or("fatal: message must be text")?;
            let diagnostic = match message.get("diagnostic") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.clone()),
                Some(_) => return Err("fatal: diagnostic must be text".into()),
            };
            Ok(HostEvent::Fatal { message: text.to_string(), diagnostic })
        }
        other if UNHANDLED_TYPES.contains(&other) => Ok(HostEvent::Unhandled(other.to_string())),
        other => Err(format!("unknown message type {other:?}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn owned_url_accepts_loopback_root_only() {
        assert!(is_owned_host_url("http://127.0.0.1:4321/"));
        assert!(is_owned_host_url("https://127.0.0.1/"));
        for bad in [
            "http://localhost:1/", "http://127.0.0.1:1/x", "http://127.0.0.1:1/?q=1", "http://127.0.0.1:1/#h",
            "http://u:p@127.0.0.1:1/", "ftp://127.0.0.1/", "not a url", "http://127.0.0.2/", "http://[::1]:1/",
        ] {
            assert!(!is_owned_host_url(bad), "{bad}");
        }
    }

    #[test]
    fn parses_ready_with_injections() {
        let ev = parse_host_message(r#"{"type":"ready","url":"http://127.0.0.1:9/","injections":[{"a":1}]}"#).unwrap();
        assert_eq!(ev, HostEvent::Ready { url: "http://127.0.0.1:9/".into(), injections: vec![serde_json::json!({"a":1})] });
        let ev = parse_host_message(r#"{"type":"ready","url":"http://127.0.0.1:9/"}"#).unwrap();
        assert_eq!(ev, HostEvent::Ready { url: "http://127.0.0.1:9/".into(), injections: vec![] });
    }

    #[test]
    fn rejects_bad_ready() {
        assert!(parse_host_message(r#"{"type":"ready","url":"http://evil.example/"}"#).is_err());
        assert!(parse_host_message(r#"{"type":"ready"}"#).is_err());
        assert!(parse_host_message(r#"{"type":"ready","url":"http://127.0.0.1:9/","injections":3}"#).is_err());
    }

    #[test]
    fn parses_fatal() {
        let ev = parse_host_message(r#"{"type":"fatal","message":"boom","diagnostic":"stack"}"#).unwrap();
        assert_eq!(ev, HostEvent::Fatal { message: "boom".into(), diagnostic: Some("stack".into()) });
        assert!(parse_host_message(r#"{"type":"fatal","message":1}"#).is_err());
        assert!(parse_host_message(r#"{"type":"fatal","message":"x","diagnostic":2}"#).is_err());
    }

    #[test]
    fn starting_requires_uuid() {
        let id = "2f4b7e1c-0a8d-4c1e-9f7b-3a5d6c8e9f01";
        assert_eq!(parse_host_message(&format!(r#"{{"type":"starting","runId":"{id}"}}"#)).unwrap(), HostEvent::Starting { run_id: id.into() });
        assert!(parse_host_message(r#"{"type":"starting","runId":"nope"}"#).is_err());
    }

    #[test]
    fn lifecycle_misc() {
        assert_eq!(parse_host_message(r#"{"type":"shutdown-complete"}"#).unwrap(), HostEvent::ShutdownComplete);
        assert_eq!(parse_host_message(r#"{"type":"platform-session","session":null}"#).unwrap(), HostEvent::Unhandled("platform-session".into()));
        assert!(parse_host_message(r#"{"type":"mystery"}"#).is_err());
        assert!(parse_host_message("{").is_err());
        assert!(parse_host_message("[]").is_err());
    }
}
