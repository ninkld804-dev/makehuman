/**
 * The Git lookup of the version stores: a Git found is kept, and a search that found none runs again once the wait
 * between searches passed, so Git installed while WASD Engine runs is found.
 */
import { describe, expect, it, vi } from 'vitest'
import { retryingLookup } from '../src/git.ts'

describe('retryingLookup', () => {
  it('keeps a Git it found, and searches again after a miss once the wait has passed', async () => {
    let now = 0
    const answers: (string | undefined)[] = [undefined, '/usr/local/bin/git']
    const find = vi.fn(() => Promise.resolve(answers.shift()))
    const lookup = retryingLookup(find, 60_000, () => now)
    expect(await Promise.all([lookup(), lookup()])).toEqual([undefined, undefined])
    now = 59_999
    expect(await lookup()).toBeUndefined()
    expect(find).toHaveBeenCalledTimes(1)
    now = 60_000
    expect(await lookup()).toBe('/usr/local/bin/git')
    now = 10_000_000
    expect(await lookup()).toBe('/usr/local/bin/git')
    expect(find).toHaveBeenCalledTimes(2)
  })
})
