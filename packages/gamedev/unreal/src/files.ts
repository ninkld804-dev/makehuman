/**
 * Small file system helpers of this plugin.
 * @module @deepseek-ai/dsh-unreal/src/files
 */
import { readdir, rm, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { nodeRuntimeUnpackHost, renameHeldFolder } from '@deepseek-ai/dsh-app-mcp'

/**
 * Whether an error is a file system error with one of the codes.
 * @param error - what was thrown.
 * @param codes - the codes, such as `ENOENT`.
 * @returns true for such an error.
 */
export function isNodeErrno(error: unknown, ...codes: readonly string[]): boolean {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && codes.includes(error.code)
}

/**
 * List a folder's entries in name order.
 * @param folder - absolute folder.
 * @returns the entries; an absent or unreadable folder has none.
 */
export async function listFolder(folder: string): Promise<Dirent[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true })
    return entries.sort((left, right) => left.name.localeCompare(right.name, 'en'))
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT', 'ENOTDIR', 'EACCES', 'EPERM')) return []
    throw error
  }
}

/**
 * Whether a path names an existing file or folder.
 * @param path - absolute path.
 * @param kind - what it must be.
 * @returns false when nothing of that kind is there.
 */
export async function exists(path: string, kind: 'file' | 'folder'): Promise<boolean> {
  try {
    const found = await stat(path)
    return kind === 'file' ? found.isFile() : found.isDirectory()
  } catch (error) {
    if (isNodeErrno(error, 'ENOENT', 'ENOTDIR', 'EACCES', 'EPERM')) return false
    throw error
  }
}

/**
 * Rename a folder, and try again for about 10 s while another program holds a file in it, as a virus scanner on Windows
 * holds files that were just written.
 * @param from - absolute folder.
 * @param to - its new path, where nothing is.
 * @throws the last attempt's error.
 */
export async function moveFolder(from: string, to: string): Promise<void> {
  await renameHeldFolder(nodeRuntimeUnpackHost(0), from, to)
}

/**
 * Delete a file or folder that nothing needs any more, as far as the system lets it.
 * @param path - absolute path; nothing has to be there.
 * @returns once it is gone, or stays because a program holds a file in it.
 */
export async function removeUnneeded(path: string): Promise<void> {
  try {
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    // Windows refuses to delete a file that a program has open; what stays takes space and breaks nothing.
    void error
  }
}

/**
 * Parse JSON that another program wrote.
 * @param text - the text, which may be cut off or no JSON at all.
 * @returns the value, or undefined for such text.
 */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (_invalid) {
    // Text that another program is still writing, or that is no JSON, holds no value.
    return undefined
  }
}
