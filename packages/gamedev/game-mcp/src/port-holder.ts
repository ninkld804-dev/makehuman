/**
 * Who holds the server's port when the server cannot listen on it: another WASD Engine whose server proves that it
 * holds the same token, by the HMAC of a random challenge at {@link PROOF_PATH}, or another program. The question
 * carries no token, so a program that holds the port learns nothing from it.
 * @module @deepseek-ai/dsh-game-mcp/src/port-holder
 */
import { request } from 'node:http'
import { LOOPBACK_HOST } from './http.ts'
import { newChallenge, provesToken } from './token.ts'

/** Path at which a listening server answers a challenge with the proof of its token. */
export const PROOF_PATH = '/token-proof'

/** Longest answer read from the port's holder; a proof is 43 characters. */
const MAX_ANSWER_BYTES = 256

/**
 * Who holds the port: `same-token`, a server that proved it holds the asking server's token; `refused`, nothing that
 * accepts connections on it; `other`, a program that answered without the proof, or not within the wait.
 */
export type PortHolder = 'same-token' | 'refused' | 'other'

/**
 * Ask the program that holds a loopback port whether it is a server with the same token.
 * @param port - the port.
 * @param token - the asking server's token, which the question does not send.
 * @param timeoutMs - longest wait for the whole answer.
 * @param signal - cancellation, which settles the question as `other`.
 * @returns who holds the port.
 */
export function askPortHolder(port: number, token: string, timeoutMs: number, signal: AbortSignal): Promise<PortHolder> {
  const challenge = newChallenge()
  return new Promise<PortHolder>((resolve) => {
    const asking = request({ host: LOOPBACK_HOST, port, method: 'GET', path: `${PROOF_PATH}?challenge=${challenge}`, agent: false, signal })
    let settled = false
    const settle = (holder: PortHolder): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      asking.destroy()
      resolve(holder)
    }
    const timer = setTimeout(() => { settle('other') }, timeoutMs)
    asking.on('response', (response) => {
      if (response.statusCode !== 200) {
        settle('other')
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk: Buffer) => {
        size += chunk.byteLength
        if (size > MAX_ANSWER_BYTES) settle('other')
        else chunks.push(chunk)
      })
      response.on('end', () => { settle(provesToken(Buffer.concat(chunks).toString('utf8').trim(), token, challenge) ? 'same-token' : 'other') })
      response.on('error', () => { settle('other') })
    })
    asking.on('error', (error: NodeJS.ErrnoException) => { settle(error.code === 'ECONNREFUSED' ? 'refused' : 'other') })
    asking.end()
  })
}
