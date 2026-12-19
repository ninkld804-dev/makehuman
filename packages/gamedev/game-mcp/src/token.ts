/**
 * The server's access token: 32 random bytes in base64url, kept in a file only the user can read, so agents set up
 * once keep working across Host restarts. A missing or malformed file gets a new token. A listening server proves that
 * it holds the token, without sending it, by the HMAC of a challenge under the token, so another start of the server
 * can tell a WASD Engine that shares the token from another program on the port.
 * @module @deepseek-ai/dsh-game-mcp/src/token
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

/** Format of a token, and of a challenge. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u

/** Text before the challenge in the message whose HMAC proves the token, so that the HMAC answers nothing else. */
const PROOF_CONTEXT = 'WASD Engine MCP token proof\n'

/** Text before the token in the message whose digest stands for the token in the server's data folder. */
const FINGERPRINT_CONTEXT = 'WASD Engine MCP token fingerprint\n'

/**
 * Read the token, or create and save one.
 * @param file - absolute path of the token file.
 * @returns the token.
 * @throws when the file cannot be read for a reason other than its absence, or cannot be written.
 */
export async function loadToken(file: string): Promise<string> {
  let stored: string | undefined
  try {
    stored = (await readFile(file, 'utf8')).trim()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (stored !== undefined && TOKEN_PATTERN.test(stored)) return stored
  return await renewToken(file)
}

/**
 * Replace the token with a new one and save it, so the old token admits nothing from then on.
 * @param file - absolute path of the token file.
 * @returns the new token.
 * @throws when the file cannot be written.
 */
export async function renewToken(file: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await writeFileAtomic(file, `${token}\n`, { mode: 0o600, dirMode: 0o700 })
  return token
}

/** The value of a `Bearer` header, or undefined for another header or none. */
function bearerValue(header: string | null): string | undefined {
  return /^Bearer\s+(\S+)\s*$/iu.exec(header ?? '')?.[1]
}

/**
 * Check an `Authorization` header against the token in constant time.
 * @param header - the header value, or null when absent.
 * @param token - the server's token.
 * @returns whether the header is `Bearer <token>`.
 */
export function authorizes(header: string | null, token: string): boolean {
  const value = bearerValue(header)
  if (value === undefined) return false
  const given = Buffer.from(value)
  const expected = Buffer.from(token)
  return given.byteLength === expected.byteLength && timingSafeEqual(given, expected)
}

/**
 * Whether an `Authorization` header carries a value in the format of a token, as the header of an agent that was set
 * up with an earlier token of the server does.
 * @param header - the header value, or null when absent.
 * @returns whether the header is `Bearer` followed by 43 base64url characters.
 */
export function carriesToken(header: string | null): boolean {
  return TOKEN_PATTERN.test(bearerValue(header) ?? '')
}

/**
 * Make a challenge for {@link tokenProof}, which the asking server sends to the program that holds its port.
 * @returns 32 random bytes in base64url.
 */
export function newChallenge(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Whether a value has the format of a challenge.
 * @param value - the value as a request carries it.
 * @returns whether it is 43 base64url characters.
 */
export function isChallenge(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

/**
 * The proof that a server holds the token: the HMAC-SHA256 of the challenge under the token, which reveals nothing of
 * the token.
 * @param token - the server's token.
 * @param challenge - the challenge the asking server sent.
 * @returns the proof, in base64url.
 */
export function tokenProof(token: string, challenge: string): string {
  return createHmac('sha256', token).update(PROOF_CONTEXT + challenge).digest('base64url')
}

/**
 * Check an answer to a challenge in constant time.
 * @param answer - the answer the port's holder sent.
 * @param token - the asking server's token.
 * @param challenge - the challenge it sent.
 * @returns whether the answer is the proof of the same token.
 */
export function provesToken(answer: string, token: string, challenge: string): boolean {
  const given = Buffer.from(answer)
  const expected = Buffer.from(tokenProof(token, challenge))
  return given.byteLength === expected.byteLength && timingSafeEqual(given, expected)
}

/**
 * The digest that stands for the token in the server's data folder, so a record kept with it applies only while the
 * token stays the same.
 * @param token - the server's token.
 * @returns the SHA-256 digest, in base64url.
 */
export function tokenFingerprint(token: string): string {
  return createHash('sha256').update(FINGERPRINT_CONTEXT + token).digest('base64url')
}
