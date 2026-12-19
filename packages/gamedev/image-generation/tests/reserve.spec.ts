/**
 * A call's hold on the files it writes: an empty file at each new path, given up with the folders it made when the
 * call did not write it, kept once another writer changed it, and given up in the reverse of the order taken, every
 * release running when one of them fails.
 */
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { releaseAll, reserveNumbered, reservePath, type Reservation } from '../src/reserve.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function folder(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'dsh-image-reserve-'))
  return root
}

describe('reservations', () => {
  it('holds a new path with an empty file, and gives it up with the folders it made', async () => {
    const work = await folder()
    const path = join(work, 'art', 'items', 'coin.png')
    const held = await reservePath(path, 'art/items/coin.png', false)
    expect(held.replaced).toBe(false)
    expect(await readdir(join(work, 'art', 'items'))).toEqual(['coin.png'])
    await expect(reservePath(path, 'art/items/coin.png', false)).rejects.toThrow('art/items/coin.png already exists as an empty file')
    await releaseAll([held])
    expect(await readdir(work)).toEqual([])
  })

  it('keeps a file that another writer changed, and the folders that hold it', async () => {
    const work = await folder()
    const path = join(work, 'art', 'coin.png')
    const held = await reservePath(path, 'art/coin.png', false)
    await writeFile(path, 'written')
    await releaseAll([held])
    expect(await readdir(join(work, 'art'))).toEqual(['coin.png'])
  })

  it('takes the first free number of a picture in a folder', async () => {
    const work = await folder()
    const first = await reserveNumbered(join(work, 'sheets'), 'icons')
    const second = await reserveNumbered(join(work, 'sheets'), 'icons')
    expect([first.path, second.path]).toEqual([join(work, 'sheets', 'icons-1.jpg'), join(work, 'sheets', 'icons-2.jpg')])
    await releaseAll([first, second])
    expect(existsSync(join(work, 'sheets'))).toBe(false)
  })

  it('gives up reservations last first, and runs every release when one fails', async () => {
    const released: number[] = []
    const reservation = (number: number): Reservation => ({
      path: `/held/${String(number)}`,
      replaced: false,
      release: async () => {
        released.push(number)
        if (number === 2) throw new Error('EPERM: operation not permitted')
      },
    })
    await expect(releaseAll([1, 2, 3].map(reservation))).resolves.toBeUndefined()
    expect(released).toEqual([3, 2, 1])
  })
})
