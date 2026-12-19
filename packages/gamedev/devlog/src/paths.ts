/**
 * Path checks of the devlog: whether a path names a Windows network share, which a check would reach over the network,
 * and where a path lies inside a folder.
 * @module @deepseek-ai/dsh-devlog/src/paths
 */
import { isAbsolute, relative, sep } from 'node:path'

/**
 * Whether a path names a Windows network share, as `\\server\share` or `//server/share`.
 * @param path - the path.
 * @returns whether it does.
 */
export function isNetworkShare(path: string): boolean {
  return /^[\\/]{2}/u.test(path)
}

/**
 * Where a path lies inside a folder.
 * @param folder - the folder.
 * @param path - the path, absolute like the folder.
 * @returns the path relative to the folder with `/` separators, empty for the folder itself, or undefined outside it.
 */
export function insideFolder(folder: string, path: string): string | undefined {
  const steps = relative(folder, path)
  const outside = steps === '..' || steps.startsWith(`..${sep}`) || isAbsolute(steps)
  return outside ? undefined : steps.split(sep).join('/')
}
