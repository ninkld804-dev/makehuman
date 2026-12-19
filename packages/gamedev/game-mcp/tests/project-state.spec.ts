/**
 * Whether a game project's folder holds a game yet, which the window's projects view reads through the `gameMcp` Remote
 * to offer Start developing: a folder with only hidden entries, such as the Git repository that a new project starts
 * with, or Windows' own files holds none; any other entry is a game begun; a folder that is gone or not a folder cannot
 * be read. The Remote takes only an absolute folder.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { afterEach, beforeEach, expect, it } from 'vitest'
import GameMcpServer from '../src/index.ts'
import { readProjectState } from '../src/project-state.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-project-state-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/**
 * Make a project folder holding the given entries.
 * @param entries - names of files, or of folders when they end in a slash.
 * @returns the folder.
 */
async function folder(entries: readonly string[]): Promise<string> {
  const path = await mkdtemp(join(root, 'project-'))
  for (const entry of entries) {
    if (entry.endsWith('/')) await mkdir(join(path, entry))
    else await writeFile(join(path, entry), '')
  }
  return path
}

const signal = new AbortController().signal

it('reads a folder of hidden entries and Windows\' own files as holding no game', async () => {
  expect(await readProjectState(await folder([]), signal)).toBe('empty')
  expect(await readProjectState(await folder(['.git/', '.DS_Store', '.gitignore']), signal)).toBe('empty')
  expect(await readProjectState(await folder(['Thumbs.db', 'desktop.ini', '.git/']), signal)).toBe('empty')
})

it('reads any other file or folder as a game begun', async () => {
  expect(await readProjectState(await folder(['.git/', 'project.godot']), signal)).toBe('started')
  expect(await readProjectState(await folder(['scenes/']), signal)).toBe('started')
  expect(await readProjectState(await folder(['README.md']), signal)).toBe('started')
})

it('reads a folder that is gone or is a file as unreadable', async () => {
  expect(await readProjectState(join(root, 'missing'), signal)).toBe('unreadable')
  const file = join(root, 'file')
  await writeFile(file, '')
  expect(await readProjectState(file, signal)).toBe('unreadable')
})

it('stops at a cancelled read', async () => {
  const stop = new AbortController()
  stop.abort(new Error('the window closed'))
  await expect(readProjectState(await folder(['project.godot']), stop.signal)).rejects.toThrow('the window closed')
})

it('answers the window through the Remote, for an absolute folder only', async () => {
  const ctx = new Context()
  try {
    await ctx.plugin(TypertRegistry)
    await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(root, 'data'), port: 0 }))
    const server = ctx.get('gameMcp') as GameMcpServer
    expect(await server.projectState(await folder(['.git/']), signal)).toBe('empty')
    expect(await server.projectState(await folder(['main.gd']), signal)).toBe('started')
    await expect(server.projectState('Games/Racer', signal)).rejects.toMatchObject({
      code: 'gateway/bad-request', message: 'projectDir must be an absolute path.',
    })
  } finally {
    await ctx.fiber.dispose()
  }
})
