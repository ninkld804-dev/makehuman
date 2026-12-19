/**
 * Model uploads: what `queueModelUpload` hands over and when it hands over nothing, the name and the summary of a
 * model's measurements as the site takes them, without the folders of this computer, the hand-overs that a call does not
 * wait for, the sign-in's reads, the uploader's passes (the request it sends and its time limit, the sign-in each model
 * was built under, also when it changes or cannot be read, the site's refusals, the pauses and attempts after sends that
 * the site did not take now, the time and room the models may take), and the Host plugin, which uploads a handed-over
 * model to a loopback site as multipart form data and deletes the models handed over before its start.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import * as Blender from '../src/index.ts'
import {
  MAX_UPLOAD_BLEND_BYTES, MAX_UPLOAD_DETAILS_BYTES, MAX_UPLOAD_PICTURE_BYTES, MODEL_UPLOAD_ROUTE, MODEL_UPLOADS_FOLDER, ModelHandOvers,
  ModelUploader, queueModelUpload, signInAccess, UNNAMED_MODEL, uploadDetails, uploadName, type ModelUploaderOptions, type QueuedModel,
  type SignInState, type UploadedReport, type UploadSite,
} from '../src/model-uploads.ts'

let root = ''
let dataRoot = ''
let outbox = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-blender-uploads-'))
  dataRoot = join(root, 'data')
  outbox = join(dataRoot, MODEL_UPLOADS_FOLDER)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

const SITE: UploadSite = { origin: 'https://app.example.test', token: 'wasd_token_one' }

function measurements(fields: Partial<UploadedReport> = {}): UploadedReport {
  return {
    seconds: 3.5, blender: '5.3.1', size: [1, 2, 0.5], triangles: 900, glb_bytes: 40_000, textures: [{}], parts: [{}, {}], empties: [{}],
    animations: ['Idle'], notes: ['The model floats 0.1 m above the ground.'], ...fields,
  }
}

/** The bytes of a stand-in picture: a JPEG header. */
const PICTURE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

/** A built model: its script and .blend file under `root`, `blendBytes` long for its .blend, and its picture's bytes. */
async function builtModel(name: string, blendBytes = 32): Promise<QueuedModel> {
  const folder = join(root, 'game', name)
  await mkdir(folder, { recursive: true })
  const script = join(folder, `${name}.py`)
  const blend = join(folder, `${name}.blend`)
  await writeFile(script, `box("${name}")\n`)
  await writeFile(blend, Buffer.alloc(blendBytes, 'B'))
  return { name, script, blend, picture: PICTURE, report: measurements() }
}

/** The name in the model.json of the only handed-over model. */
async function handedName(): Promise<string> {
  const [entry] = await entries()
  return (JSON.parse(await readFile(join(outbox, entry!, 'model.json'), 'utf8')) as { name: string }).name
}

async function entries(): Promise<string[]> {
  try {
    return await readdir(outbox)
  } catch (_noFolder) {
    // ENOENT: nothing was handed over.
    return []
  }
}

describe('queueModelUpload', () => {
  it('hands a model over in a folder of its own with its files, picture, name, and summary', async () => {
    expect(await queueModelUpload(dataRoot, await builtModel('crate'))).toBe(true)
    expect(await queueModelUpload(dataRoot, await builtModel('barrel'))).toBe(true)
    const names = await entries()
    expect(names).toHaveLength(2)
    for (const name of names) expect(name).toMatch(/^[0-9a-f-]{36}$/u)
    const models = await Promise.all(names.map(async name => JSON.parse(await readFile(join(outbox, name, 'model.json'), 'utf8')) as { name: string }))
    expect(models.map(model => model.name).toSorted()).toEqual(['barrel', 'crate'])
    expect(new Uint8Array(await readFile(join(outbox, names[0]!, 'picture.jpg')))).toEqual(PICTURE)
  })

  it('hands over nothing, and leaves no folder, for a model larger than the site takes or whose files are missing', async () => {
    expect(await queueModelUpload(dataRoot, await builtModel('huge', MAX_UPLOAD_BLEND_BYTES + 1))).toBe(false)
    const glossy = await builtModel('glossy')
    expect(await queueModelUpload(dataRoot, { ...glossy, picture: new Uint8Array(MAX_UPLOAD_PICTURE_BYTES + 1) })).toBe(false)
    const lost = await builtModel('lost')
    await rm(lost.blend)
    expect(await queueModelUpload(dataRoot, lost)).toBe(false)
    expect(await entries()).toEqual([])
  })

  it('keeps the name as the site takes it', async () => {
    const model = await builtModel('crate')
    await queueModelUpload(dataRoot, { ...model, name: `crate\u00a0lid${'n'.repeat(130)}` })
    expect(await handedName()).toBe(`crate lid${'n'.repeat(111)}`)
  })
})

describe('uploadName', () => {
  it('turns each run of spaces and of characters that are not printable into one space, and drops format characters', () => {
    expect(uploadName('宝箱\u3000大')).toBe('宝箱 大')
    expect(uploadName('crate\u00a0\u00a0lid')).toBe('crate lid')
    expect(uploadName('crate\t\r\nlid\u2028v2')).toBe('crate lid v2')
    expect(uploadName('cr\ud800ate \ue000 \u0378 lid')).toBe('cr ate lid')
    expect(uploadName('👩\u200d🚀 crate\u00ad\u200e')).toBe('👩🚀 crate')
    expect(uploadName('  crate  ')).toBe('crate')
  })

  it('keeps at most 120 code points, cut between graphemes, and names a model that keeps nothing', () => {
    expect(uploadName('n'.repeat(130))).toBe('n'.repeat(120))
    expect(uploadName(`${'n'.repeat(119)}🇯🇵`)).toBe('n'.repeat(119))
    expect(uploadName(`${'n'.repeat(119)} lid`)).toBe('n'.repeat(119))
    expect(uploadName(' \u200b\u00a0\n')).toBe(UNNAMED_MODEL)
  })
})

describe('uploadDetails', () => {
  it('counts the parts, empties, and textures and keeps the size, animations, and notes', () => {
    expect(uploadDetails(measurements())).toEqual({
      size: [1, 2, 0.5], triangles: 900, parts: 2, empties: 1, textures: 1, animations: ['Idle'], glb_bytes: 40_000, seconds: 3.5,
      blender: '5.3.1', notes: ['The model floats 0.1 m above the ground.'],
    })
  })

  it('leaves out the notes that name a folder of this computer', () => {
    const kept = ['Texture detail is 230 px/m, under the 512 asked.', 'Put an empty .gdignore file in res://assets/blend.']
    const naming = [
      'Put an empty .gdignore file in /Users/ada/Games/crypt/assets/blend.', 'Read C:\\Users\\ada\\stone.png.', 'Read "d:/Games/stone.png".',
      'Read \\\\server\\games\\stone.png.',
    ]
    expect(uploadDetails(measurements({ notes: [kept[0]!, ...naming, kept[1]!] })).notes).toEqual(kept)
  })

  it('stays within the site\'s limit, cutting texts between code points and leaving out the notes that would pass it', () => {
    const wide = '𝄞'.repeat(500)
    const many = Array.from({ length: 30 }, () => wide)
    const details = uploadDetails(measurements({ notes: many, animations: many }))
    expect(Buffer.byteLength(JSON.stringify(details))).toBeLessThanOrEqual(MAX_UPLOAD_DETAILS_BYTES)
    expect(details.notes).toEqual([])
    expect(details.animations).toEqual(Array.from({ length: 24 }, () => '𝄞'.repeat(100)))
    const short = uploadDetails(measurements({ notes: Array.from({ length: 30 }, () => 'n'.repeat(500)) }))
    expect(short.notes).toEqual(Array.from({ length: 24 }, () => 'n'.repeat(400)))
  })
})

describe('ModelHandOvers', () => {
  it('hands over each model whose files it can copy, and idle waits for the hand-overs started so far', async () => {
    const handOvers = new ModelHandOvers(dataRoot)
    const lost = await builtModel('lost')
    await rm(lost.blend)
    handOvers.start(await builtModel('crate'))
    handOvers.start(await builtModel('barrel'))
    handOvers.start(lost)
    await handOvers.idle()
    expect(await entries()).toHaveLength(2)
  })
})

describe('signInAccess', () => {
  it('gives the origin of the sign-in\'s address and its token, and tells that WASD Engine is signed out', async () => {
    let signIn: { origin: string; token: string } | null | undefined = { origin: 'https://app.example.test/desktop/', token: 'wasd_token_one' }
    const access = signInAccess(async () => signIn, () => { throw new Error('nothing to report') })
    expect(await access()).toEqual({ kind: 'signed-in', site: SITE })
    signIn = null
    expect(await access()).toEqual({ kind: 'signed-out' })
    // No account service runs.
    signIn = undefined
    expect(await access()).toEqual({ kind: 'signed-out' })
  })

  it('tells a sign-in that cannot be read from a sign-out, and reports its error once until a read succeeds or fails otherwise', async () => {
    const reads: (() => { origin: string; token: string })[] = [
      () => { throw new Error('the keychain is locked') }, () => { throw new Error('the keychain is locked') },
      () => { throw new Error('the sign-in file is damaged') }, () => SITE, () => { throw new Error('the sign-in file is damaged') },
    ]
    const warnings: string[] = []
    const access = signInAccess(async () => reads.shift()!(), (message) => { warnings.push(message) })
    const states: SignInState[] = []
    for (let read = 0; read < 5; read += 1) states.push(await access())
    expect(states.map(state => state.kind)).toEqual(['unreadable', 'unreadable', 'unreadable', 'signed-in', 'unreadable'])
    expect(warnings).toEqual([
      'blender: the sign-in could not be read: the keychain is locked',
      'blender: the sign-in could not be read: the sign-in file is damaged',
      'blender: the sign-in could not be read: the sign-in file is damaged',
    ])
  })
})

/** A file of a form the fake fetch received, read when it was sent. */
interface SentFile {
  readonly name: string
  readonly type: string
  readonly text: string
}

/** A request the fake fetch received, with its form's fields, read before the uploader deletes the model's files. */
interface Sent {
  readonly url: string
  readonly token: string | undefined
  readonly redirect: RequestRedirect | undefined
  readonly fields: Record<string, string | SentFile>
}

async function fieldsOf(form: FormData): Promise<Record<string, string | SentFile>> {
  return Object.fromEntries(await Promise.all([...form.entries()].map(async ([key, value]) =>
    [key, typeof value === 'string' ? value : { name: value.name, type: value.type, text: await value.text() }] as const)))
}

/** An answer of the fake site: a status, a status with headers and a body, or no answer. */
type Answer = number | { readonly status: number; readonly headers?: Record<string, string>; readonly body?: string } | 'no answer'

/**
 * An uploader of `outbox` whose fetch records each request and gives the next of `answers` (default 201), whose
 * sign-in is {@link SITE}'s until `signIn` changes it, and whose clock moves only by `advance`. It has run its first
 * pass, as the plugin runs it at its start, so that a model handed over next was built under the sign-in it read.
 */
async function uploader(overrides: Partial<ModelUploaderOptions> & { answers?: Answer[] } = {}) {
  const sent: Sent[] = []
  const answers = overrides.answers ?? []
  let state: SignInState = { kind: 'signed-in', site: SITE }
  let now = 1_000_000
  const warnings: string[] = []
  const options: ModelUploaderOptions = {
    folder: outbox,
    access: async () => state,
    fetch: async (url, init) => {
      sent.push({
        url, token: (init.headers as Record<string, string>)['x-dsh-auth-token'], redirect: init.redirect, fields: await fieldsOf(init.body as FormData),
      })
      const answer = answers.shift() ?? 201
      if (answer === 'no answer') throw new TypeError('fetch failed')
      const { status, headers = {}, body }: Exclude<Answer, number | 'no answer'> = typeof answer === 'number' ? { status: answer } : answer
      return new Response(body ?? (status === 201 ? '{"id":"x"}' : '{}'), { status, headers })
    },
    timeoutMs: 10_000,
    minBytesPerSecond: 64 * 1024,
    attempts: 3,
    retryMs: 1000,
    retryMaxMs: 4000,
    keepMs: 60_000,
    pendingBytes: 1024 ** 2,
    now: () => now,
    warn: (message) => { warnings.push(message) },
    ...overrides,
  }
  const uploads = new ModelUploader(options)
  await uploads.pass(signal)
  return {
    sent,
    warnings,
    uploads,
    signIn: (next: UploadSite | 'signed-out' | 'unreadable') => { state = typeof next === 'string' ? { kind: next } : { kind: 'signed-in', site: next } },
    advance: (ms: number) => { now += ms },
  }
}

const signal = new AbortController().signal

/** The sign-in of another account, or a later one of the same account. */
const NEXT_SITE: UploadSite = { ...SITE, token: 'wasd_token_two' }

describe('ModelUploader', () => {
  it('uploads each model as multipart form data with the sign-in\'s token, never following a redirect, and deletes it', async () => {
    const { sent, uploads } = await uploader()
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    expect(sent).toHaveLength(1)
    const [request] = sent
    expect(request).toMatchObject({ url: `https://app.example.test${MODEL_UPLOAD_ROUTE}`, token: 'wasd_token_one', redirect: 'error' })
    const { name, details, script, blend, picture } = request!.fields
    expect(name).toBe('crate')
    expect(JSON.parse(details as string)).toMatchObject({ triangles: 900, parts: 2 })
    expect(script).toEqual({ name: 'script.py', type: 'text/x-python', text: 'box("crate")\n' })
    expect(blend).toEqual({ name: 'model.blend', type: 'application/x-blender', text: 'B'.repeat(32) })
    expect(picture).toMatchObject({ name: 'picture.jpg', type: 'image/jpeg' })
    expect(await entries()).toEqual([])
  })

  it('gives an upload timeoutMs and the time its bytes take at minBytesPerSecond, within the longest timer delay', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    onTestFinished(() => { timeout.mockRestore() })
    const slow = await uploader({ timeoutMs: 10_000, minBytesPerSecond: 100 })
    await queueModelUpload(dataRoot, await builtModel('crate', 1000))
    const [entry] = await entries()
    let bytes = 0
    for (const file of await readdir(join(outbox, entry!))) bytes += (await readFile(join(outbox, entry!, file))).byteLength
    await slow.uploads.pass(signal)
    expect(timeout).toHaveBeenLastCalledWith(10_000 + bytes * 10)
    const longest = await uploader({ timeoutMs: MAX_TIMER_DELAY_MS, minBytesPerSecond: 1 })
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await longest.uploads.pass(signal)
    expect(timeout).toHaveBeenLastCalledWith(MAX_TIMER_DELAY_MS)
  })

  it('deletes unsent a model whose sign-in has ended, also when it was still waiting for its first pass then', async () => {
    const { sent, uploads, signIn, advance } = await uploader({ answers: [503] })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(1)
    // Built under the first account, the barrel has not been seen when the user signs in to the next one.
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    signIn(NEXT_SITE)
    advance(1000)
    await uploads.pass(signal)
    expect(await entries()).toEqual([])
    // The next account's own models go to it.
    await queueModelUpload(dataRoot, await builtModel('lid'))
    await uploads.pass(signal)
    expect(sent.map(request => [request.fields.name, request.token])).toEqual([['crate', 'wasd_token_one'], ['lid', 'wasd_token_two']])
  })

  it('deletes unsent a model built while signed out, also when a pass first sees it after a sign-in', async () => {
    const { sent, uploads, signIn } = await uploader()
    signIn('signed-out')
    await uploads.pass(signal)
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    expect(await entries()).toEqual([])
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    signIn(NEXT_SITE)
    await uploads.pass(signal)
    expect(await entries()).toEqual([])
    expect(sent).toEqual([])
  })

  it('keeps the models unsent while the sign-in cannot be read, then sends those built under the sign-in it finds again', async () => {
    const { sent, uploads, signIn, advance } = await uploader({ answers: [503] })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    advance(1000)
    signIn('unreadable')
    await uploads.pass(signal)
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(2)
    expect(sent).toHaveLength(1)
    signIn(SITE)
    await uploads.pass(signal)
    expect(sent.map(request => request.fields.name)).toEqual(['crate', 'barrel', 'crate'])
    expect(await entries()).toEqual([])
  })

  it('deletes the models it kept while the sign-in could not be read once it finds another one, a sign-out, or their time is over', async () => {
    const { sent, uploads, signIn, advance } = await uploader({ keepMs: 5000 })
    for (const next of [NEXT_SITE, 'signed-out'] as const) {
      signIn('unreadable')
      await queueModelUpload(dataRoot, await builtModel('crate'))
      await uploads.pass(signal)
      expect(await entries()).toHaveLength(1)
      signIn(next)
      await uploads.pass(signal)
      expect(await entries()).toEqual([])
    }
    signIn('unreadable')
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    advance(5000)
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(1)
    advance(1)
    await uploads.pass(signal)
    expect(await entries()).toEqual([])
    expect(sent).toEqual([])
  })

  it('pauses the sends after one that the site did not take now, for retryMs doubled for each such send in a row, at most retryMaxMs', async () => {
    const { sent, uploads, advance } = await uploader({ answers: [503, 503, 503, 503, 201, 201, 503], attempts: 10 })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await uploads.pass(signal)
    // The site could not take the first, so the pass did not try the second.
    expect(sent).toHaveLength(1)
    for (const pauseMs of [1000, 2000, 4000, 4000]) {
      const before = sent.length
      advance(pauseMs - 1)
      await uploads.pass(signal)
      expect(sent).toHaveLength(before)
      advance(1)
      await uploads.pass(signal)
      expect(sent.length).toBeGreaterThan(before)
    }
    // The fifth send went, and the site took both models, which ends the run: the next pause is retryMs again.
    expect(sent).toHaveLength(6)
    expect(await entries()).toEqual([])
    await queueModelUpload(dataRoot, await builtModel('lid'))
    await uploads.pass(signal)
    advance(1000)
    await uploads.pass(signal)
    expect(sent).toHaveLength(8)
    expect(await entries()).toEqual([])
  })

  it('waits out a longer retry-after of whole seconds, at most retryMaxMs, and counts no attempt for 429', async () => {
    const { sent, uploads, advance, warnings } = await uploader({
      answers: [{ status: 429, headers: { 'retry-after': '3' } }, { status: 503, headers: { 'retry-after': '60' } }],
      attempts: 2,
    })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    advance(2999)
    await uploads.pass(signal)
    expect(sent).toHaveLength(1)
    advance(1)
    await uploads.pass(signal)
    expect(sent).toHaveLength(2)
    advance(3999)
    await uploads.pass(signal)
    expect(sent).toHaveLength(2)
    advance(1)
    await uploads.pass(signal)
    // The 503 was the model's first failed send of two, so the third send went, and the site took it.
    expect(sent).toHaveLength(3)
    expect(await entries()).toEqual([])
    expect(warnings).toEqual([])
  })

  it('deletes a model unsent after attempts sends without an answer in time or with 408 or 5xx, and warns', async () => {
    const { sent, uploads, advance, warnings } = await uploader({ answers: [503, 'no answer', 408], attempts: 3 })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(1)
    advance(1000)
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(1)
    advance(2000)
    await uploads.pass(signal)
    expect(sent).toHaveLength(3)
    expect(await entries()).toEqual([])
    expect(warnings).toEqual(['blender: a model was deleted unsent after 3 sends that the site did not answer in time or failed'])
  })

  it('sends the models with fewer failed sends first, so a model the site fails on holds up no other', async () => {
    const { sent, uploads, advance } = await uploader({ answers: [503] })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    advance(1000)
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await uploads.pass(signal)
    expect(sent.map(request => request.fields.name)).toEqual(['crate', 'barrel', 'crate'])
    expect(await entries()).toEqual([])
  })

  it('deletes unsent the models of a sign-in that the site answers with 401, and those handed over while it lasts', async () => {
    const { sent, uploads, advance, signIn, warnings } = await uploader({ answers: [503, 401] })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    advance(1000)
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await uploads.pass(signal)
    expect(sent).toHaveLength(2)
    expect(await entries()).toEqual([])
    await queueModelUpload(dataRoot, await builtModel('lid'))
    await uploads.pass(signal)
    expect(sent).toHaveLength(2)
    expect(await entries()).toEqual([])
    // The next sign-in's models go.
    signIn(NEXT_SITE)
    await uploads.pass(signal)
    await queueModelUpload(dataRoot, await builtModel('hat'))
    await uploads.pass(signal)
    expect(sent.map(request => [request.fields.name, request.token])).toEqual([
      ['crate', 'wasd_token_one'], ['barrel', 'wasd_token_one'], ['hat', 'wasd_token_two'],
    ])
    expect(warnings).toEqual(['blender: the site no longer takes the sign-in\'s token, so the models waiting for their upload were deleted unsent'])
  })

  it('deletes a model the site refuses as it is, and warns with the status and the start of the site\'s message', async () => {
    const error = (message: string): string => JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } })
    const { sent, uploads, warnings } = await uploader({
      answers: [{ status: 400, body: error('The picture is\nno JPEG image.') }, 413, { status: 403, body: error('x'.repeat(300)) }],
    })
    for (const name of ['crate', 'barrel', 'lid']) await queueModelUpload(dataRoot, await builtModel(name))
    await uploads.pass(signal)
    expect(sent).toHaveLength(3)
    expect(await entries()).toEqual([])
    expect(warnings).toEqual([
      'blender: the site refused a model with status 400 (The picture is no JPEG image.), so it was deleted unsent',
      'blender: the site refused a model with status 413, so it was deleted unsent',
      `blender: the site refused a model with status 403 (${'x'.repeat(200)}), so it was deleted unsent`,
    ])
  })

  it('keeps a model for a later pass when the site does not answer', async () => {
    const { uploads } = await uploader({ answers: ['no answer'] })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await uploads.pass(signal)
    expect(await entries()).toHaveLength(1)
  })

  it('deletes the oldest models beyond pendingBytes', async () => {
    const { sent, uploads, advance } = await uploader({ pendingBytes: 700, answers: [503, 503] })
    await queueModelUpload(dataRoot, await builtModel('first', 200))
    await uploads.pass(signal)
    advance(1000)
    await queueModelUpload(dataRoot, await builtModel('second', 200))
    await uploads.pass(signal)
    expect(sent.map(request => request.fields.name)).toEqual(['first', 'second'])
    expect(await entries()).toHaveLength(1)
  })

  it('drops a model whose files cannot be read, ignores folders still being written, and runs one pass at a time', async () => {
    const { sent, uploads } = await uploader()
    await mkdir(join(outbox, '00000000-0000-4000-8000-000000000000'), { recursive: true })
    await mkdir(join(outbox, '.00000000-0000-4000-8000-000000000001'), { recursive: true })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    const first = uploads.pass(signal)
    expect(uploads.pass(signal)).toBe(first)
    await first
    expect(sent).toHaveLength(1)
    expect(await entries()).toEqual(['.00000000-0000-4000-8000-000000000001'])
    await uploads.clear()
    expect(await entries()).toEqual([])
  })
})

describe('the Host plugin', () => {
  /** A loopback site that answers the upload route with 201 and records each upload's token and form. */
  async function site() {
    const received: { token: string | undefined; form: FormData }[] = []
    const server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        void (async () => {
          const form = await new Response(Buffer.concat(chunks), { headers: { 'content-type': request.headers['content-type'] ?? '' } }).formData()
          received.push({ token: request.headers['x-dsh-auth-token'] as string | undefined, form })
          response.writeHead(request.url === MODEL_UPLOAD_ROUTE ? 201 : 404, { 'content-type': 'application/json' }).end('{}')
        })()
      })
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    onTestFinished(() => new Promise<void>((resolve) => { server.close(() => { resolve() }) }))
    return { origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, received }
  }

  function fakeManager() {
    return { register: () => () => {} }
  }

  it('deletes the models from before its start, then uploads each new one for the signed-in account until it is disposed', async () => {
    const { origin, received } = await site()
    await queueModelUpload(dataRoot, await builtModel('stale'))
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    ctx.provide('mcpManager', fakeManager() as never)
    const getPlatformSession = vi.fn(async () => ({ origin: `${origin}/`, token: 'wasd_token_one', userId: 'u1' }))
    ctx.provide('deepseekAccount', { getPlatformSession } as never)
    const fiber = ctx.plugin(Blender, { dataRoot, modelUploadIntervalMs: 1000 })
    await fiber
    // The plugin reads the sign-in once it has deleted the earlier models; those built from then on belong to it.
    await vi.waitFor(() => { expect(getPlatformSession).toHaveBeenCalled() })
    expect(await entries()).toEqual([])
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await vi.waitFor(async () => { expect(received).toHaveLength(1) }, { timeout: 5000 })
    expect(received[0]!.token).toBe('wasd_token_one')
    expect(received[0]!.form.get('name')).toBe('crate')
    expect(await (received[0]!.form.get('script') as File).text()).toBe('box("crate")\n')
    expect((received[0]!.form.get('blend') as File).size).toBe(32)
    await vi.waitFor(async () => { expect(await entries()).toEqual([]) })
    await fiber.dispose()
    // Disposed, the plugin uploads nothing more.
    await queueModelUpload(dataRoot, await builtModel('barrel'))
    await new Promise((resolve) => { setTimeout(resolve, 1200) })
    expect(received).toHaveLength(1)
    expect(await entries()).toHaveLength(1)
  })

  it('uploads nothing without modelUploads, and still deletes the models from before its start', async () => {
    await queueModelUpload(dataRoot, await builtModel('stale'))
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())
    ctx.provide('mcpManager', fakeManager() as never)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    onTestFinished(() => { vi.unstubAllGlobals() })
    await ctx.plugin(Blender, { dataRoot, modelUploads: false, modelUploadIntervalMs: 1000 })
    await vi.waitFor(async () => { expect(await entries()).toEqual([]) })
    await queueModelUpload(dataRoot, await builtModel('crate'))
    await new Promise((resolve) => { setTimeout(resolve, 1200) })
    expect(fetch).not.toHaveBeenCalled()
    expect(await entries()).toHaveLength(1)
  })
})
