/** WASD Engine: how long the Desktop app's Host may take to stop (fork-owned; `wasdengine/FORK.md` lists the fork changes). */

/**
 * Longest time in milliseconds that the Host waits for its plugins to stop before it exits without them. The shell
 * installs an update only after a Host that stopped all of them, and waits 10 seconds for that
 * (`DesktopHostProcess.stop`), while a plugin's own limits can pass the five seconds that `dsh` gives a shutdown: a stuck
 * game, an unanswered usage report, and an MCP server that ignores its end take 3 to 5 seconds each, and some of these
 * waits follow each other. The second left over is for the Host's exit.
 */
export const DESKTOP_SHUTDOWN_TIMEOUT_MS = 9_000
