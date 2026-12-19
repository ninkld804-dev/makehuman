/** A template download reads only the template's entry of the export templates archive and checks it. */
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync, crc32 } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import type { DownloadHost } from '../src/download.ts'
import { ExportTemplateManager, GodotTemplateError, type ExportTemplateSettings } from '../src/export-template.ts'

const ENTRY = 'templates/web_nothreads_release.zip'
const TEMPLATE = Buffer.from('PK fake web template '.repeat(400))
const SHA256 = createHash('sha256').update(TEMPLATE).digest('hex')
const URL_ = 'https://example.test/Godot_v4.7.2-stable_export_templates.tpz'

interface ArchiveOptions {
  /** Keep the entries as they are instead of deflating them. */
  readonly stored?: boolean
  /** Name the directory's place in the ZIP64 records, as an archive over 4 GB does, and change those records. */
  readonly zip64?: (end: Buffer, locator: Buffer) => void
  /** Bytes of the archive's comment, which moves the directory away from the archive's end. */
  readonly comment?: number
  /** Change the record of each entry in the directory. */
  readonly record?: (record: Buffer) => void
  /** Change the header before each entry's bytes. */
  readonly header?: (header: Buffer) => void
}

/** A ZIP archive of `entries`, deflated, as Godot's export templates archive is. */
function archive(entries: Record<string, Buffer>, options: ArchiveOptions = {}): Buffer {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  const method = options.stored === true ? 0 : 8
  let offset = 0
  for (const [name, data] of Object.entries(entries)) {
    const packed = options.stored === true ? data : deflateRawSync(data)
    const encoded = Buffer.from(name)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(method, 8)
    header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(packed.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(encoded.length, 26)
    options.header?.(header)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(method, 10)
    record.writeUInt32LE(crc32(data), 16)
    record.writeUInt32LE(packed.length, 20)
    record.writeUInt32LE(data.length, 24)
    record.writeUInt16LE(encoded.length, 28)
    record.writeUInt32LE(offset, 42)
    options.record?.(record)
    parts.push(header, encoded, packed)
    directory.push(record, encoded)
    offset += header.length + encoded.length + packed.length
  }
  const central = Buffer.concat(directory)
  const count = Object.keys(entries).length
  const records: Buffer[] = []
  if (options.zip64 !== undefined) {
    const end = Buffer.alloc(56)
    end.writeUInt32LE(0x06064b50, 0)
    end.writeBigUInt64LE(BigInt(count), 32)
    end.writeBigUInt64LE(BigInt(central.length), 40)
    end.writeBigUInt64LE(BigInt(offset), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(offset + central.length), 8)
    options.zip64(end, locator)
    records.push(end, locator)
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(options.zip64 === undefined ? count : 0xffff, 8)
  end.writeUInt16LE(options.zip64 === undefined ? count : 0xffff, 10)
  end.writeUInt32LE(options.zip64 === undefined ? central.length : 0xffffffff, 12)
  end.writeUInt32LE(options.zip64 === undefined ? offset : 0xffffffff, 16)
  end.writeUInt16LE(options.comment ?? 0, 20)
  return Buffer.concat([...parts, central, ...records, end, Buffer.alloc(options.comment ?? 0)])
}

/** A server of one file that answers range requests, and what it sent. */
interface RangeServer extends DownloadHost {
  sent: number
  requests: number
  readonly waits: number[]
}

/**
 * Serve a file.
 * @param body - the file.
 * @param answer - answers in place of the server when it returns a response, from the number of the request and its range.
 * @returns the server, whose renames are real and whose waits only count.
 */
function rangeServer(
  body: Buffer, answer: (request: number, start: number, end: number) => Response | undefined = () => undefined,
): RangeServer {
  const server: RangeServer = {
    sent: 0,
    requests: 0,
    waits: [],
    rename,
    wait: async (milliseconds) => { server.waits.push(milliseconds) },
    fetch: async (_url, init) => {
      const range = /^bytes=(\d+)-(\d+)$/u.exec(init.headers.range as string)
      // GitHub's release storage refuses suffix ranges (bytes=-N), so this server does too.
      if (range === null) return new Response('Not Implemented', { status: 501 })
      const [start, end] = range.slice(1).map(Number) as [number, number]
      const other = answer(++server.requests, start, end)
      if (other !== undefined) return other
      const slice = body.subarray(start, end + 1)
      server.sent += slice.length
      return new Response(new Uint8Array(slice), { status: 206, headers: { 'content-range': `bytes ${start}-${end}/${body.length}` } })
    },
  }
  return server
}

/** A server that always answers with the whole file. */
const wholeFileServer = (body: Buffer): RangeServer => rangeServer(body, () => new Response(new Uint8Array(body), { status: 200 }))

const folders: string[] = []
afterEach(async () => {
  await Promise.all(folders.splice(0).map(folder => rm(folder, { recursive: true, force: true })))
})

async function settings(overrides: Partial<ExportTemplateSettings> = {}): Promise<ExportTemplateSettings> {
  const dataRoot = await mkdtemp(join(tmpdir(), 'dsh-godot-template-'))
  folders.push(dataRoot)
  return { dataRoot, platform: 'Web', field: 'webTemplate', archiveUrl: URL_, entry: ENTRY, sha256: SHA256, path: '', extension: '.zip', ...overrides }
}

const signal = new AbortController().signal

describe('ExportTemplateManager', () => {
  it('downloads only the template entry, publishes it once, and reuses it', async () => {
    const body = archive({ 'templates/version.txt': Buffer.from('4.7.2.stable'), [ENTRY]: TEMPLATE, 'templates/linux_release.x86_64': randomBytes(400_000) })
    const server = rangeServer(body)
    const manager = new ExportTemplateManager(await settings(), server)
    const [first, second] = await Promise.all([manager.resolve(signal), manager.resolve(signal)])
    expect(first).toBe(second)
    expect(first).toBe(manager.installedPath())
    expect(await readFile(first)).toEqual(TEMPLATE)
    expect(server.sent).toBeLessThan(body.length / 2)
    const requests = server.requests
    expect(await manager.resolve(signal)).toBe(first)
    expect(server.requests).toBe(requests)
  })

  it.each<[string, ArchiveOptions]>([
    ['with entries that are not compressed', { stored: true }],
    ['whose directory is named by the ZIP64 records', { zip64: () => {} }],
    ['whose directory lies before its last 64 KB', { comment: 65_535 }],
  ])('reads an archive %s', async (_case, options) => {
    const body = archive({ 'templates/version.txt': Buffer.from('4.7.2.stable'), [ENTRY]: TEMPLATE }, options)
    const manager = new ExportTemplateManager(await settings(), rangeServer(body))
    expect(await readFile(await manager.resolve(signal))).toEqual(TEMPLATE)
  })

  it('keeps one template when two processes download it at once', async () => {
    const shared = await settings()
    const servers = [1, 2].map(() => rangeServer(archive({ [ENTRY]: TEMPLATE })))
    const [first, second] = await Promise.all(servers.map(server => new ExportTemplateManager(shared, server).resolve(signal)))
    expect(first).toBe(second)
    expect(servers.every(server => server.sent > 0)).toBe(true)
    expect(await readdir(join(shared.dataRoot, 'templates'))).toEqual([`${SHA256}.zip`])
  })

  it('asks for a range again when the server failed it, and renames the template again while another program holds it', async () => {
    const busy = (request: number): Response | undefined => request === 2 || request === 5 ? new Response(null, { status: 503 }) : undefined
    const server = rangeServer(archive({ [ENTRY]: TEMPLATE }), busy)
    let refusals = 1
    const manager = new ExportTemplateManager(await settings(), {
      ...server,
      rename: async (from, to) => {
        if (refusals-- > 0) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        await rename(from, to)
      },
    })
    expect(await readFile(await manager.resolve(signal))).toEqual(TEMPLATE)
    expect(server.waits).toEqual([1000, 1000, 100])
  })

  it('refuses a template whose SHA-256 differs from the pinned one', async () => {
    const manager = new ExportTemplateManager(await settings({ sha256: '0'.repeat(64) }), rangeServer(archive({ [ENTRY]: TEMPLATE })))
    await expect(manager.resolve(signal)).rejects.toThrow(/Web export template does not match the SHA-256[\s\S]*webTemplateSha256/u)
  })

  it('explains a server without range requests instead of downloading the whole archive', async () => {
    const manager = new ExportTemplateManager(await settings(), wholeFileServer(archive({ [ENTRY]: TEMPLATE })))
    await expect(manager.resolve(signal)).rejects.toThrow(/does not answer range requests[\s\S]*webTemplatePath/u)
  })

  it.each<[string, Buffer, RegExp]>([
    ['has no such template', archive({ 'templates/version.txt': Buffer.from('x') }), /has no templates\/web_nothreads_release\.zip/u],
    ['is not a ZIP file', Buffer.from('<html>'), /is not a ZIP file/u],
    ['has a damaged directory', archive({ [ENTRY]: TEMPLATE }, { record: (record) => { record.writeUInt32LE(0, 0) } }), /has no templates\//u],
    ['has a damaged ZIP64 locator', archive({ [ENTRY]: TEMPLATE }, { zip64: (_end, locator) => { locator.writeUInt32LE(0, 0) } }), /damaged ZIP64 directory/u],
    ['has no room for a ZIP64 locator', archive({ [ENTRY]: TEMPLATE }, { zip64: () => {}, comment: 65_535 }), /damaged ZIP64 directory/u],
    ['has a damaged ZIP64 record', archive({ [ENTRY]: TEMPLATE }, { zip64: (end) => { end.writeUInt32LE(0, 0) } }), /damaged ZIP64 directory/u],
    ['keeps the template past 4 GB', archive({ [ENTRY]: TEMPLATE }, { record: (record) => { record.writeUInt32LE(0xffffffff, 42) } }), /past 4 GB/u],
    ['compresses the template in another way', archive({ [ENTRY]: TEMPLATE }, { record: (record) => { record.writeUInt16LE(12, 10) } }), /other than store or deflate/u],
    ['has a damaged entry header', archive({ [ENTRY]: TEMPLATE }, { header: (header) => { header.writeUInt32LE(0, 0) } }), /damaged entry header/u],
    ['holds more than the directory says', archive({ [ENTRY]: TEMPLATE }, { record: (record) => { record.writeUInt32LE(5, 24) } }), /5 bytes were expected of the Web export template/u],
    ['holds other bytes than the directory says', archive({ [ENTRY]: TEMPLATE }, { record: (record) => { record.writeUInt32LE(1, 16) } }), /Web export template is damaged/u],
  ])('reports an archive that %s and leaves nothing behind', async (_case, body, message) => {
    const base = await settings()
    const failure = new ExportTemplateManager(base, rangeServer(body)).resolve(signal)
    await expect(failure).rejects.toBeInstanceOf(GodotTemplateError)
    await expect(failure).rejects.toThrow(message)
    expect(await readdir(join(base.dataRoot, 'templates'))).toEqual([])
  })

  it.each<[string, () => Response, RegExp]>([
    ['has no such file', () => new Response('Not Found', { status: 404 }), /Downloading the Godot export templates from https:\/\/example\.test\/.* failed with HTTP 404/u],
    ['does not tell the size of the archive', () => new Response('P', { status: 206 }), /without the archive's size/u],
    ['answers a range with fewer bytes', () => new Response('P', { status: 206, headers: { 'content-range': 'bytes 0-0/900000' } }), /with the wrong length/u],
  ])('reports a server that %s', async (_case, answer, message) => {
    const manager = new ExportTemplateManager(await settings(), rangeServer(Buffer.alloc(0), answer))
    await expect(manager.resolve(signal)).rejects.toThrow(message)
  })

  it('uses a configured template without downloading, and refuses a missing one', async () => {
    const base = await settings()
    const path = join(base.dataRoot, 'mine.zip')
    await writeFile(path, 'zip')
    const server = rangeServer(Buffer.alloc(0))
    expect(await new ExportTemplateManager({ ...base, path }, server).resolve(signal)).toBe(path)
    expect(server.requests).toBe(0)
    await expect(new ExportTemplateManager({ ...base, path: join(base.dataRoot, 'missing.zip') }, server).resolve(signal)).rejects.toThrow(/is not a file/u)
  })

  it('names a desktop template after its own SHA-256 and extension, and its own fields in messages', async () => {
    const exe = Buffer.from('MZ fake windows template '.repeat(300))
    const entry = 'templates/windows_release_x86_64.exe'
    const sha256 = createHash('sha256').update(exe).digest('hex')
    const body = archive({ [ENTRY]: TEMPLATE, [entry]: exe })
    const windows = await settings({ platform: 'Windows', field: 'windowsTemplate', entry, sha256, extension: '.exe' })
    const manager = new ExportTemplateManager(windows, rangeServer(body))
    const path = await manager.resolve(signal)
    expect(path).toBe(join(windows.dataRoot, 'templates', `${sha256}.exe`))
    expect(await readFile(path)).toEqual(exe)
    const refused = new ExportTemplateManager({ ...windows, sha256: '1'.repeat(64) }, rangeServer(body))
    await expect(refused.resolve(signal)).rejects.toThrow(/Windows export template does not match[\s\S]*windowsTemplateSha256/u)
    // Another data folder has no template yet, so it asks the server, which answers without ranges.
    const elsewhere = new ExportTemplateManager({ ...windows, dataRoot: join(windows.dataRoot, 'other') }, wholeFileServer(body))
    await expect(elsewhere.resolve(signal)).rejects.toThrow(/only the Windows template[\s\S]*windowsTemplatePath/u)
  })
})
