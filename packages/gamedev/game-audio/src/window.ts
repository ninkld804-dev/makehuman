/**
 * The Host's side of a WASD Engine window's measurement: the request names the sound as the window reads it, from the
 * folder in the Session's header, and a failure names it again as the agent named it.
 * @module @deepseek-ai/dsh-game-audio/src/window
 */
import type { Agent } from '@deepseek-ai/dsh-agent'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { windowPath } from '@deepseek-ai/dsh-game-mcp/kit'
import type { AudioMeasureRequest, AudioMeasureResult } from './types.ts'

/** The message of an `audio_review` call that no window answered. */
export const NO_WINDOW_MESSAGE = 'No WASD Engine window is open to decode the sound. Ask the user to open WASD Engine\'s window, then call audio_review again.'

/** What asks the WASD Engine windows to measure a sound: the plugin's `measure`. */
export interface WindowMeasurer {
  /**
   * Ask the windows that may read the Agent's Session to measure a sound, once the requests of earlier calls settled.
   * @param agent - the calling Agent.
   * @param request - the sound and what to measure.
   * @param signal - the call's cancellation.
   * @returns the window's validated answer.
   */
  measure(agent: Agent, request: AudioMeasureRequest, signal: AbortSignal): Promise<AudioMeasureResult>
}

/** A sound of the project as a call names it. */
export interface NamedSound {
  readonly absolute: string
  /** Workspace path: relative to the folder the call's paths start from and `/`-separated. */
  readonly path: string
}

/**
 * Have a window measure a sound of the project.
 * @param windows - the plugin's request to the windows.
 * @param agent - the calling Agent; its Session's header names the folder the window reads paths from.
 * @param sound - the sound.
 * @param request - what to measure, without the path.
 * @param signal - the call's cancellation.
 * @returns the window's answer.
 * @throws {HarnessError} the window's failure, naming the sound as the agent named it.
 */
export async function measureInWindow(
  windows: WindowMeasurer, agent: Agent, sound: NamedSound, request: Omit<AudioMeasureRequest, 'path'>, signal: AbortSignal,
): Promise<AudioMeasureResult> {
  const sent = windowPath(agent.session.header.cwd, sound.absolute)
  try {
    return await windows.measure(agent, { path: sent, ...request }, signal)
  } catch (error) {
    // The window names the sound as it reads it, which an agent working below the project folder names otherwise.
    if (sent === sound.path || !(error instanceof HarnessError)) throw error
    throw new HarnessError(error.message.replaceAll(sent, sound.path), error.code, { cause: error })
  }
}
