/**
 * The WASD Engine site's game projects API as project history calls it: requests under `/api/v1/projects` that carry
 * the signed-in account's token in `x-dsh-auth-token` and never follow a redirect, answers checked against their
 * fields, and the uploads and downloads of pack files through the links the site signs. The site keeps each
 * project's versions and packs for the account that registered it first, and decides which other projects an account
 * may download a read-only copy of; a pack's bytes go straight to storage.
 */
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { open, rm } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'

/** The signed-in site: its origin and the account's token. */
export interface AccountAccess {
  /** Origin of the WASD Engine site, such as `https://app.wasdengine.com`. */
  readonly origin: string
  /** The signed-in account's token. */
  readonly token: string
  /** The account's fingerprint, as `.wasdengine/project.json` records it, when the app knows the account's ID. */
  readonly account: string | undefined
}

/** A failed request: the HTTP status, or 0 when the site could not be reached, and the site's error code. */
export class AccountApiError extends Error {
  override name = 'AccountApiError'

  /**
   * @param status - HTTP status, or 0 for a network failure.
   * @param code - the site's error code, such as `storage_full`, or `network`.
   * @param message - what went wrong.
   * @param options - the cause.
   */
  constructor(readonly status: number, readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

const Id = z.string().min(1).max(64)
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/u)
const CommitId = z.string().regex(/^[0-9a-f]{40}$/u)
const Time = z.string().transform((value, context) => {
  const time = Date.parse(value)
  if (Number.isNaN(time)) {
    context.addIssue({ code: 'custom', message: 'not a time' })
    return z.NEVER
  }
  return time
})

const AccountVersion = z.object({
  id: CommitId,
  device_id: z.string(),
  device_name: z.string().default(''),
  based_on: CommitId.nullable().default(null),
  turn_start: CommitId.nullable().default(null),
  label: z.string().default(''),
  kind: z.string(),
  files_changed: z.number().int().default(0),
  created_at: Time,
})

/** A version the account holds. */
export type AccountVersion = z.output<typeof AccountVersion>

const Holder = z.object({ device_id: z.string(), device_name: z.string().default(''), active_at: Time.nullable().default(null), active: z.boolean() })

/** The computer that holds a project, and whether it was active within the site's idle time. */
export type AccountHolder = z.output<typeof Holder>

const AccountProject = z.object({
  id: Id,
  name: z.string(),
  updated_at: Time,
  deleted_at: Time.nullable().default(null),
  purge_at: Time.nullable().default(null),
  bytes: z.number().int().nonnegative().default(0),
  current: AccountVersion.nullable().default(null),
  holder: Holder.nullable().default(null),
  devices: z.array(z.object({
    device_id: z.string(),
    device_name: z.string().default(''),
    base_version: CommitId.nullable().default(null),
    changed_since: Time.nullable().default(null),
    waiting_bytes: z.number().int().nonnegative().default(0),
  })).default([]),
})

/** A game project the account holds. */
export type AccountProject = z.output<typeof AccountProject>

const Settings = z.object({
  quota_bytes: z.number().int().nonnegative(),
  used_bytes: z.number().int().nonnegative(),
  pending_bytes: z.number().int().nonnegative().default(0),
})

/**
 * The account's backup storage: its quota, the bytes of its complete packs, and those of its packs whose upload has not
 * finished, which count toward the quota too; 0 from a site that does not tell them.
 */
export type AccountSettings = z.output<typeof Settings>

const UploadHeaders = z.record(z.string(), z.string()).default({})

const PartNumber = z.number().int().positive()

const Upload = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('single'), url: z.url(), headers: UploadHeaders }),
  z.object({
    kind: z.literal('multipart'),
    part_bytes: z.number().int().positive(),
    parts: z.array(z.object({ number: PartNumber, url: z.url(), headers: UploadHeaders })),
    uploaded: z.array(z.object({ number: PartNumber, etag: z.string() })),
  }),
])

/**
 * Where a pack's bytes go: one link, or for a multipart upload a link for each part it lacks and the ETag of each part
 * it holds, which an earlier pass sent.
 */
export type PackUpload = z.output<typeof Upload>

/** A part of a multipart upload: its number and the ETag storage answered for it. */
export interface UploadedPart {
  readonly number: number
  readonly etag: string
}

/** A page of versions, each with its time as the site wrote it, which the next page's cursor repeats. */
const VersionPage = z.object({ versions: z.array(z.looseObject({ id: CommitId, created_at: z.string() })) })

const VersionAnswer = z.object({
  moved: z.boolean(),
  reason: z.string().nullable().default(null),
  current: AccountVersion.nullable().default(null),
})

/** Whether a new version became the account's latest, and the latest afterwards. */
export type VersionAnswer = z.output<typeof VersionAnswer>

const PackLink = z.object({ sha256: Sha256, bytes: z.number().int().positive(), url: z.url() })

const PlaytestCopy = z.object({
  project: z.object({ id: Id, name: z.string() }),
  version: z.object({ id: CommitId, label: z.string().default(''), created_at: Time }),
  packs: z.array(PackLink),
})

/** A read-only copy of a project: its name, the version to open, and links to the packs that hold it. */
export type PlaytestCopy = z.output<typeof PlaytestCopy>

const LeaseAnswer = z.object({ granted: z.boolean(), holder: Holder.nullable().default(null), previous: Holder.nullable().default(null) })

/** Whether this computer holds a project after asking for it. */
export type LeaseAnswer = z.output<typeof LeaseAnswer>

/** What a new version tells the account. */
export interface NewVersion {
  /** The version's id. */
  readonly id: string
  /** This computer's id. */
  readonly deviceId: string
  /** The version it was based on. */
  readonly basedOn: string | null
  /** For the version that ended a turn, the version saved when it started. */
  readonly turnStart: string | null
  /** Its label. */
  readonly label: string
  /** What saved it. */
  readonly kind: string
  /** Files it changed. */
  readonly filesChanged: number
  /** The packs that hold its files. */
  readonly packs: readonly string[]
  /** When present, make it the account's latest only while the latest is still this version; null when there is none. */
  readonly expectedCurrent?: string | null
}

/**
 * Read `length` bytes of a file from `start`.
 * @param file - the file.
 * @param start - the first byte.
 * @param length - the number of bytes.
 * @returns the bytes.
 */
async function readPart(file: string, start: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
  const handle = await open(file, 'r')
  try {
    const bytes = new Uint8Array(new ArrayBuffer(length))
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(bytes, offset, length - offset, start + offset)
      if (bytesRead === 0) throw new Error(`${file} ended before byte ${String(start + length)}`)
      offset += bytesRead
    }
    return bytes
  } finally {
    await handle.close()
  }
}

/**
 * What storage answered to a request it refused, for the log: the HTTP status, and the code and message of S3's error,
 * but nothing else of it, which may quote the signed link.
 * @param response - the answer.
 * @returns such as `HTTP 403 AccessDenied: Request has expired`.
 */
async function storageAnswer(response: Response): Promise<string> {
  const text = await response.text().catch(() => '')
  const code = /<Code>(\w{1,64})<\/Code>/u.exec(text)?.[1]
  const message = /<Message>([^<]{1,200})/u.exec(text)?.[1]
  return `HTTP ${String(response.status)}${code === undefined ? '' : ` ${code}`}${message === undefined ? '' : `: ${message}`}`
}

/** Milliseconds before an upload part is sent again, after a failed attempt: two attempts after the first. */
const RETRY_DELAYS_MS = [2_000, 8_000] as const

/** The most versions the site lists in one answer. */
const VERSIONS_PAGE_MAX = 200

/** The game projects API of one signed-in account. */
export class ProjectsApi {
  /**
   * @param access - the signed-in site.
   * @param timeoutMs - milliseconds one API request may take; uploads and downloads of packs are not bound by it.
   * @param signal - ends every API request, as closing the app does; uploads and downloads take their own.
   * @param fetcher - the `fetch` to use.
   */
  constructor(
    readonly access: AccountAccess, private readonly timeoutMs: number, private readonly signal: AbortSignal,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  /**
   * Register or rename this computer.
   * @param deviceId - this computer's id.
   * @param name - its name.
   * @param platform - its operating system, in Node's names.
   */
  async registerDevice(deviceId: string, name: string, platform: string): Promise<void> {
    await this.request('PUT', `devices/${encodeURIComponent(deviceId)}`, { name, platform }, z.unknown())
  }

  /**
   * Read the account's backup settings.
   * @returns the account's backup storage.
   */
  async settings(): Promise<AccountSettings> {
    return await this.request('GET', 'settings', undefined, Settings)
  }

  /**
   * List the account's game projects.
   * @returns the projects, deleted ones included.
   */
  async projects(): Promise<AccountProject[]> {
    return (await this.request('GET', '', undefined, z.object({ projects: z.array(AccountProject) }))).projects
  }

  /**
   * Register a project for the account, or rename it.
   * @param projectId - the project's id.
   * @param name - its name.
   * @returns the project.
   * @throws {@link AccountApiError} `project_owned_elsewhere` when another account registered the id.
   */
  async register(projectId: string, name: string): Promise<AccountProject> {
    return (await this.request('PUT', encodeURIComponent(projectId), { name }, z.object({ project: AccountProject }))).project
  }

  /**
   * Delete a project from the account, which keeps it in its trash until the purge.
   * @param projectId - the project's id.
   * @returns the project.
   */
  async trash(projectId: string): Promise<AccountProject> {
    return (await this.request('DELETE', encodeURIComponent(projectId), undefined, z.object({ project: AccountProject }))).project
  }

  /**
   * Restore a project from the account's trash.
   * @param projectId - the project's id.
   * @returns the project.
   * @throws {@link AccountApiError} 404 once the trash period ended.
   */
  async restore(projectId: string): Promise<AccountProject> {
    return (await this.request('POST', `${encodeURIComponent(projectId)}/restore`, {}, z.object({ project: AccountProject }))).project
  }

  /**
   * Announce a pack before its upload.
   * @param projectId - the project's id.
   * @param sha256 - the SHA-256 of the pack's bytes.
   * @param bytes - its size.
   * @param restart - whether a multipart upload of the pack starts over, without the parts storage holds of it.
   * @returns where its bytes go, or null when the account already holds it.
   */
  async createPack(projectId: string, sha256: string, bytes: number, restart = false): Promise<PackUpload | null> {
    const body = { sha256, bytes, ...(restart ? { restart } : {}) }
    const answer = await this.request('POST', `${encodeURIComponent(projectId)}/packs`, body, z.object({ upload: Upload.nullable() }))
    return answer.upload
  }

  /**
   * Finish a pack's upload; the site checks its size.
   * @param projectId - the project's id.
   * @param sha256 - the pack's SHA-256.
   * @param parts - for a multipart upload, each part's number and ETag.
   */
  async completePack(projectId: string, sha256: string, parts?: readonly UploadedPart[]): Promise<void> {
    await this.request('POST', `${encodeURIComponent(projectId)}/packs/${sha256}/complete`, parts === undefined ? {} : { parts }, z.unknown())
  }

  /**
   * The packs the account holds for a project, with download links.
   * @param projectId - the project's id.
   * @returns each pack's SHA-256, size, and link.
   */
  async packs(projectId: string): Promise<{ readonly sha256: string; readonly bytes: number; readonly url: string }[]> {
    const answer = await this.request('GET', `${encodeURIComponent(projectId)}/packs`, undefined, z.object({ packs: z.array(PackLink) }))
    return answer.packs
  }

  /**
   * A read-only copy of a project that the site lets this account open, also one of another account, as the site
   * decides: the project's name, its current version, and links to its packs. The site answers 404 for a project this
   * account may not copy, and 409 `project_empty` for one without a version.
   * @param projectId - the project's id.
   * @returns the copy.
   */
  async playtest(projectId: string): Promise<PlaytestCopy> {
    return await this.request('POST', `${encodeURIComponent(projectId)}/playtest`, {}, PlaytestCopy)
  }

  /**
   * Record a version whose packs the account holds, and with `expectedCurrent`, make it the account's latest.
   * @param projectId - the project's id.
   * @param version - the version.
   * @returns whether it became the latest, why not, and the latest afterwards.
   */
  async addVersion(projectId: string, version: NewVersion): Promise<VersionAnswer> {
    return await this.request('POST', `${encodeURIComponent(projectId)}/versions`, {
      id: version.id,
      device_id: version.deviceId,
      based_on: version.basedOn,
      turn_start: version.turnStart,
      label: version.label,
      kind: version.kind,
      files_changed: version.filesChanged,
      packs: version.packs,
      ...(version.expectedCurrent === undefined ? {} : { expected_current: version.expectedCurrent }),
    }, VersionAnswer)
  }

  /**
   * The account's newest versions of a project, newest first, read in pages of at most {@link VERSIONS_PAGE_MAX}. Each
   * page after the first starts after the last version of the one before, by its time as the site wrote it and its id,
   * so versions saved at the same moment are neither skipped nor repeated.
   * @param projectId - the project's id.
   * @param limit - at most this many.
   * @returns the versions.
   */
  async versions(projectId: string, limit: number): Promise<AccountVersion[]> {
    const versions: AccountVersion[] = []
    let after: { readonly createdAt: string; readonly id: string } | undefined
    while (versions.length < limit) {
      const asked = Math.min(limit - versions.length, VERSIONS_PAGE_MAX)
      const cursor = after === undefined ? {} : { before: after.createdAt, before_id: after.id }
      const query = new URLSearchParams({ limit: String(asked), ...cursor })
      const answer = await this.request('GET', `${encodeURIComponent(projectId)}/versions?${query.toString()}`, undefined, VersionPage)
      for (const item of answer.versions) {
        const parsed = AccountVersion.safeParse(item)
        if (!parsed.success) throw new AccountApiError(200, 'invalid_response', 'The WASD Engine site\'s list of versions lacks expected fields.')
        versions.push(parsed.data)
      }
      const last = answer.versions.at(-1)
      if (last === undefined || answer.versions.length < asked) break
      after = { createdAt: last.created_at, id: last.id }
    }
    return versions
  }

  /**
   * Ask to hold a project, or renew the hold, which tells the site this computer is active in it.
   * @param projectId - the project's id.
   * @param deviceId - this computer's id.
   * @param take - take it from a computer that is active in it.
   * @returns whether this computer holds it, the holder, and the computer it was taken from.
   */
  async lease(projectId: string, deviceId: string, take: boolean): Promise<LeaseAnswer> {
    return await this.request('POST', `${encodeURIComponent(projectId)}/lease`, { device_id: deviceId, take }, LeaseAnswer)
  }

  /**
   * Let go of a project this computer holds.
   * @param projectId - the project's id.
   * @param deviceId - this computer's id.
   */
  async release(projectId: string, deviceId: string): Promise<void> {
    await this.request('DELETE', `${encodeURIComponent(projectId)}/lease?device_id=${encodeURIComponent(deviceId)}`, undefined, z.unknown())
  }

  /**
   * Tell the account what this computer has not uploaded, which other computers show.
   * @param projectId - the project's id.
   * @param deviceId - this computer's id.
   * @param status - the version this computer last agreed on, since when it has changes, and their bytes.
   */
  async reportStatus(
    projectId: string, deviceId: string,
    status: { readonly baseVersion: string | null; readonly changedSince: number | null; readonly waitingBytes: number },
  ): Promise<void> {
    await this.request('PUT', `${encodeURIComponent(projectId)}/devices/${encodeURIComponent(deviceId)}`, {
      base_version: status.baseVersion,
      changed_since: status.changedSince === null ? null : new Date(status.changedSince).toISOString(),
      waiting_bytes: status.waitingBytes,
    }, z.unknown())
  }

  /**
   * Send a pack's bytes to the links the site signed: of a multipart upload, only the parts it lacks, so an upload that
   * outlasted its links goes on where it stopped. A request carries only the headers the site names for its link, since
   * storage refuses one with a `Content-MD5` or `x-amz-` header that the link does not sign. A request that fails is
   * sent again twice before the upload fails; so is one whose answer has another ETag than the MD5 of its bytes, after
   * which the upload goes on.
   * @param file - the pack file.
   * @param bytes - its size.
   * @param upload - where its bytes go.
   * @param signal - ends the upload.
   * @returns for a multipart upload, each part's number and ETag, the parts it held included, in order; undefined for
   * one link.
   */
  async upload(file: string, bytes: number, upload: PackUpload, signal: AbortSignal): Promise<UploadedPart[] | undefined> {
    if (upload.kind === 'single') {
      await this.put(upload.url, upload.headers, file, 0, bytes, signal)
      return undefined
    }
    const parts: UploadedPart[] = [...upload.uploaded]
    for (const part of [...upload.parts].sort((a, b) => a.number - b.number)) {
      const start = (part.number - 1) * upload.part_bytes
      const length = Math.min(upload.part_bytes, bytes - start)
      if (length <= 0) throw new AccountApiError(0, 'upload', `The site asked for part ${String(part.number)}, past the end of the pack.`)
      parts.push({ number: part.number, etag: await this.put(part.url, part.headers, file, start, length, signal) })
    }
    return parts.sort((a, b) => a.number - b.number)
  }

  /**
   * Download a pack into a file and check its size and SHA-256.
   * @param url - the link the site signed.
   * @param file - the file to write; it must not exist.
   * @param expected - the size and SHA-256 the site gave; a download that differs fails and leaves no file.
   * @param signal - ends the download.
   */
  async download(
    url: string, file: string, expected: { readonly bytes: number; readonly sha256: string }, signal: AbortSignal,
  ): Promise<void> {
    let response: Response
    try {
      response = await this.fetcher(url, { redirect: 'error', signal })
    } catch (error) {
      throw new AccountApiError(0, 'network', 'A pack could not be downloaded.', { cause: error })
    }
    if (!response.ok || response.body === null) throw new AccountApiError(response.status, 'download', `A pack download failed with ${await storageAnswer(response)}`)
    const hash = createHash('sha256')
    let bytes = 0
    const count = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        bytes += chunk.length
        hash.update(chunk)
        done(null, chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(response.body as WebReadableStream<Uint8Array>), count, createWriteStream(file, { flags: 'wx' }), { signal })
      if (bytes !== expected.bytes) throw new AccountApiError(0, 'download', `A pack download held ${String(bytes)} bytes instead of ${String(expected.bytes)}.`)
      if (hash.digest('hex') !== expected.sha256) throw new AccountApiError(0, 'download', 'A pack download does not match its SHA-256.')
    } catch (error) {
      await rm(file, { force: true })
      throw error instanceof AccountApiError ? error : new AccountApiError(0, 'network', 'A pack download broke off.', { cause: error })
    }
  }

  private async put(
    url: string, headers: Readonly<Record<string, string>>, file: string, start: number, length: number, signal: AbortSignal,
  ): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined
      let cause: unknown
      let md5 = ''
      try {
        // A part is at most the site's part size, so it is read whole and sent with its exact length.
        const body = await readPart(file, start, length)
        md5 = createHash('md5').update(body).digest('hex')
        response = await this.fetcher(url, { method: 'PUT', body, headers, redirect: 'error', signal })
      } catch (error) {
        cause = error
      }
      const delay = RETRY_DELAYS_MS[attempt]
      if (response?.ok === true) {
        const etag = response.headers.get('etag') ?? ''
        // An ETag is the MD5 of the bytes storage received only while storage encrypts them with its own keys, so the
        // last answer counts as it is: an ETag that is never the MD5 must not end every backup.
        if (etag === `"${md5}"` || delay === undefined) return etag
        continue
      }
      const refused = response !== undefined && response.status < 500 && response.status !== 408 && response.status !== 429
      if (signal.aborted || delay === undefined || refused) {
        throw new AccountApiError(response?.status ?? 0, response === undefined ? 'network' : 'upload',
          response === undefined ? 'A pack upload could not reach storage.' : `A pack upload failed with ${await storageAnswer(response)}`, { cause })
      }
      await pause(delay, undefined, { signal })
    }
  }

  private async request<T extends z.ZodType>(method: string, path: string, body: unknown, schema: T): Promise<z.output<T>> {
    const suffix = path === '' || path.startsWith('?') ? path : `/${path}`
    const url = new URL(`/api/v1/projects${suffix}`, this.access.origin)
    let response: Response
    try {
      response = await this.fetcher(url, {
        method,
        redirect: 'error',
        signal: AbortSignal.any([this.signal, AbortSignal.timeout(this.timeoutMs)]),
        headers: { 'x-dsh-auth-token': this.access.token, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (error) {
      throw new AccountApiError(0, 'network', `The WASD Engine site could not be reached: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    let text: string
    try {
      text = await response.text()
    } catch (error) {
      throw new AccountApiError(0, 'network', `The WASD Engine site's answer broke off: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
    let value: unknown
    try {
      value = text === '' ? {} : JSON.parse(text)
    } catch (error) {
      throw new AccountApiError(response.status, 'invalid_response', `The WASD Engine site answered HTTP ${String(response.status)} without JSON.`, { cause: error })
    }
    if (!response.ok) {
      const failure = z.object({ error: z.object({ type: z.string(), message: z.string() }) }).safeParse(value)
      throw new AccountApiError(response.status, failure.success ? failure.data.error.type : 'http',
        failure.success ? failure.data.error.message : `The WASD Engine site answered HTTP ${String(response.status)}.`)
    }
    const parsed = schema.safeParse(value)
    if (!parsed.success) throw new AccountApiError(response.status, 'invalid_response', `The WASD Engine site's answer to ${method} ${url.pathname} lacks expected fields.`)
    return parsed.data
  }
}
