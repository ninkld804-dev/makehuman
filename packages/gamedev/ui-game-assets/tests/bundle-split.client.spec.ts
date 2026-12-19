/**
 * The Assets tab's browser artifacts: the startup bundle loads the viewer chunk on demand, and every chunk that the
 * package entry or the viewer requires at once is one the startup bundle carries and the requiring registration names in
 * its `deps`, so the Client module loader registers it before the factory that requires it runs.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

const lib = join(resolve(import.meta.dirname, '..'), 'lib')
const entryPath = join(lib, 'client.js')
const viewerPath = join(lib, 'client.viewer.js')

/** A registration a bundle file hands the Client module loader; the package entry carries no `chunk`. */
interface Registration {
  readonly id: string
  readonly chunk?: string
  readonly deps?: readonly string[]
}

/**
 * Run a bundle file against a recording module loader.
 * @param path - the bundle file.
 * @returns the registrations it made, in order.
 */
function registrations(path: string): Registration[] {
  const made: Registration[] = []
  runInNewContext(readFileSync(path, 'utf8'), { window: { __ModuleLoader__: { load: (entry: Registration) => { made.push(entry) } } } })
  return made
}

/** The package chunks a bundle requires at once. */
function chunksRequired(code: string): string[] {
  return [...code.matchAll(/\brequire\((["'`])(\.\/client[^"'`/]*\.js)\1\)/gu)].map(match => match[2] ?? '')
}

describe('Assets tab client artifacts', () => {
  it.skipIf(!existsSync(entryPath))('loads the viewer chunk on demand, and carries every chunk required at once in the startup bundle', () => {
    const entry = readFileSync(entryPath, 'utf8')
    const loaded = [...entry.matchAll(/\brequire\.async\((["'`])(\.\/client[^"'`/]*\.js)\1\)/gu)].map(match => match[2])
    expect([...new Set(loaded)]).toEqual(['./client.viewer.js'])

    const started = registrations(entryPath)
    const carried = started.flatMap(registration => registration.chunk === undefined ? [] : [`./${registration.chunk}`])
    expect(carried).not.toContain('./client.viewer.js')
    const packageEntries = started.filter(registration => registration.chunk === undefined)
    expect(packageEntries).toHaveLength(1)
    const viewerCode = readFileSync(viewerPath, 'utf8')
    const [viewer, ...others] = registrations(viewerPath)
    expect(others).toEqual([])
    expect(viewer?.chunk).toBe('client.viewer.js')
    for (const [registration, code] of [[packageEntries[0], entry], [viewer, viewerCode]] as const) {
      const required = [...new Set(chunksRequired(code))].sort()
      expect(required.filter(chunk => !carried.includes(chunk))).toEqual([])
      expect([...registration?.deps ?? []].sort()).toEqual(required)
    }
  })
})
