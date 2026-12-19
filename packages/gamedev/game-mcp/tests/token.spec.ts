/**
 * The access token lives in a file only the user can read, survives restarts, is checked in constant time, and is
 * proved by the HMAC of a challenge without being sent.
 */
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { GameEngineProvider } from '../src/catalog.ts'
import { setupPrompt } from '../src/prompt.ts'
import { authorizes, carriesToken, isChallenge, loadToken, newChallenge, provesToken, tokenFingerprint, tokenProof } from '../src/token.ts'
import { MAIN_ENGINE, OTHER_ENGINE } from './engines.ts'

const folders: string[] = []

afterEach(async () => {
  for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true })
})

async function folder(): Promise<string> {
  const created = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-token-'))
  folders.push(created)
  return created
}

describe('loadToken', () => {
  it('creates a token only the user can read, and returns it again later', async () => {
    const file = join(await folder(), 'nested', 'token')
    const token = await loadToken(file)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await loadToken(file)).toBe(token)
  })

  it('replaces a malformed token', async () => {
    const file = join(await folder(), 'token')
    await writeFile(file, 'short\n')
    const token = await loadToken(file)
    expect(token).not.toBe('short')
    expect((await readFile(file, 'utf8')).trim()).toBe(token)
  })

  it('fails when the file cannot be read', async () => {
    await expect(loadToken(await folder())).rejects.toThrow()
  })
})

describe('authorizes', () => {
  const token = 'a'.repeat(43)

  it('accepts only the bearer token', () => {
    expect(authorizes(`Bearer ${token}`, token)).toBe(true)
    expect(authorizes(`bearer ${token}`, token)).toBe(true)
    expect(authorizes(`Bearer ${'b'.repeat(43)}`, token)).toBe(false)
    expect(authorizes(`Bearer ${token}x`, token)).toBe(false)
    expect(authorizes(`Basic ${token}`, token)).toBe(false)
    expect(authorizes(null, token)).toBe(false)
  })
})

describe('carriesToken', () => {
  it('tells a header in the format of a token, as an agent set up with an earlier token sends, from other headers', () => {
    expect(carriesToken(`Bearer ${'b'.repeat(43)}`)).toBe(true)
    expect(carriesToken(`bearer ${'b'.repeat(43)}`)).toBe(true)
    expect(carriesToken(`Bearer ${'b'.repeat(42)}`)).toBe(false)
    expect(carriesToken(`Bearer ${'b'.repeat(42)}=`)).toBe(false)
    expect(carriesToken(`Basic ${'b'.repeat(43)}`)).toBe(false)
    expect(carriesToken(null)).toBe(false)
  })
})

describe('tokenProof', () => {
  const token = 'a'.repeat(43)

  it('proves the token for one challenge without containing it', () => {
    const challenge = newChallenge()
    expect(isChallenge(challenge)).toBe(true)
    expect(newChallenge()).not.toBe(challenge)
    const proof = tokenProof(token, challenge)
    expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/u)
    expect(proof).not.toContain(token)
    expect(provesToken(proof, token, challenge)).toBe(true)
    expect(provesToken(proof, 'b'.repeat(43), challenge)).toBe(false)
    expect(provesToken(proof, token, newChallenge())).toBe(false)
    expect(provesToken(tokenProof('b'.repeat(43), challenge), token, challenge)).toBe(false)
    expect(provesToken('', token, challenge)).toBe(false)
  })

  it('refuses challenges in another format', () => {
    expect(isChallenge('c'.repeat(43))).toBe(true)
    expect(isChallenge('c'.repeat(44))).toBe(false)
    expect(isChallenge('c'.repeat(42) + '/')).toBe(false)
    expect(isChallenge('')).toBe(false)
  })

  it('gives each token its own fingerprint, which differs from the token and its proofs', () => {
    expect(tokenFingerprint(token)).toBe(tokenFingerprint(token))
    expect(tokenFingerprint(token)).not.toBe(tokenFingerprint('b'.repeat(43)))
    expect(tokenFingerprint(token)).not.toContain(token)
    expect(tokenFingerprint(token)).not.toBe(tokenProof(token, token))
  })
})

describe('setupPrompt', () => {
  it('names the endpoint, the header, and the Claude Code and Codex configuration', () => {
    const prompt = setupPrompt('http://127.0.0.1:9273/mcp', token(), [])
    expect(prompt).toContain('URL: http://127.0.0.1:9273/mcp')
    expect(prompt).toContain(`Header: Authorization: Bearer ${token()}`)
    expect(prompt).toContain(`claude mcp add-json wasd-engine '{"type":"http","url":"http://127.0.0.1:9273/mcp","headers":{"Authorization":"Bearer ${token()}"}}' --scope user`)
    expect(prompt).toContain('[mcp_servers.wasd-engine]\n  url = "http://127.0.0.1:9273/mcp"')
    expect(prompt).toContain(`http_headers = { "Authorization" = "Bearer ${token()}" }\n  tool_timeout_sec = 1800`)
    expect(prompt).toContain('search_game_tools')
  })

  it('names the game engines whose tools agents get, and the tools that run and play their games', () => {
    const named = (...engines: GameEngineProvider[]): string => setupPrompt('http://127.0.0.1:9273/mcp', token(), engines)
    expect(named(MAIN_ENGINE)).toContain(': Main to run, test, and play my game, Blender for 3D models')
    expect(named(MAIN_ENGINE)).toContain('Games you start with main_run play inside the WASD Engine window, where I can watch and play them, so test them with main_play, '
      + 'which shows you their shots. WASD Engine must stay open')
    expect(named(MAIN_ENGINE, OTHER_ENGINE)).toContain(': Main and Other to run, test, and play my game, Blender')
    expect(named(MAIN_ENGINE, OTHER_ENGINE)).toContain('Games you start with main_run or other_run play inside the WASD Engine window, where I can watch and play them, '
      + 'so test them with main_play or other_play, which shows you their shots.')
    expect(named()).toContain(': Blender for 3D models')
    expect(named()).toContain('and whether each one is ready. WASD Engine must stay open while you use its tools.')
  })

  function token(): string {
    return 'T'.repeat(43)
  }
})
