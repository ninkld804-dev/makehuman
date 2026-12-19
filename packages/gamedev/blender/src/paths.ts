/**
 * Path arguments of the Blender tools: absolute paths of at most {@link PATH_MAX} characters, checked before a request
 * reaches Blender.
 * @module
 */
import { isAbsolute } from 'node:path'
import { z } from 'zod'

/** Most characters of a path argument. */
export const PATH_MAX = 4096

function absolute(): z.ZodString {
  return z.string().min(1).max(PATH_MAX).refine(value => isAbsolute(value), 'must be an absolute path')
}

/**
 * An absolute path argument.
 * @param description - what the path names, for the model.
 * @returns the schema.
 */
export function absolutePath(description: string): z.ZodString {
  return absolute().describe(description)
}

/**
 * An absolute path argument whose name ends in `extension`, in any letter case.
 * @param description - what the path names, for the model.
 * @param extension - the ending in lower case, such as `.glb`.
 * @returns the schema.
 */
export function absoluteFile(description: string, extension: string): z.ZodString {
  return absolute().refine(value => value.toLowerCase().endsWith(extension), `must end in ${extension}`).describe(description)
}
