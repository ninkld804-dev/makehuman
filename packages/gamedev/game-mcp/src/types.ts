/**
 * Browser-safe Remote types of WASD Engine's MCP server: its address, the setup prompt, the agents it serves, and
 * the event that asks the window to show a Session.
 */
import type {} from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * Whether the server accepts connections: `starting` until it listens; `standby` while another WASD Engine whose server
 * holds the same token listens on the port, which then serves the agents, until the port is free; `failed` when it
 * cannot listen, also while another program holds the port.
 */
export type GameMcpServerState = 'starting' | 'listening' | 'standby' | 'failed'

/**
 * Whether a game project's folder holds a game yet: `empty` while it holds only hidden entries, such as Git's folder,
 * and files that Windows leaves in folders; `started` once it holds anything else; `unreadable` when it cannot be listed.
 */
export type GameProjectState = 'empty' | 'started' | 'unreadable'

/** One agent that called the server. */
export interface GameMcpClientView {
  /** Lowercase id, such as `claude-code`. */
  readonly id: string
  /** Display name, such as Claude Code. */
  readonly title: string
  /**
   * Milliseconds since the epoch of the agent's latest request; for an agent of an earlier run, of its latest request
   * when the order of the agents last changed in that run.
   */
  readonly lastSeen: number
}

/** The server as the setup view and the window follow it. */
export interface GameMcpView {
  /** Whether the server accepts connections. */
  readonly state: GameMcpServerState
  /** MCP endpoint while listening or on standby, such as `http://127.0.0.1:9273/mcp`. */
  readonly url?: string
  /** Prompt that sets another agent up to use the server, with its access token, while listening or on standby. */
  readonly prompt?: string
  /** Why the server failed. */
  readonly message?: string
  /**
   * Agents that called the server with its current token, also in earlier runs of the Host, most recent first; the list
   * empties when the token changes.
   */
  readonly clients: readonly GameMcpClientView[]
  /**
   * Agents whose latest request since the Host started carried an earlier token of the server, as an agent set up
   * before the token changed sends, most recent first.
   */
  readonly outdated: readonly GameMcpClientView[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A connected agent's call asked the WASD Engine window to show a Session, such as the one whose game it
     * started; the Host forwards it to the windows that may read the Session.
     * @mode emit
     * @param sessionId - Session to show.
     */
    'game-mcp/reveal'(sessionId: SessionId): void
  }
}
