/** Temporary folders of the Unreal specs. */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'

/**
 * Create a temporary folder that the running test removes when it ends.
 * @returns the absolute folder, without symbolic links.
 */
export async function scratch(): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), 'dsh-unreal-')))
  onTestFinished(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }))
  return folder
}

/**
 * Write files below a folder.
 * @param folder - absolute folder.
 * @param files - each file's text by its path relative to the folder.
 */
export async function writeFiles(folder: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), text)
  }
}

/**
 * Wait until a condition holds.
 * @param condition - polled condition.
 * @param timeoutMs - deadline.
 */
export async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!await condition()) {
    if (Date.now() > deadline) throw new Error('the condition did not hold in time')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

/** A signal that never aborts. */
export const going: AbortSignal = new AbortController().signal
