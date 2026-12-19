/** The closed list of failure codes a usage report names, and what counts as `other`. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { FAILURE_CODES, OTHER_FAILURE, failureCode } from '../src/failures.ts'

const PACKAGES = fileURLToPath(new URL('../../..', import.meta.url))
const LIST = fileURLToPath(new URL('../src/failures.ts', import.meta.url))

/** The TypeScript files under a source folder. */
function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/u.test(entry.name) ? [path] : []
  })
}

/** Every quoted word of capitals, digits, and underscores in the packages' sources, except in the list's own file. */
function quotedCodes(): Set<string> {
  const codes = new Set<string>()
  for (const group of readdirSync(PACKAGES, { withFileTypes: true })) {
    if (!group.isDirectory()) continue
    for (const pkg of readdirSync(join(PACKAGES, group.name), { withFileTypes: true })) {
      const src = join(PACKAGES, group.name, pkg.name, 'src')
      if (!pkg.isDirectory() || !existsSync(src)) continue
      for (const file of sourceFiles(src)) {
        if (file === LIST) continue
        for (const [, code] of readFileSync(file, 'utf8').matchAll(/['"`]([A-Z][A-Z0-9_]*)['"`]/gu)) {
          if (code !== undefined) codes.add(code)
        }
      }
    }
  }
  return codes
}

describe('the failure codes', () => {
  it('names each code once, as a code is written, and never a cancellation', () => {
    expect(new Set(FAILURE_CODES).size).toBe(FAILURE_CODES.length)
    for (const code of FAILURE_CODES) expect(code).toMatch(/^[A-Z][A-Z0-9_]{0,63}$/u)
    expect(FAILURE_CODES).not.toContain(TOOL_ABORTED)
    expect(FAILURE_CODES).not.toContain(TOOL_ABORTED_BEFORE_DISPATCH)
  })

  it('keeps a listed code and counts any other value as other', () => {
    expect(failureCode('SCRIPT_ERROR')).toBe('SCRIPT_ERROR')
    expect(failureCode('GODOT_TOO_MANY_RUNS')).toBe('GODOT_TOO_MANY_RUNS')
    for (const value of [undefined, '', 'script_error', 'SCRIPT_ERROR ', 'ACME_QUOTA_EXCEEDED', TOOL_ABORTED, 'other']) {
      expect(failureCode(value)).toBe(OTHER_FAILURE)
    }
  })

  // A code that a tool renames would otherwise count as `other` from then on, with the list naming the old one.
  it('lists only codes that the packages raise', () => {
    const raised = quotedCodes()
    expect(FAILURE_CODES.filter(code => !raised.has(code))).toEqual([])
  })
})
