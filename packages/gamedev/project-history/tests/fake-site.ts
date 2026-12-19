/**
 * An in-memory WASD Engine site for project history's tests: the game projects API of one account and the storage
 * its signed links point at, answering the requests of `ProjectsApi` as the site does: backups are always on, a
 * computer the account does not know gets `device_not_found`, a deleted project
 * takes no pack or version until it is restored, a new version names at least one uploaded pack, a pack larger than
 * `partBytes` uploads in parts, of which asking again lists the parts storage holds, or none when the request asks to
 * restart the upload, a pack holds at most `maxPackBytes` and needs room beside the account's complete packs and its
 * other packs whose upload has not finished, storage refuses an upload as S3 does: with a `Content-MD5` or `x-amz-`
 * header that its link does not sign, without one that it signs, or with other bytes than the SHA-256 it signs, storage
 * answers an upload with the MD5 of the bytes it received as their ETag, holds back what is sent while `uploadsWait` has
 * not settled, and answers 503 to it while `storageFails`, the site holds back its answers while
 * `answersWait` has not settled, completing a pack checks only its size, as the site, which never reads a pack, does,
 * version lists answer at most 200 newest first and go on before a time and, among versions of that time, before an id,
 * storage refuses the downloads `refusedDownloads` counts as an expired link is refused, a read-only copy of a project
 * is answered only while `copiesAllowed`, and errors carry the site's
 * `{ type: 'error', error: { type, code, message } }` fields.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'

/** The most versions one list answers. */
const VERSIONS_PAGE_MAX = 200

const ListedParts = z.array(z.object({ number: z.number(), etag: z.string() }))

interface Version {
  readonly id: string
  readonly device_id: string
  readonly based_on: string | null
  readonly turn_start: string | null
  readonly label: string
  readonly kind: string
  readonly files_changed: number
  readonly packs: readonly string[]
  readonly created_at: string
}

interface Holder {
  device_id: string
  active_at: number
}

interface ProjectRecord {
  readonly id: string
  name: string
  updated_at: number
  deleted_at: number | null
  purged: boolean
  current: string | null
  holder: Holder | null
  readonly versions: Map<string, Version>
  readonly packs: Map<string, { readonly bytes: number; complete: boolean }>
  readonly devices: Map<string, { base_version: string | null; changed_since: string | null; waiting_bytes: number }>
}

/** Milliseconds after its last lease request after which the site counts a holder as no longer active. */
export const IDLE_MS = 5 * 60 * 1000

/** Days a deleted project stays in the trash. */
const TRASH_DAYS = 30

/** The fake site of one account. */
export class FakeSite {
  readonly origin = 'https://site.test'
  readonly token = 'token-1'
  quotaBytes = 1024 * 1024 * 1024
  /** The most bytes a pack may hold. */
  maxPackBytes = 32 * 1024 * 1024 * 1024
  /** Storage receives nothing sent to it until this settles, as when a pack takes long to send. */
  uploadsWait: Promise<void> | undefined = undefined
  /** The site answers nothing until this settles, as over a connection that hangs. */
  answersWait: Promise<void> | undefined = undefined
  /** Whether storage answers 503 to what is sent to it, as during an outage. */
  storageFails = false
  readonly projects = new Map<string, ProjectRecord>()
  readonly devices = new Map<string, { name: string; platform: string }>()
  readonly storage = new Map<string, Uint8Array<ArrayBuffer>>()
  /** Packs larger than this many bytes upload in parts of this size; undefined sends every pack with one link. */
  partBytes: number | undefined = undefined
  /** Part numbers whose next upload storage refuses with 403, as when its link expired. */
  readonly refusedParts = new Set<number>()
  /** Part numbers whose next upload reaches storage with other bytes than the app sent. */
  readonly garbledParts = new Set<number>()
  /** Whether storage answers ETags that are no MD5 of the bytes, as S3 does with some kinds of encryption. */
  opaqueTags = false
  /** How many of the next downloads of each pack, by SHA-256, storage refuses with 403, as when the link expired. */
  readonly refusedDownloads = new Map<string, number>()
  /** The parts storage received, as `<sha256>/<number>`. */
  readonly partUploads: string[] = []
  /** Runs as storage receives each part, before it keeps the part. */
  onPartUpload: ((number: number) => void) | undefined = undefined
  /** The packs, by SHA-256, whose upload a request restarted. */
  readonly restarts: string[] = []
  /** The `limit` of each version list asked for. */
  readonly versionLimits: number[] = []
  private readonly uploads = new Map<string, Map<number, Uint8Array<ArrayBuffer>>>()

  /**
   * Purge a deleted project, as the site's daily sweep does once its trash period ends.
   * @param id - the project's id.
   */
  purge(id: string): void {
    const project = this.projects.get(id)
    if (project?.deleted_at !== null && project !== undefined) project.purged = true
  }
  /** Requests answered, as `METHOD path`. */
  readonly requests: string[] = []
  /** Every request fails as when the network is down. */
  offline = false
  /** Whether the site lets the account open read-only copies of the projects it holds. */
  copiesAllowed = false
  /** Whether the site tells the bytes of packs whose upload has not finished, which an earlier one leaves out. */
  tellsPendingBytes = true

  /** The `fetch` that answers the site's and storage's requests. */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    const method = init?.method ?? 'GET'
    if (init?.signal?.aborted === true) throw new DOMException('This operation was aborted', 'AbortError')
    if (this.offline) throw new TypeError('fetch failed')
    this.requests.push(`${method} ${url.pathname}`)
    if (url.origin === 'https://storage.test') {
      if (method === 'PUT') await held(this.uploadsWait, init?.signal)
      if (method === 'PUT' && this.storageFails) return new Response(null, { status: 503 })
      return this.storageRequest(url, method, init)
    }
    await held(this.answersWait, init?.signal)
    if (url.origin !== this.origin) return json(404, { type: 'error', error: { type: 'not_found', message: 'Unknown host.' } })
    const headers = new Headers(init?.headers)
    if (headers.get('x-dsh-auth-token') !== this.token) return error(401, 'unauthorized', 'Sign in again.')
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
    return this.route(method, url, body as Record<string, unknown> | undefined)
  }

  /** Bytes of the account's complete packs. */
  usedBytes(): number {
    return this.packBytes(true)
  }

  /** Bytes of the account's packs whose upload has not finished, which take room from when it was asked for. */
  pendingBytes(): number {
    return this.packBytes(false)
  }

  private packBytes(complete: boolean): number {
    let bytes = 0
    for (const project of this.projects.values()) {
      for (const pack of project.packs.values()) if (pack.complete === complete) bytes += pack.bytes
    }
    return bytes
  }

  /** The account's storage, as the settings and the project list answer it. */
  private storageView(): Record<string, number> {
    return {
      quota_bytes: this.quotaBytes,
      used_bytes: this.usedBytes(),
      ...(this.tellsPendingBytes ? { pending_bytes: this.pendingBytes() } : {}),
    }
  }

  private route(method: string, url: URL, body: Record<string, unknown> | undefined): Response {
    const parts = url.pathname.replace(/^\/api\/v1\/projects\/?/u, '').split('/').filter(part => part !== '').map(decodeURIComponent)
    if (parts[0] === 'devices' && method === 'PUT') {
      const id = parts[1] ?? ''
      this.devices.set(id, { name: String(body?.name), platform: String(body?.platform) })
      return json(200, { device: { device_id: id, name: String(body?.name) } })
    }
    if (parts[0] === 'settings' && method === 'GET') {
      return json(200, { backup: { enabled: true }, ...this.storageView() })
    }
    if (parts.length === 0 && method === 'GET') {
      const listed = [...this.projects.values()].filter(project => !project.purged)
      const projects = listed.map(project => this.projectView(project))
      return json(200, { projects, ...this.storageView() })
    }
    const project = this.projects.get(parts[0] ?? '')
    if (parts.length === 1 && method === 'PUT') {
      const id = parts[0] ?? ''
      const existing = project?.purged === false
        ? project
        : { id, name: '', updated_at: Date.now(), deleted_at: null, purged: false, current: null, holder: null, versions: new Map(), packs: new Map(), devices: new Map() }
      // A deleted project keeps its name until it is restored.
      if (existing.deleted_at === null) existing.name = String(body?.name)
      this.projects.set(id, existing)
      return json(existing === project ? 200 : 201, { project: this.projectView(existing) })
    }
    if (project === undefined || project.purged) return error(404, 'not_found_error', 'No such project.')
    if (parts.length === 1 && method === 'DELETE') {
      project.deleted_at ??= Date.now()
      project.holder = null
      return json(200, { project: this.projectView(project) })
    }
    const [, resource, item, action] = parts
    if (resource === 'playtest' && method === 'POST') {
      if (!this.copiesAllowed || project.deleted_at !== null) return error(404, 'not_found_error', 'No such project.')
      const version = project.current === null ? undefined : project.versions.get(project.current)
      if (version === undefined) return error(409, 'project_empty', 'This project has no version yet.')
      const packs = [...project.packs].filter(([, pack]) => pack.complete).map(([sha256, pack]) => ({ sha256, bytes: pack.bytes, url: `https://storage.test/packs/${sha256}` }))
      const current = { id: version.id, label: version.label, created_at: version.created_at }
      return json(200, { project: { id: project.id, name: project.name }, version: current, packs })
    }
    if (resource === 'restore' && method === 'POST') {
      project.deleted_at = null
      project.updated_at = Date.now()
      return json(200, { project: this.projectView(project) })
    }
    const deviceId = typeof body?.device_id === 'string' ? body.device_id : url.searchParams.get('device_id') ?? undefined
    if ((resource === 'versions' && method === 'POST') || resource === 'lease' || (resource === 'devices' && method === 'PUT')) {
      const device = resource === 'devices' ? item : deviceId
      if (!this.devices.has(device ?? '')) return error(404, 'device_not_found', 'This computer is not registered.')
    }
    if (project.deleted_at !== null && (resource === 'packs' || resource === 'versions') && method === 'POST') {
      return error(409, 'project_trashed', 'This project is in the trash.')
    }
    if (resource === 'packs' && method === 'POST' && item === undefined) {
      const sha256 = String(body?.sha256)
      const bytes = Number(body?.bytes)
      if (bytes > this.maxPackBytes) return error(400, 'invalid_request_error', `bytes must be the pack's size, from 1 to ${String(this.maxPackBytes)}.`)
      const existing = project.packs.get(sha256)
      if (existing?.complete === true) return json(200, { pack: sha256, upload: null })
      const others = this.pendingBytes() - (existing?.bytes ?? 0)
      if (this.usedBytes() + others + bytes > this.quotaBytes) return error(413, 'storage_full', 'Storage is full.')
      if (body?.restart === true) {
        this.restarts.push(sha256)
        this.uploads.delete(sha256)
      }
      project.packs.set(sha256, { bytes, complete: false })
      return json(200, { pack: sha256, upload: this.packUpload(sha256, bytes) })
    }
    if (resource === 'packs' && action === 'complete') {
      const sha256 = item ?? ''
      const pack = project.packs.get(sha256)
      if (pack === undefined) return error(409, 'pack_missing', 'The pack has not uploaded.')
      const listed = ListedParts.safeParse(body?.parts)
      if (listed.success) {
        const held = this.uploads.get(sha256)
        const joined: Uint8Array[] = []
        for (const [index, part] of listed.data.entries()) {
          const stored = held?.get(part.number)
          if (part.number !== index + 1 || stored === undefined || part.etag !== this.tag(stored)) {
            return error(400, 'invalid_request_error', 'The parts do not match the upload.')
          }
          joined.push(stored)
        }
        this.storage.set(sha256, new Uint8Array(Buffer.concat(joined)))
      }
      if (this.storage.get(sha256)?.length !== pack.bytes) return error(409, 'pack_missing', 'The pack has not uploaded.')
      this.uploads.delete(sha256)
      pack.complete = true
      return json(200, { ok: true })
    }
    if (resource === 'packs' && method === 'GET') {
      return json(200, { packs: [...project.packs].filter(([, pack]) => pack.complete).map(([sha256, pack]) => ({ sha256, bytes: pack.bytes, url: `https://storage.test/packs/${sha256}` })) })
    }
    if (resource === 'versions' && method === 'POST') {
      return this.addVersion(project, body ?? {})
    }
    if (resource === 'versions' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') ?? 50)
      this.versionLimits.push(limit)
      if (!Number.isInteger(limit) || limit < 1 || limit > VERSIONS_PAGE_MAX) {
        return error(400, 'invalid_request_error', `limit must be a number from 1 to ${String(VERSIONS_PAGE_MAX)}.`)
      }
      const before = url.searchParams.get('before')
      const beforeId = url.searchParams.get('before_id')
      if (beforeId !== null && (before === null || !/^[0-9a-f]{40}$/u.test(beforeId))) {
        return error(400, 'invalid_request_error', 'before_id must be a version id, given with before.')
      }
      // Times in one format compare as text; versions of one time go on by id.
      const versions = [...project.versions.values()]
        .filter((version) => {
          if (before === null || version.created_at < before) return true
          return version.created_at === before && beforeId !== null && version.id < beforeId
        })
        .sort((a, b) => a.created_at === b.created_at ? b.id.localeCompare(a.id) : b.created_at.localeCompare(a.created_at))
        .slice(0, limit)
      return json(200, { versions: versions.map(version => this.versionView(version)) })
    }
    if (resource === 'lease' && method === 'POST') {
      const device = String(body?.device_id)
      const holder = project.holder
      const active = holder !== null && Date.now() - holder.active_at < IDLE_MS
      const granted = holder === null || holder.device_id === device || !active || body?.take === true
      const previous = granted && holder !== null && holder.device_id !== device ? this.holderView(holder) : null
      if (granted) project.holder = { device_id: device, active_at: Date.now() }
      return json(200, { granted, holder: project.holder === null ? null : this.holderView(project.holder), previous })
    }
    if (resource === 'devices' && method === 'PUT') {
      project.devices.set(item ?? '', { base_version: body?.base_version as string | null, changed_since: body?.changed_since as string | null, waiting_bytes: Number(body?.waiting_bytes) })
      return json(200, { ok: true })
    }
    return error(404, 'not_found', `No route for ${method} ${url.pathname}.`)
  }

  private addVersion(project: ProjectRecord, body: Record<string, unknown>): Response {
    const id = String(body.id)
    const existing = project.versions.get(id)
    if (existing === undefined) {
      const packs = (body.packs as string[] | undefined) ?? []
      if (packs.length === 0 || packs.some(pack => project.packs.get(pack)?.complete !== true)) return error(409, 'pack_missing', 'A pack has not uploaded.')
      project.versions.set(id, {
        id,
        device_id: String(body.device_id),
        based_on: (body.based_on as string | null | undefined) ?? null,
        turn_start: (body.turn_start as string | null | undefined) ?? null,
        label: typeof body.label === 'string' ? body.label : '',
        kind: String(body.kind),
        files_changed: Number(body.files_changed ?? 0),
        packs,
        created_at: new Date().toISOString(),
      })
    }
    let moved = false
    let reason: string | null = null
    if ('expected_current' in body) {
      const device = String(body.device_id)
      const holder = project.holder
      const heldElsewhere = holder !== null && holder.device_id !== device && Date.now() - holder.active_at < IDLE_MS
      if (heldElsewhere) reason = 'held_elsewhere'
      else if (body.expected_current !== project.current) reason = 'current_moved'
      else {
        project.current = id
        project.updated_at = Date.now()
        moved = true
      }
    }
    const current = project.current === null ? null : this.versionView(project.versions.get(project.current) as Version)
    const version = this.versionView(project.versions.get(id) as Version)
    return json(existing === undefined ? 201 : 200, { version, current, moved, reason })
  }

  /** The upload of a pending pack: one link, or a link for each part storage lacks and the tag of each part it holds. */
  private packUpload(sha256: string, bytes: number): Record<string, unknown> {
    const partBytes = this.partBytes
    if (partBytes === undefined || bytes <= partBytes) return { kind: 'single', url: `https://storage.test/packs/${sha256}`, headers: { [CHECKSUM]: checksum(sha256) } }
    const held = this.uploads.get(sha256) ?? new Map<number, Uint8Array<ArrayBuffer>>()
    this.uploads.set(sha256, held)
    const numbers = Array.from({ length: Math.ceil(bytes / partBytes) }, (_, index) => index + 1)
    const length = (number: number): number => Math.min(partBytes, bytes - (number - 1) * partBytes)
    const holds = (number: number): boolean => held.get(number)?.length === length(number)
    return {
      kind: 'multipart',
      part_bytes: partBytes,
      parts: numbers.filter(number => !holds(number))
        .map(number => ({ number, bytes: length(number), url: `https://storage.test/parts/${sha256}/${String(number)}`, headers: {} })),
      uploaded: numbers.filter(holds).map(number => ({ number, etag: this.tag(held.get(number)) })),
    }
  }

  private storageRequest(url: URL, method: string, init: RequestInit | undefined): Response {
    const [kind = '', sha256 = '', part = ''] = url.pathname.slice(1).split('/')
    if (method === 'PUT') {
      const signed: Readonly<Record<string, string>> = kind === 'packs' ? { [CHECKSUM]: checksum(sha256) } : {}
      const refused = refusedHeaders(new Headers(init?.headers), signed)
      if (refused !== undefined) return refused
      const body = init?.body
      if (!(body instanceof Uint8Array)) return refusal(400, 'IncompleteBody', 'The request body terminated unexpectedly')
      let received = new Uint8Array(body)
      if (kind === 'packs') {
        if (createHash('sha256').update(received).digest('hex') !== sha256) return refusal(400, 'BadDigest', 'The SHA256 you specified did not match the calculated checksum.')
        this.storage.set(sha256, received)
        return new Response(null, { status: 200, headers: { etag: this.tag(received) } })
      }
      const number = Number(part)
      if (this.refusedParts.delete(number)) return refusal(403, 'AccessDenied', 'Request has expired')
      if (this.garbledParts.delete(number)) received = received.map(byte => 255 - byte)
      this.partUploads.push(`${sha256}/${part}`)
      this.onPartUpload?.(number)
      this.uploads.get(sha256)?.set(number, received)
      return new Response(null, { status: 200, headers: { etag: this.tag(received) } })
    }
    const refusals = this.refusedDownloads.get(sha256) ?? 0
    if (refusals > 0) {
      this.refusedDownloads.set(sha256, refusals - 1)
      return refusal(403, 'AccessDenied', 'Request has expired')
    }
    const stored = this.storage.get(sha256)
    return stored === undefined ? refusal(404, 'NoSuchKey', 'The specified key does not exist.') : new Response(stored, { status: 200 })
  }

  /** The ETag storage answers for bytes it received: their MD5, unless {@link opaqueTags}. */
  private tag(bytes: Uint8Array | undefined): string {
    return `"${createHash(this.opaqueTags ? 'sha256' : 'md5').update(bytes ?? '').digest('hex').slice(0, 32)}"`
  }

  private projectView(project: ProjectRecord): Record<string, unknown> {
    return {
      id: project.id,
      name: project.name,
      created_at: new Date(project.updated_at).toISOString(),
      updated_at: new Date(project.updated_at).toISOString(),
      deleted_at: project.deleted_at === null ? null : new Date(project.deleted_at).toISOString(),
      purge_at: project.deleted_at === null ? null : new Date(project.deleted_at + TRASH_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      bytes: [...project.packs.values()].reduce((sum, pack) => sum + (pack.complete ? pack.bytes : 0), 0),
      current: project.current === null ? null : this.versionView(project.versions.get(project.current) as Version),
      holder: project.holder === null ? null : this.holderView(project.holder),
      devices: [...project.devices].map(([device_id, status]) => ({ device_id, device_name: this.devices.get(device_id)?.name ?? '', ...status })),
    }
  }

  private versionView(version: Version): Record<string, unknown> {
    return { ...version, device_name: this.devices.get(version.device_id)?.name ?? '' }
  }

  private holderView(holder: Holder): Record<string, unknown> {
    return {
      device_id: holder.device_id,
      device_name: this.devices.get(holder.device_id)?.name ?? '',
      active_at: new Date(holder.active_at).toISOString(),
      active: Date.now() - holder.active_at < IDLE_MS,
    }
  }
}

/** The header that names the SHA-256 of an upload's bytes, which the link of a whole pack signs. */
const CHECKSUM = 'x-amz-checksum-sha256'

/** The checksum header's value for bytes of this SHA-256. */
function checksum(sha256: string): string {
  return Buffer.from(sha256, 'hex').toString('base64')
}

/**
 * S3's refusal of an upload for its headers: one it takes only signed, `Content-MD5` or an `x-amz-` header, that the
 * link does not sign, or a signed one that is missing or has another value.
 */
function refusedHeaders(sent: Headers, signed: Readonly<Record<string, string>>): Response | undefined {
  const unsigned = [...sent.keys()].filter(name => (name === 'content-md5' || name.startsWith('x-amz-')) && !(name in signed))
  if (unsigned.length > 0) {
    return refusal(403, 'AccessDenied', 'There were headers present in the request which were not signed', `<HeadersNotSigned>${unsigned.join(', ')}</HeadersNotSigned>`)
  }
  if (Object.entries(signed).every(([name, value]) => sent.get(name) === value)) return undefined
  return refusal(403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.', '<StringToSign>AWS4-HMAC-SHA256</StringToSign>')
}

/** An error answer in S3's form. */
function refusal(status: number, code: string, message: string, more = ''): Response {
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message>${more}<RequestId>TEST</RequestId></Error>`
  return new Response(body, { status, headers: { 'content-type': 'application/xml' } })
}

/** Wait for what holds a request back, or fail as `fetch` does once the request's signal aborts. */
async function held(hold: Promise<void> | undefined, signal: AbortSignal | null | undefined): Promise<void> {
  if (hold === undefined) return
  const aborted = new Promise<never>((_settle, fail) => {
    signal?.addEventListener('abort', () => { fail(new DOMException('This operation was aborted', 'AbortError')) }, { once: true })
  })
  await Promise.race([hold, aborted])
}

function json(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

function error(status: number, code: string, message: string): Response {
  return json(status, { type: 'error', error: { type: code, code, message } })
}
