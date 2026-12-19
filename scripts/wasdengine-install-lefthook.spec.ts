/**
 * WASDEngine fork: installing dependencies never writes the hooks folder every worktree shares, and a submodule's
 * checkouts skip hook installation with the reason.
 */

import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load as loadYaml } from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { removeFixtureSafely } from './test-fixture-cleanup.ts'

const installer = fileURLToPath(new URL('./install-lefthook.mjs', import.meta.url))
const workspaceFile = fileURLToPath(new URL('../pnpm-workspace.yaml', import.meta.url))
const fixtures: string[] = []

interface Fixture {
  /** Git directory of the submodule, shared by its checkout and its linked worktree. */
  common: string
  env: NodeJS.ProcessEnv
  /** File the stand-in Lefthook appends its arguments to when anything runs it. */
  invocations: string
  /** Linked worktree of the submodule inside a linked worktree of the superproject. */
  linked: string
  /** The superproject's own checkout of the submodule. */
  main: string
}

afterEach(() => {
  for (const fixture of fixtures.splice(0)) removeFixtureSafely(fixture)
})

function run(env: NodeJS.ProcessEnv, cwd: string, command: string, args: string[]): SpawnSyncReturns<string> {
  return spawnSync(command, args, { cwd, encoding: 'utf8', env })
}

function git(env: NodeJS.ProcessEnv, cwd: string, args: string[]): string {
  const result = run(env, cwd, 'git', args)
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

function installRecordingLefthook(root: string, invocations: string): void {
  const binDirectory = join(root, 'node_modules', '.bin')
  mkdirSync(binDirectory, { recursive: true })
  if (process.platform === 'win32') {
    writeFileSync(join(binDirectory, 'lefthook.cmd'), `@echo off\r\necho %*>>"${invocations}"\r\n`)
    return
  }
  const shim = join(binDirectory, 'lefthook')
  writeFileSync(shim, `#!/bin/sh\necho "$@" >> '${invocations}'\n`)
  chmodSync(shim, 0o755)
}

function createFixture(): Fixture {
  const container = realpathSync.native(mkdtempSync(join(tmpdir(), 'wasd-lefthook-submodule-')))
  fixtures.push(container)
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CI: 'false',
    GITHUB_ACTIONS: 'false',
    GIT_AUTHOR_EMAIL: 'hooks@example.test',
    GIT_AUTHOR_NAME: 'Hooks Test',
    GIT_COMMITTER_EMAIL: 'hooks@example.test',
    GIT_COMMITTER_NAME: 'Hooks Test',
    GIT_CONFIG_GLOBAL: join(container, 'global.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    HOME: container,
    XDG_CONFIG_HOME: join(container, '.config'),
  }
  const origin = join(container, 'engine-origin')
  const superproject = join(container, 'platform')
  const linkedSuperproject = join(container, 'platform-session')
  git(env, container, ['init', origin])
  writeFileSync(join(origin, 'lefthook.yml'), 'pre-commit:\n  jobs: []\n')
  git(env, origin, ['add', 'lefthook.yml'])
  git(env, origin, ['commit', '-m', 'engine'])
  git(env, container, ['init', superproject])
  git(env, superproject, ['-c', 'protocol.file.allow=always', 'submodule', 'add', origin, 'engine'])
  git(env, superproject, ['commit', '-m', 'superproject'])
  git(env, superproject, ['worktree', 'add', '-b', 'session', linkedSuperproject])
  const main = join(superproject, 'engine')
  const linked = join(linkedSuperproject, 'engine')
  git(env, main, ['worktree', 'add', '-b', 'session', linked])
  const invocations = join(container, 'lefthook-invocations.txt')
  installRecordingLefthook(main, invocations)
  installRecordingLefthook(linked, invocations)
  return { common: git(env, main, ['rev-parse', '--absolute-git-dir']), env, invocations, linked, main }
}

function hookFiles(fixture: Fixture): string[] {
  const directory = join(fixture.common, 'hooks')
  return existsSync(directory) ? readdirSync(directory).sort() : []
}

describe('WASDEngine fork: Lefthook installation', { timeout: 60_000 }, () => {
  it('denies the lefthook package its own postinstall, which installs into the hooks folder Git resolves', () => {
    const workspace = loadYaml(readFileSync(workspaceFile, 'utf8')) as { allowBuilds?: Record<string, boolean> }

    expect(workspace.allowBuilds?.lefthook).toBe(false)
  })

  it.each(['main', 'linked'] as const)(
    'skips the %s checkout of a submodule with the reason, writing no hooks and no Git config',
    (checkout) => {
      const fixture = createFixture()
      const root = fixture[checkout]
      const superproject = git(fixture.env, join(root, '..'), ['rev-parse', '--show-toplevel'])
      const commonConfig = readFileSync(join(fixture.common, 'config'), 'utf8')
      const hooksBefore = hookFiles(fixture)

      const result = run(fixture.env, root, process.execPath, [installer])

      expect(result.status, result.stderr).toBe(0)
      expect(result.stderr).toContain(
        `[install-lefthook] skipped: no Git hooks are installed in this submodule checkout of ${superproject}, `,
      )
      expect(result.stderr).toContain('core.worktree in the common config')
      expect(existsSync(fixture.invocations)).toBe(false)
      expect(readFileSync(join(fixture.common, 'config'), 'utf8')).toBe(commonConfig)
      expect(hookFiles(fixture)).toEqual(hooksBefore)
      expect(hooksBefore.filter(name => !name.endsWith('.sample'))).toEqual([])
      const gitDirectory = git(fixture.env, root, ['rev-parse', '--absolute-git-dir'])
      expect(existsSync(join(gitDirectory, 'dsh-hooks'))).toBe(false)
      expect(existsSync(join(gitDirectory, 'config.worktree'))).toBe(false)
      expect(existsSync(join(fixture.common, 'dsh-lefthook-install.lock'))).toBe(false)
      expect(run(fixture.env, root, 'git', ['config', '--get', 'core.hooksPath']).status).toBe(1)
    },
  )
})
