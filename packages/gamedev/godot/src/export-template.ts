/**
 * Godot export templates: the engine builds that exports pack with a project. The Web export uses
 * `web_nothreads_release.zip`, the single-threaded release build for the browser; desktop exports use
 * `windows_release_x86_64.exe` and `macos.zip`; dedicated server exports use `linux_release.x86_64`. Godot ships them
 * only inside its export templates archive (about 1.4 GB for every platform), and WASD Engine publishes its build of the
 * Web template in an archive of the same layout, so a manager reads an archive's ZIP directory with HTTP range requests
 * and downloads only its template entry (about 10 MB for the Web, 37 MB for Windows, 118 MB for macOS, 30 MB for a
 * Linux server), then checks its size, CRC-32, and the SHA-256 the configuration pins before it publishes
 * `<dataRoot>/templates/<sha256><extension>` under a file lock. A configured path replaces the download.
 * @module @deepseek-ai/dsh-godot/src/export-template
 */
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { pipeline } from 'node:stream/promises'
import { createInflateRaw, crc32 } from 'node:zlib'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { untilAborted } from './abort.ts'
import { download, MOVE_LOCK_WAIT_MS, removeUnneeded, renameHeld, type DownloadHost, type Transfer } from './download.ts'
import { GODOT_ERROR } from './errors.ts'

/** One template of the plugin configuration. */
export interface ExportTemplateSettings {
  /** Absolute plugin data folder; downloaded templates live in its `templates/` folder. */
  readonly dataRoot: string
  /** The platform the template builds for, as messages name it: `Web`, `Windows`, `macOS`, or `Linux server`. */
  readonly platform: string
  /**
   * Prefix of the template's configuration fields, which messages name: `webTemplate`, `windowsTemplate`,
   * `macosTemplate`, or `serverTemplate`.
   */
  readonly field: string
  /** Godot export templates archive (`.tpz`, a ZIP file) that holds the template. */
  readonly archiveUrl: string
  /** Path of the template inside that archive. */
  readonly entry: string
  /** Lowercase hex SHA-256 the extracted template must have. */
  readonly sha256: string
  /** Absolute template file to use instead of downloading one; empty when unset. */
  readonly path: string
  /** File name extension of the downloaded template, such as `.zip`, `.exe`, or `.x86_64`. */
  readonly extension: string
}

/** A template download or configuration failure with an actionable message. Its code is `GODOT_EXPORT_TEMPLATE`. */
export class GodotTemplateError extends HarnessError {
  override name = 'GodotTemplateError'

  /**
   * @param message - why, for the model.
   * @param options - the failure that caused it.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, GODOT_ERROR.exportTemplate, options)
  }
}

/** The tail read first: the end-of-directory record plus the largest archive comment. */
const TAIL_BYTES = 65_536 + 22
const END_OF_DIRECTORY = 0x06054b50
const ZIP64_LOCATOR = 0x07064b50
const ZIP64_END_OF_DIRECTORY = 0x06064b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50

/** A ZIP directory entry's location and checks. */
interface ArchiveEntry {
  readonly method: number
  readonly crc: number
  readonly compressedSize: number
  readonly size: number
  readonly localHeaderOffset: number
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    // A missing or unreadable path is not a usable template.
    return false
  }
}

/** Resolves, and on first use downloads, one export template. */
export class ExportTemplateManager {
  private pending: Promise<string> | undefined

  /**
   * @param settings - template configuration.
   * @param host - HTTP client, waits, and renames.
   */
  constructor(private readonly settings: ExportTemplateSettings, private readonly host: DownloadHost) {}

  /**
   * The path of the downloaded template.
   * @returns where a downloaded template lives, named after its pinned SHA-256.
   */
  installedPath(): string {
    return join(this.settings.dataRoot, 'templates', `${this.settings.sha256}${this.settings.extension}`)
  }

  /**
   * The template file, downloading it once when neither a configured nor a downloaded one exists. Concurrent calls
   * share one download.
   * @param signal - stops this caller's wait; a download another caller shares continues.
   * @returns the absolute template path.
   * @throws {GodotTemplateError} when the configured file is missing, or the download fails or does not match.
   */
  async resolve(signal: AbortSignal): Promise<string> {
    if (this.settings.path !== '') {
      if (!await isFile(this.settings.path)) {
        throw new GodotTemplateError(`The configured ${this.settings.platform} export template ${this.settings.path} is not a file.`)
      }
      return this.settings.path
    }
    const installed = this.installedPath()
    if (await isFile(installed)) return installed
    this.pending ??= this.install().finally(() => { this.pending = undefined })
    return await untilAborted(this.pending, signal)
  }

  private async install(): Promise<string> {
    const destination = this.installedPath()
    const folder = join(this.settings.dataRoot, 'templates')
    await mkdir(folder, { recursive: true })
    // The download outlives any one caller, so no caller's signal ends it.
    const { signal } = new AbortController()
    const staging = join(folder, `.download-${randomUUID()}${this.settings.extension}`)
    try {
      await this.fetchTemplate(staging, signal)
      await withFileLock(destination, async () => {
        if (await isFile(destination)) return
        await renameHeld(this.host, staging, destination, signal)
      }, { waitMs: MOVE_LOCK_WAIT_MS })
      return destination
    } finally {
      await removeUnneeded(staging)
    }
  }

  /**
   * Receive bytes `start` to `end` of the archive. Ranges are always explicit: GitHub's release storage answers a
   * suffix range (`bytes=-N`) with 501, so the archive's size comes from a first one-byte range.
   * @param receive - consumes the bytes; it also gets the size of the whole archive.
   */
  private async range<T>(
    start: number, end: number, signal: AbortSignal, receive: (transfer: Transfer, total: number) => Promise<T>,
  ): Promise<T> {
    const url = this.settings.archiveUrl
    return await download(this.host, {
      what: 'the Godot export templates', url, headers: { range: `bytes=${start}-${end}` },
      failed: (message, options) => new GodotTemplateError(message, options),
    }, signal, async (transfer) => {
      const { response } = transfer
      const total = Number(/\/(\d+)$/u.exec(response.headers.get('content-range') ?? '')?.[1])
      if (response.status === 206 && Number.isSafeInteger(total)) return await receive(transfer, total)
      await response.body?.cancel()
      throw new GodotTemplateError(response.status === 206
        ? `The server of ${url} answered a range request without the archive's size.`
        : `The server of ${url} does not answer range requests, so only the ${this.settings.platform} template cannot be downloaded. Extract ${this.settings.entry} from the archive and set ${this.settings.field}Path in the Godot plugin configuration.`)
    })
  }

  private async bytes(start: number, end: number, signal: AbortSignal): Promise<Buffer> {
    const data = await this.range(start, end, signal, ({ chunks }) => buffer(chunks))
    if (data.length !== end - start + 1) throw new GodotTemplateError('The Godot export templates archive answered a range request with the wrong length.')
    return data
  }

  private async findEntry(signal: AbortSignal): Promise<ArchiveEntry> {
    const size = await this.range(0, 0, signal, async ({ chunks }, total) => {
      await buffer(chunks)
      return total
    })
    const tailStart = Math.max(0, size - TAIL_BYTES)
    const tailBytes = await this.bytes(tailStart, size - 1, signal)
    const end = tailBytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (end < 0 || tailBytes.readUInt32LE(end) !== END_OF_DIRECTORY) throw new GodotTemplateError('The Godot export templates archive is not a ZIP file.')
    let entries = tailBytes.readUInt16LE(end + 10)
    let directorySize = tailBytes.readUInt32LE(end + 12)
    let directoryOffset = tailBytes.readUInt32LE(end + 16)
    if (directoryOffset === 0xffffffff || entries === 0xffff) {
      const locator = end - 20
      if (locator < 0 || tailBytes.readUInt32LE(locator) !== ZIP64_LOCATOR) throw new GodotTemplateError('The Godot export templates archive has a damaged ZIP64 directory.')
      const recordStart = Number(tailBytes.readBigUInt64LE(locator + 8))
      const record = await this.bytes(recordStart, recordStart + 55, signal)
      if (record.readUInt32LE(0) !== ZIP64_END_OF_DIRECTORY) throw new GodotTemplateError('The Godot export templates archive has a damaged ZIP64 directory.')
      entries = Number(record.readBigUInt64LE(32))
      directorySize = Number(record.readBigUInt64LE(40))
      directoryOffset = Number(record.readBigUInt64LE(48))
    }
    const directory = directoryOffset >= tailStart
      ? tailBytes.subarray(directoryOffset - tailStart, directoryOffset - tailStart + directorySize)
      : await this.bytes(directoryOffset, directoryOffset + directorySize - 1, signal)
    let position = 0
    for (let index = 0; index < entries && position + 46 <= directory.length; index++) {
      if (directory.readUInt32LE(position) !== DIRECTORY_ENTRY) break
      const nameLength = directory.readUInt16LE(position + 28)
      const extraLength = directory.readUInt16LE(position + 30)
      const commentLength = directory.readUInt16LE(position + 32)
      const name = directory.toString('utf8', position + 46, position + 46 + nameLength)
      if (name === this.settings.entry) {
        if (directory.readUInt32LE(position + 42) === 0xffffffff) throw new GodotTemplateError(`The Godot export templates archive stores the ${this.settings.platform} template past 4 GB, which needs ZIP64 entry support.`)
        return {
          method: directory.readUInt16LE(position + 10),
          crc: directory.readUInt32LE(position + 16),
          compressedSize: directory.readUInt32LE(position + 20),
          size: directory.readUInt32LE(position + 24),
          localHeaderOffset: directory.readUInt32LE(position + 42),
        }
      }
      position += 46 + nameLength + extraLength + commentLength
    }
    throw new GodotTemplateError(`The Godot export templates archive has no ${this.settings.entry}.`)
  }

  private async fetchTemplate(destination: string, signal: AbortSignal): Promise<void> {
    const entry = await this.findEntry(signal)
    if (entry.method !== 0 && entry.method !== 8) throw new GodotTemplateError(`${this.settings.entry} uses a ZIP compression method other than store or deflate.`)
    const header = await this.bytes(entry.localHeaderOffset, entry.localHeaderOffset + 29, signal)
    if (header.readUInt32LE(0) !== LOCAL_HEADER) throw new GodotTemplateError('The Godot export templates archive has a damaged entry header.')
    const dataStart = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
    const platform = this.settings.platform
    await this.range(dataStart, dataStart + entry.compressedSize - 1, signal, async (transfer) => {
      const digest = createHash('sha256')
      let checksum = 0
      let size = 0
      const check = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          size += chunk.length
          if (size > entry.size) {
            callback(new GodotTemplateError(`${entry.size} bytes were expected of the ${platform} export template, and more arrived.`))
            return
          }
          digest.update(chunk)
          checksum = crc32(chunk, checksum)
          callback(null, chunk)
        },
      })
      const sink = createWriteStream(destination, { mode: 0o644 })
      if (entry.method === 8) await pipeline(transfer.chunks, createInflateRaw(), check, sink, { signal: transfer.signal })
      else await pipeline(transfer.chunks, check, sink, { signal: transfer.signal })
      if (size !== entry.size || checksum >>> 0 !== entry.crc) throw new GodotTemplateError(`The downloaded ${platform} export template is damaged.`)
      if (digest.digest('hex') !== this.settings.sha256) {
        throw new GodotTemplateError(`The downloaded ${platform} export template does not match the SHA-256 the Godot plugin configuration pins; set ${this.settings.field}Sha256 for the configured runtime version.`)
      }
    })
  }
}
