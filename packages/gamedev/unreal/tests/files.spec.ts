import { chmod, mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { exists, isNodeErrno, listFolder, moveFolder, parseJson, removeUnneeded } from '../src/files.ts'
import { scratch, writeFiles } from './scratch.ts'

/** A path that no file system accepts, whose failure is none of the expected ones. */
const TOO_LONG = `/${'x'.repeat(5000)}`

describe('file helpers', () => {
  it('lists a folder in name order, and nothing for one that is absent or a file', async () => {
    const folder = await scratch()
    await writeFile(join(folder, 'b.txt'), '')
    await mkdir(join(folder, 'c'))
    await writeFile(join(folder, 'a.txt'), '')
    expect((await listFolder(folder)).map(entry => entry.name)).toEqual(['a.txt', 'b.txt', 'c'])
    expect(await listFolder(join(folder, 'absent'))).toEqual([])
    expect(await listFolder(join(folder, 'a.txt'))).toEqual([])
    await expect(listFolder(TOO_LONG)).rejects.toMatchObject({ code: 'ENAMETOOLONG' })
  })

  it('tells files from folders', async () => {
    const folder = await scratch()
    await writeFile(join(folder, 'file'), '')
    expect([await exists(join(folder, 'file'), 'file'), await exists(join(folder, 'file'), 'folder')]).toEqual([true, false])
    expect([await exists(folder, 'file'), await exists(folder, 'folder')]).toEqual([false, true])
    expect(await exists(join(folder, 'absent'), 'file')).toBe(false)
    await expect(exists(TOO_LONG, 'file')).rejects.toMatchObject({ code: 'ENAMETOOLONG' })
  })

  it('recognizes file system errors by their codes', () => {
    expect(isNodeErrno(Object.assign(new Error('gone'), { code: 'ENOENT' }), 'EACCES', 'ENOENT')).toBe(true)
    expect(isNodeErrno(Object.assign(new Error('gone'), { code: 'ENOENT' }), 'EACCES')).toBe(false)
    expect(isNodeErrno(Object.assign(new Error('odd'), { code: 5 }), 'ENOENT')).toBe(false)
    expect(isNodeErrno(new Error('plain'), 'ENOENT')).toBe(false)
    expect(isNodeErrno('ENOENT', 'ENOENT')).toBe(false)
  })

  it('moves a folder with what it holds', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'from/a/b.txt': 'b' })
    await moveFolder(join(folder, 'from'), join(folder, 'to'))
    expect(await readdir(folder)).toEqual(['to'])
    expect(await readdir(join(folder, 'to', 'a'))).toEqual(['b.txt'])
    await expect(moveFolder(join(folder, 'from'), join(folder, 'other'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('deletes what nothing needs, and leaves what it may not delete', async () => {
    const folder = await scratch()
    await writeFiles(folder, { 'old/a.txt': '', 'held/a.txt': '' })
    await removeUnneeded(join(folder, 'old'))
    await removeUnneeded(join(folder, 'old'))
    await chmod(join(folder, 'held'), 0o500)
    onTestFinished(() => chmod(join(folder, 'held'), 0o700))
    await removeUnneeded(join(folder, 'held'))
    expect(await readdir(folder)).toEqual(['held'])
  })

  it('reads JSON, and nothing from a text that is none', () => {
    expect(parseJson('{"a":[1]}')).toEqual({ a: [1] })
    expect(parseJson('{"a":')).toBeUndefined()
  })
})
