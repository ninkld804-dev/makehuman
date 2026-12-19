import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { findShippedGit, findSystemGit, resolveGit, shippedGitRuntimeRoot } from '../src/index.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-git-runtime-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** Write a shipped runtime for darwin-arm64 whose runtime.json carries `fields` over valid defaults. */
async function shipRuntime(fields: Record<string, unknown> = {}, program = 'bin/git'): Promise<string> {
  const directory = join(root, 'runtime', 'darwin-arm64')
  await mkdir(join(directory, 'bin'), { recursive: true })
  await writeFile(join(directory, program), '#!/bin/sh\n')
  await writeFile(join(directory, 'runtime.json'), JSON.stringify({
    format: 1, version: '2.52.0-wasd.1', git: '2.52.0', platform: 'darwin', arch: 'arm64', executable: 'bin/git', sha256: {}, ...fields,
  }))
  return directory
}

describe('findShippedGit', () => {
  it('finds nothing when no runtime is shipped for the platform', async () => {
    expect(await findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' })).toBeUndefined()
  })

  it('reads the runtime of the platform and its Git version', async () => {
    const directory = await shipRuntime()
    expect(await findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' }))
      .toEqual({ path: join(directory, 'bin', 'git'), source: 'shipped', version: '2.52.0' })
  })

  it('refuses a runtime.json that describes another platform', async () => {
    await shipRuntime({ arch: 'x64' })
    await expect(findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' }))
      .rejects.toThrow('does not describe a format 1 Git runtime for darwin-arm64')
  })

  it('refuses a program outside the runtime folder', async () => {
    await shipRuntime({ executable: '../git' })
    await expect(findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' }))
      .rejects.toThrow('does not describe a format 1 Git runtime')
  })

  it('refuses a runtime.json that names a missing program', async () => {
    await shipRuntime({ executable: 'cmd/git.exe' })
    await expect(findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' }))
      .rejects.toThrow('names cmd/git.exe, which it does not hold')
  })

  it('refuses a runtime.json that is not JSON', async () => {
    const directory = await shipRuntime()
    await writeFile(join(directory, 'runtime.json'), '{')
    await expect(findShippedGit({ runtimeRoot: join(root, 'runtime'), platform: 'darwin', arch: 'arm64' }))
      .rejects.toThrow('is not JSON')
  })

  it('reads the package runtime folder from app.asar.unpacked inside a packaged app', () => {
    expect(shippedGitRuntimeRoot()).toMatch(/[\\/]runtime$/u)
    expect(shippedGitRuntimeRoot()).not.toMatch(/[\\/]app\.asar[\\/]/u)
  })
})

describe.skipIf(process.platform === 'win32')('findSystemGit', () => {
  async function program(folder: string): Promise<string> {
    await mkdir(join(root, folder), { recursive: true })
    const file = join(root, folder, 'git')
    await writeFile(file, '#!/bin/sh\n')
    await chmod(file, 0o755)
    return file
  }

  it('finds the first Git on PATH that may run', async () => {
    const blocked = join(root, 'blocked', 'git')
    await mkdir(join(root, 'blocked'))
    await writeFile(blocked, '#!/bin/sh\n')
    await chmod(blocked, 0o644)
    const found = await program('bin')
    const env = { PATH: ['relative/bin', join(root, 'missing'), join(root, 'blocked'), join(root, 'bin')].join(':') }
    expect(await findSystemGit({ platform: 'linux', env, runtimeRoot: join(root, 'runtime') })).toEqual({ path: found, source: 'system' })
  })

  it('skips the shipped runtime when PATH names it', async () => {
    await program('runtime/linux-x64/bin')
    const env = { PATH: join(root, 'runtime', 'linux-x64', 'bin') }
    expect(await findSystemGit({ platform: 'linux', env, runtimeRoot: join(root, 'runtime') })).toBeUndefined()
  })

  it('tries the sources in the order given', async () => {
    const system = await program('bin')
    const shipped = await shipRuntime()
    const options = { platform: 'darwin' as const, arch: 'arm64', env: { PATH: join(root, 'bin') }, runtimeRoot: join(root, 'runtime') }
    expect((await resolveGit(['system', 'shipped'], options))?.path).toBe(system)
    expect((await resolveGit(['shipped', 'system'], options))?.path).toBe(join(shipped, 'bin', 'git'))
    expect(await resolveGit([], options)).toBeUndefined()
  })
})
