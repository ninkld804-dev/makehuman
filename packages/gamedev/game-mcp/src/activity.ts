/**
 * The connected agents' entry of the `game-mcp/activity` waterfall: how many of their tool calls run now and when the
 * latest one ran.
 * @module @deepseek-ai/dsh-game-mcp/src/activity
 */
import type { GameActivity } from './provider.ts'

/** Source of the connected agents' entry in `game-mcp/activity`. */
export const CONNECTED_AGENTS_ACTIVITY = 'connected-agents'

/** Counts the tool calls of connected agents while they run and keeps the time the latest one started or ended. */
export class CallActivity {
  private running = 0
  private last: number | undefined

  /** @param now - milliseconds since the epoch. */
  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Count one tool call as running until the returned value is disposed.
   * @returns the disposable that ends the count; disposing it again does nothing.
   */
  begin(): Disposable {
    this.running++
    this.last = this.now()
    let ended = false
    return {
      [Symbol.dispose]: () => {
        if (ended) return
        ended = true
        this.running--
        this.last = this.now()
      },
    }
  }

  /**
   * Report the connected agents' entry.
   * @returns the entry: busy while a call runs, last busy when the latest call started or ended.
   */
  report(): GameActivity {
    return { source: CONNECTED_AGENTS_ACTIVITY, busy: this.running > 0, ...this.last === undefined ? {} : { lastBusyAt: this.last } }
  }
}
