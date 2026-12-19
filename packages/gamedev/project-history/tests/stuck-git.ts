/** A Git for tests whose command never ends by itself, as packing or compacting a large game takes long. */
import { access, chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { vi } from 'vitest'

/** A Git program that gets stuck. */
export interface StuckGit {
  /** Absolute path of the program. */
  readonly path: string
  /** Wait until the command that gets stuck runs. */
  readonly stuck: () => Promise<void>
}

/**
 * Write a Git program that runs the real one, but gets stuck in one command: it starts another program, as `git gc`
 * does, which keeps the command's output open for two minutes. A shell script, so no test on Windows may use it.
 * @param folder - the folder that receives the program, made when missing.
 * @param git - the real Git.
 * @param command - the Git command that gets stuck, such as `pack-objects`.
 * @returns the program.
 */
export async function stuckGit(folder: string, git: string, command: string): Promise<StuckGit> {
  await mkdir(folder, { recursive: true })
  const path = join(folder, 'git')
  const started = join(folder, 'started')
  await writeFile(path, `#!/bin/sh\ncase " $* " in *" ${command} "*) : > '${started}'; sleep 120; exit 1 ;; esac\nexec '${git}' "$@"\n`)
  await chmod(path, 0o755)
  return { path, stuck: () => vi.waitFor(() => access(started), { timeout: 10_000 }) }
}
