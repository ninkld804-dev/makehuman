//! The Node Host child process and its Node IPC channel.
//!
//! Mirrors `apps/desktop/src/host-process.ts` and `apps/desktop/src/parent-authentication.ts`.
//! Node's IPC channel is a bidirectional stream passed as file descriptor 3 (`NODE_CHANNEL_FD`) carrying
//! newline-delimited JSON (`NODE_CHANNEL_SERIALIZATION_MODE=json`). Unix only; Windows needs a named-pipe port.

#[cfg(not(unix))]
compile_error!("the Tauri shell Host IPC uses a Unix socketpair; the Windows named-pipe IPC port is not implemented");

use crate::host_protocol::{parse_host_message, HostEvent};
use crate::protocol::HostTarget;
use base64::Engine;
use rand::RngCore;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::PathBuf;
use std::process::Stdio;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, PoisonError};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::unix::OwnedWriteHalf;
use tokio::process::Command;
use tokio::sync::{mpsc, Mutex};

/// Most Host stderr kept for failure reports (`MAX_HOST_DIAGNOSTIC_CHARS`).
const MAX_HOST_DIAGNOSTIC_BYTES: usize = 64 * 1024;
/// Graceful shutdown wait before SIGTERM; mirrors `stop` in `apps/desktop/src/host-process.ts`.
const GRACEFUL_STOP_TIMEOUT: Duration = Duration::from_secs(10);
/// Wait after SIGTERM before SIGKILL; mirrors `stop` in `apps/desktop/src/host-process.ts`.
const TERM_STOP_TIMEOUT: Duration = Duration::from_secs(5);
/// Wait after SIGKILL before reporting failure; mirrors `stop` in `apps/desktop/src/host-process.ts`.
const KILL_STOP_TIMEOUT: Duration = Duration::from_secs(5);
/// Descriptor number Node expects the channel on; matches `NODE_CHANNEL_FD`.
const CHANNEL_FD: i32 = 3;

/// Launch configuration for one Host.
#[derive(Clone, Debug)]
pub struct HostConfig {
    /// Node executable.
    pub node: PathBuf,
    /// Immutable packages directory (Electron's `runtimeDir`).
    pub runtime_dir: PathBuf,
    /// Plugin profile and child working directory.
    pub project_dir: PathBuf,
    /// Primary runtime; empty asks the Host for the payload beside its runtime directory.
    pub primary_runtime: String,
}

/// What the Host reports to the shell.
#[derive(Debug)]
pub enum HostNotice {
    /// Ready: the Host URL and credential. Host `injections` need the preload bridge and are dropped for now.
    Ready { target: HostTarget },
    /// The Host failed (fatal message, invalid IPC, or process exit) outside a requested stop.
    Failed(String),
}

/// A running Host child.
pub struct Host {
    writer: Arc<Mutex<OwnedWriteHalf>>,
    stopping: Arc<AtomicBool>,
    signal_tx: mpsc::UnboundedSender<i32>,
    exited: tokio::sync::watch::Receiver<bool>,
}

/// Argument vector after the Node executable, as `host-process.ts` builds it.
pub fn host_args(config: &HostConfig) -> Vec<String> {
    let entry = config.runtime_dir.join("node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js");
    vec![
        "--expose-internals".into(),
        entry.to_string_lossy().into_owned(),
        config.runtime_dir.to_string_lossy().into_owned(),
        config.project_dir.to_string_lossy().into_owned(),
        config.primary_runtime.clone(),
    ]
}

fn socketpair() -> std::io::Result<(OwnedFd, OwnedFd)> {
    let mut fds = [0i32; 2];
    // SAFETY: `fds` is a valid two-element array; ownership of both descriptors moves into OwnedFd.
    unsafe {
        if libc::socketpair(libc::AF_UNIX, libc::SOCK_STREAM | libc::SOCK_CLOEXEC, 0, fds.as_mut_ptr()) != 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok((OwnedFd::from_raw_fd(fds[0]), OwnedFd::from_raw_fd(fds[1])))
    }
}

fn authentication_secret() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Spawn the Host and return it with a notice stream.
///
/// The Host sends `starting`; the shell answers once with the private `desktop-auth` secret; `ready` is
/// reported only after that delivery succeeded, together with the `dsh-desktop-session` cookie.
pub fn spawn(config: &HostConfig) -> Result<(Host, mpsc::UnboundedReceiver<HostNotice>), String> {
    let (parent_end, child_end) = socketpair().map_err(|e| format!("host IPC socketpair failed: {e}"))?;
    let child_fd = child_end.as_raw_fd();
    let mut command = Command::new(&config.node);
    command
        .args(host_args(config))
        .current_dir(&config.project_dir)
        .env("NODE_CHANNEL_FD", CHANNEL_FD.to_string())
        .env("NODE_CHANNEL_SERIALIZATION_MODE", "json")
        .stdin(Stdio::null())
        .stdout(Stdio::inherit())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // SAFETY: only async-signal-safe `dup2` and `fcntl` run between fork and exec.
    unsafe {
        command.as_std_mut().pre_exec(move || {
            if child_fd == CHANNEL_FD {
                // The socketpair end is close-on-exec; dup2 onto itself would keep that flag.
                let flags = libc::fcntl(child_fd, libc::F_GETFD);
                if flags < 0 || libc::fcntl(child_fd, libc::F_SETFD, flags & !libc::FD_CLOEXEC) < 0 {
                    return Err(std::io::Error::last_os_error());
                }
            } else if libc::dup2(child_fd, CHANNEL_FD) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let mut child = command.spawn().map_err(|e| format!("dsh desktop host failed to start ({}): {e}", config.node.display()))?;
    drop(child_end);
    let Some(pid) = child.id() else { return Err("dsh desktop host exited during startup".into()) };
    let pid = pid as i32;

    // Everything fallible after the spawn is here so a failure kills the child before any task exists.
    let stream = std::os::unix::net::UnixStream::from(parent_end);
    let stream = stream.set_nonblocking(true).and_then(|()| tokio::net::UnixStream::from_std(stream));
    let stream = match stream {
        Ok(stream) => stream,
        Err(e) => {
            let _ = child.start_kill();
            return Err(format!("host IPC channel setup failed: {e}"));
        }
    };
    let (read_half, write_half) = stream.into_split();
    let writer = Arc::new(Mutex::new(write_half));
    let (notice_tx, notice_rx) = mpsc::unbounded_channel();
    let (exit_tx, exit_rx) = tokio::sync::watch::channel(false);

    let stderr_tail = Arc::new(std::sync::Mutex::new(VecDeque::<u8>::new()));
    if let Some(mut stderr) = child.stderr.take() {
        let tail = stderr_tail.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut buf).await {
                if n == 0 { break; }
                let mut t = tail.lock().unwrap_or_else(PoisonError::into_inner);
                t.extend(&buf[..n]);
                while t.len() > MAX_HOST_DIAGNOSTIC_BYTES { t.pop_front(); }
            }
        });
    }

    // Reader: validate each line, drive the authentication handshake, report readiness.
    let secret = authentication_secret();
    let reader_writer = writer.clone();
    let reader_tx = notice_tx.clone();
    let stopping = Arc::new(AtomicBool::new(false));
    let reader_stopping = stopping.clone();
    let (signal_tx, mut signal_rx) = mpsc::unbounded_channel::<i32>();
    let reader_signal = signal_tx.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(read_half).lines();
        let mut delivered = false;
        let mut ready_reported = false;
        let mut failed = false;
        loop {
            let line = match lines.next_line().await {
                Ok(Some(line)) => line,
                outcome => {
                    // EOF or a read error outside a requested stop leaves a Host the shell can no longer control.
                    if !reader_stopping.load(Ordering::SeqCst) {
                        let detail = match outcome { Err(e) => format!(": {e}"), _ => String::new() };
                        let _ = reader_tx.send(HostNotice::Failed(format!("dsh desktop host IPC channel closed{detail}")));
                        failed = true;
                    }
                    break;
                }
            };
            if line.trim().is_empty() { continue; }
            let event = match parse_host_message(&line) {
                Ok(event) => event,
                Err(_) => {
                    let _ = reader_tx.send(HostNotice::Failed("dsh desktop host sent an invalid IPC event".into()));
                    failed = true;
                    break;
                }
            };
            match event {
                HostEvent::Starting { .. } if !delivered && !reader_stopping.load(Ordering::SeqCst) => {
                    let payload = format!("{}\n", serde_json::json!({ "type": "desktop-auth", "secret": secret }));
                    // Write errors can echo the payload; report only a credential-free diagnostic.
                    if reader_writer.lock().await.write_all(payload.as_bytes()).await.is_err() {
                        let _ = reader_tx.send(HostNotice::Failed("dsh desktop host authentication handoff failed".into()));
                        failed = true;
                        break;
                    }
                    delivered = true;
                }
                HostEvent::Starting { .. } | HostEvent::Unhandled(_) => {}
                HostEvent::Ready { url, .. } => {
                    if !delivered {
                        let _ = reader_tx.send(HostNotice::Failed("dsh desktop host became ready before the authentication handoff".into()));
                        failed = true;
                        break;
                    }
                    // Only the first `ready` navigates the page; later ones are ignored.
                    if !ready_reported && !reader_stopping.load(Ordering::SeqCst) {
                        ready_reported = true;
                        let target = HostTarget { url, cookie: format!("dsh-desktop-session={secret}") };
                        let _ = reader_tx.send(HostNotice::Ready { target });
                    }
                }
                HostEvent::ShutdownComplete => {
                    if !reader_stopping.load(Ordering::SeqCst) {
                        let _ = reader_tx.send(HostNotice::Failed("dsh desktop host acknowledged an unrequested shutdown".into()));
                        failed = true;
                        break;
                    }
                }
                HostEvent::Fatal { message, diagnostic } => {
                    let detail = diagnostic.map(|d| format!("\n{d}")).unwrap_or_default();
                    let _ = reader_tx.send(HostNotice::Failed(format!("{message}{detail}")));
                    failed = true;
                    break;
                }
            }
        }
        // An invalid or fatal Host is terminated, as the Electron shell does.
        if failed { let _ = reader_signal.send(libc::SIGTERM); }
    });

    // Process owner: delivers signals and reports an exit outside a requested stop.
    let watcher_stopping = stopping.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                status = child.wait() => {
                    if !watcher_stopping.load(Ordering::SeqCst) {
                        let tail: Vec<u8> = stderr_tail.lock().unwrap_or_else(PoisonError::into_inner).iter().copied().collect();
                        let tail = String::from_utf8_lossy(&tail).trim().to_string();
                        let suffix = if tail.is_empty() { String::new() } else { format!(": {tail}") };
                        let message = match status.ok().and_then(|s| s.code()) {
                            Some(code) if code != 0 => format!("dsh desktop host exited with {code}{suffix}"),
                            _ => format!("dsh desktop host stopped{suffix}"),
                        };
                        let _ = notice_tx.send(HostNotice::Failed(message));
                    }
                    let _ = exit_tx.send(true);
                    return;
                }
                Some(signal) = signal_rx.recv() => {
                    // SAFETY: `pid` names the child this task owns and has not yet reaped.
                    unsafe { libc::kill(pid, signal); }
                }
            }
        }
    });

    Ok((Host { writer, stopping, signal_tx, exited: exit_rx }, notice_rx))
}

impl Host {
    async fn exits_within(&self, limit: Duration) -> bool {
        let mut exited = self.exited.clone();
        // The binding drops the `watch::Ref` temporary before `exited`; returning the expression directly does not borrow-check.
        #[allow(clippy::let_and_return)]
        let reached = tokio::time::timeout(limit, exited.wait_for(|done| *done)).await.is_ok();
        reached
    }

    /// Request a graceful shutdown over IPC, then SIGTERM after 10 s and SIGKILL after 5 s more, as
    /// `DesktopHostProcess.stop` does. Fails when the Host survives SIGKILL for 5 s.
    pub async fn stop(&self) -> Result<(), String> {
        self.stopping.store(true, Ordering::SeqCst);
        let _ = self.writer.lock().await.write_all(b"{\"type\":\"shutdown\"}\n").await;
        if self.exits_within(GRACEFUL_STOP_TIMEOUT).await { return Ok(()); }
        let _ = self.signal_tx.send(libc::SIGTERM);
        if self.exits_within(TERM_STOP_TIMEOUT).await { return Ok(()); }
        let _ = self.signal_tx.send(libc::SIGKILL);
        if self.exits_within(KILL_STOP_TIMEOUT).await { return Ok(()); }
        Err("dsh desktop host did not exit after SIGKILL".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_match_electron_launch() {
        let c = HostConfig { node: "node".into(), runtime_dir: "/rt".into(), project_dir: "/proj".into(), primary_runtime: String::new() };
        assert_eq!(host_args(&c), [
            "--expose-internals", "/rt/node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js", "/rt", "/proj", "",
        ]);
    }

    fn node_available() -> bool {
        let found = std::process::Command::new("node").arg("--version").output().is_ok_and(|o| o.status.success());
        if !found { eprintln!("skipped: `node` is not on PATH"); }
        found
    }

    const RUN_ID: &str = "2f4b7e1c-0a8d-4c1e-9f7b-3a5d6c8e9f01";

    /// Lay out a runtime directory whose Host entry is `script`, and spawn it.
    fn spawn_stub(script: &str) -> (tempfile::TempDir, Host, mpsc::UnboundedReceiver<HostNotice>) {
        let dir = tempfile::tempdir().unwrap();
        let entry_dir = dir.path().join("rt/node_modules/@deepseek-ai/dsh-desktop-host/lib");
        std::fs::create_dir_all(&entry_dir).unwrap();
        std::fs::create_dir_all(dir.path().join("proj")).unwrap();
        std::fs::write(entry_dir.join("index.js"), script).unwrap();
        let config = HostConfig {
            node: "node".into(), runtime_dir: dir.path().join("rt"), project_dir: dir.path().join("proj"), primary_runtime: String::new(),
        };
        let (host, notices) = spawn(&config).unwrap();
        (dir, host, notices)
    }

    async fn next(notices: &mut mpsc::UnboundedReceiver<HostNotice>) -> HostNotice {
        tokio::time::timeout(Duration::from_secs(10), notices.recv()).await.unwrap().unwrap()
    }

    /// A stub Node script plays the Host: it announces `starting`, expects `desktop-auth`, then reports ready.
    #[tokio::test]
    async fn ipc_handshake_with_node_child() {
        if !node_available() { return; }
        let (_dir, host, mut notices) = spawn_stub(&format!(r#"
process.send({{type:'starting', runId:'{RUN_ID}'}})
process.on('message', m => {{
  if (m.type === 'desktop-auth' && m.secret) process.send({{type:'ready', url:'http://127.0.0.1:1/', injections:[]}})
  if (m.type === 'shutdown') {{ process.send({{type:'shutdown-complete'}}); process.exit(0) }}
}})
"#));
        match next(&mut notices).await {
            HostNotice::Ready { target, .. } => {
                assert_eq!(target.url, "http://127.0.0.1:1/");
                assert!(target.cookie.starts_with("dsh-desktop-session="));
            }
            other => panic!("{other:?}"),
        }
        host.stop().await.unwrap();
    }

    /// Closing the IPC channel while the process keeps running fails the Host and terminates it.
    #[tokio::test]
    async fn ipc_eof_fails_and_kills_host() {
        if !node_available() { return; }
        let (_dir, host, mut notices) = spawn_stub(&format!(r#"
process.send({{type:'starting', runId:'{RUN_ID}'}})
process.on('message', m => {{ if (m.type === 'desktop-auth') process.disconnect() }})
setInterval(() => {{}}, 1000)
"#));
        match next(&mut notices).await {
            HostNotice::Failed(message) => assert!(message.contains("IPC channel closed"), "{message}"),
            other => panic!("{other:?}"),
        }
        host.stop().await.unwrap();
    }

    /// A repeated `ready` is not reported again, so the page is not reloaded twice.
    #[tokio::test]
    async fn second_ready_is_ignored() {
        if !node_available() { return; }
        let (_dir, host, mut notices) = spawn_stub(&format!(r#"
process.send({{type:'starting', runId:'{RUN_ID}'}})
process.on('message', m => {{
  if (m.type === 'desktop-auth') {{
    process.send({{type:'ready', url:'http://127.0.0.1:1/'}})
    process.send({{type:'ready', url:'http://127.0.0.1:2/'}})
    process.send({{type:'fatal', message:'done'}})
  }}
}})
setInterval(() => {{}}, 1000)
"#));
        match next(&mut notices).await {
            HostNotice::Ready { target } => assert_eq!(target.url, "http://127.0.0.1:1/"),
            other => panic!("{other:?}"),
        }
        match next(&mut notices).await {
            HostNotice::Failed(message) => assert_eq!(message, "done"),
            other => panic!("{other:?}"),
        }
        host.stop().await.unwrap();
    }
}
