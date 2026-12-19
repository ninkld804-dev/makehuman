/**
 * The agents that called the server with its current token, kept in `<dataRoot>/agents.json` with the token's
 * fingerprint, so that after a restart the window names the agents set up with the token before they call again. A
 * record of another token, as after the token changed, names none.
 * @module @deepseek-ai/dsh-game-mcp/src/known-agents
 */
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { tokenFingerprint } from './token.ts'
import type { GameMcpClientView } from './types.ts'

/** Name of the file in the server's data folder. */
export const AGENTS_FILE = 'agents.json'

/** Version of the file's format. */
const FILE_VERSION = 1

/** Format of an agent's id, as the server derives it from the agent's name. */
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

/** Longest id and display name of an agent, as the server derives them. */
const MAX_NAME_CHARS = 64

/** The file's contents. */
interface AgentsRecord {
  /** {@link FILE_VERSION}. */
  readonly version: number
  /** {@link tokenFingerprint} of the token the agents called with. */
  readonly token: string
  /** The agents, most recent first. */
  readonly agents: readonly GameMcpClientView[]
}

/** The agent an entry of the file names, or undefined for an entry that is not one. */
function agentOf(entry: unknown): GameMcpClientView | undefined {
  if (typeof entry !== 'object' || entry === null) return undefined
  const { id, title, lastSeen } = entry as Record<string, unknown>
  if (typeof id !== 'string' || id.length > MAX_NAME_CHARS || !ID_PATTERN.test(id)) return undefined
  if (typeof title !== 'string' || title.length > MAX_NAME_CHARS || title.trim() === '') return undefined
  if (typeof lastSeen !== 'number' || !Number.isFinite(lastSeen) || lastSeen < 0) return undefined
  return { id, title, lastSeen }
}

/**
 * Read the agents that called with a token.
 * @param file - absolute path of the agents file.
 * @param token - the server's token.
 * @returns the agents, most recent first: none when the file is missing, malformed, of another format version, or of
 *   another token, and without its entries that name no agent.
 * @throws when the file cannot be read for a reason other than its absence.
 */
export async function readKnownAgents(file: string, token: string): Promise<GameMcpClientView[]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  let record: unknown
  try {
    record = JSON.parse(text)
  } catch (_malformed) {
    // A file that is not JSON names no agent; the next save replaces it.
    return []
  }
  if (typeof record !== 'object' || record === null) return []
  const { version, token: fingerprint, agents } = record as Record<string, unknown>
  if (version !== FILE_VERSION || fingerprint !== tokenFingerprint(token) || !Array.isArray(agents)) return []
  return agents.flatMap((entry) => {
    const agent = agentOf(entry)
    return agent === undefined ? [] : [agent]
  })
}

/**
 * Save the agents that called with a token, replacing the file whole.
 * @param file - absolute path of the agents file.
 * @param token - the token they called with.
 * @param agents - the agents, most recent first.
 * @throws when the file cannot be written.
 */
export async function writeKnownAgents(file: string, token: string, agents: readonly GameMcpClientView[]): Promise<void> {
  const record: AgentsRecord = { version: FILE_VERSION, token: tokenFingerprint(token), agents }
  await writeFileAtomic(file, `${JSON.stringify(record)}\n`, { mode: 0o600, dirMode: 0o700 })
}
