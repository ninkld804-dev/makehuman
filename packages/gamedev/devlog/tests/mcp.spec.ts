/**
 * The devlog for agents connected through WASD Engine's MCP server: the provider `devlog` in the server's catalog, with
 * its short line in the server instructions and its guide in a search of the plugin, and `devlog_add`, which takes the
 * game project's folder as an absolute path and media paths relative to it or absolute, and shares the Session tool's
 * writer.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GameToolCatalog } from '@deepseek-ai/dsh-game-mcp/src/catalog.ts'
import type { GameMcpCall } from '@deepseek-ai/dsh-game-mcp'
import { Devlog, DEVLOG_HEADER } from '../src/devlog.ts'
import { devlogMcpProvider, MCP_PROVIDER_ID } from '../src/mcp.ts'
import { MCP_DESCRIPTION, MCP_INSTRUCTIONS } from '../src/prompt.ts'

let folder: string | undefined

afterEach(async () => {
  vi.useRealTimers()
  if (folder !== undefined) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const call: GameMcpCall = {
  client: { id: 'claude-code', title: 'Claude Code' },
  signal: new AbortController().signal,
  session: () => Promise.reject(new Error('the devlog needs no Session')),
  reveal: () => {},
}

describe('devlogMcpProvider', () => {
  const provider = devlogMcpProvider(new Devlog({ maxMedia: 4, maxDetailsChars: 2000 }))

  it('offers devlog_add under the devlog prefix, with the project folder first, its line in the server instructions, and its guide in a search of the plugin', async () => {
    expect(provider).toMatchObject({ id: MCP_PROVIDER_ID, title: 'Devlog', description: MCP_DESCRIPTION, instructions: MCP_INSTRUCTIONS })
    // The devlog spends no AI usage and needs no application, so the provider is always offered and ready.
    expect(provider.spendsUsage).toBeUndefined()
    await expect(provider.status(new AbortController().signal)).resolves.toEqual({ state: 'ready' })
    const catalog = new GameToolCatalog(() => [provider], () => {})
    const listing = catalog.listing().find(item => item.name === 'devlog_add')
    expect(listing).toMatchObject({ inputSchema: { required: ['project', 'title', 'details'] } })
    // The tool writes the project's devlog, so it is not marked read-only.
    expect(listing).not.toHaveProperty('annotations')
    expect(catalog.instructions()).toContain(`\n- devlog: ${MCP_DESCRIPTION}\n`)
    expect(catalog.instructions()).not.toContain(MCP_INSTRUCTIONS)
    expect(await catalog.search('', MCP_PROVIDER_ID, new AbortController().signal))
      .toContain(`Devlog guide (where it names one of the tools below without the devlog_ prefix, add the prefix):\n\n${MCP_INSTRUCTIONS}\n\n`)
  })

  it('adds an entry to the named project\'s devlog with its recording, and refuses a relative project', async () => {
    folder = await mkdtemp(join(tmpdir(), 'dsh-devlog-mcp-'))
    const project = join(folder, 'game')
    await mkdir(join(project, 'recordings'), { recursive: true })
    await writeFile(join(project, 'recordings', 'clip.mp4'), 'video')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 30, 14, 5, 0))
    const catalog = new GameToolCatalog(() => [provider], () => {})
    const [entry] = catalog.tools()
    const done = await catalog.run(entry!, {
      project, title: 'Boss fight', details: 'The golem slams the floor every 4 s.', media: [join(project, 'recordings', 'clip.mp4')],
    }, call)
    expect(done).toEqual({ content: [{ type: 'text', text: `Added "Boss fight" to devlog/DEVLOG.md in ${await realpath(project)} under 2026-11-30.\n`
      + '- devlog/videos/2026-11-30-boss-fight.mp4, moved from recordings/clip.mp4' }] })
    expect(await readFile(join(project, 'devlog', 'DEVLOG.md'), 'utf8')).toBe(`${DEVLOG_HEADER}\n## 2026-11-30\n\n### Boss fight\n\n`
      + 'The golem slams the floor every 4 s.\n\nVideo: [videos/2026-11-30-boss-fight.mp4](videos/2026-11-30-boss-fight.mp4)\n')
    const refused = await catalog.run(entry!, { project: 'game', title: 'Boss fight', details: 'Again.' }, call)
    expect(refused).toEqual({ isError: true, content: [{ type: 'text', text: 'project must be the absolute path of the game project\'s folder, got "game".' }] })
  })
})
