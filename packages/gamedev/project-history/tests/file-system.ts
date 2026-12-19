/**
 * Facts about the temporary folder's file system that decide which host specs run.
 */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Whether the temporary folder's file system takes names that differ only in letter case for one file. */
export const foldsCase = await (async () => {
  const probe = await mkdtemp(join(tmpdir(), 'dsh-project-history-case-'))
  try {
    await writeFile(join(probe, 'Probe'), '')
    return await stat(join(probe, 'probe')).then(() => true, () => false)
  } finally {
    await rm(probe, { recursive: true, force: true })
  }
})()
