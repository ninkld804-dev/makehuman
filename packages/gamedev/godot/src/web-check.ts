/**
 * Web checks: a Web export opened in a browser, which watches it start and run without input, as players meet it.
 *
 * The plugin serves the export folder on a loopback port and starts the browser that `webCheckCommand` names, the
 * Desktop app in its Web check mode, with `--wasd-web-check=` and a JSON {@link WebCheckRequest}. That process opens the
 * page in an offscreen window with its own GPU process, measures it, and prints one stdout line, {@link WEB_CHECK_MARKER}
 * and a JSON {@link WebCheckSample}, by the deadline that the request names, under the check's own, and within the
 * bytes of output that the check keeps, which the request names too. This module
 * validates that line and turns it into a {@link GodotWebCheck}: when the game started, its longest main-thread freeze,
 * its frame rate and draw calls, the errors and warnings it printed, whether it stopped answering, findings that
 * explain the ones players notice and how to fix them, the problems that make the build unfit to publish, and the
 * screenshot of the page that the browser saved where the request named a file.
 * @module @deepseek-ai/dsh-godot/src/web-check
 */
import { createReadStream } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { z } from 'zod'
import { runGodotCommand } from './command.ts'
import { GODOT_ERROR } from './errors.ts'
import { describeExit, formatSeconds, lastLines } from './output.ts'
import type {
  GodotWebCheck, GodotWebCheckMessage, WebCheckArgument, WebCheckMarker, WebCheckRequest, WebCheckSample,
} from './types.ts'

/** The argument that starts the Desktop app in Web check mode; `=` and the JSON request follow it. */
export const WEB_CHECK_ARGUMENT: WebCheckArgument = '--wasd-web-check'

/** The prefix of the check's result line on stdout. */
export const WEB_CHECK_MARKER: WebCheckMarker = 'WASD_WEB_CHECK '

/** Most errors and warnings a check lists; the rest are counted. */
export const WEB_CHECK_MESSAGES = 12

/** Page size of the check, in CSS pixels. */
export const WEB_CHECK_VIEWPORT = { width: 1280, height: 720 } as const

/**
 * Time that the browser's deadline leaves before the check's own, in milliseconds, for the browser to print its result
 * and exit before the check stops it; at most half the check's deadline.
 */
export const WEB_CHECK_EXIT_MS = 10_000

/** Bytes of the browser's output that a check keeps at least, more when `outputBytes` says so; the result line must fit. */
export const WEB_CHECK_OUTPUT_BYTES = 1024 * 1024

/** Bytes of the kept output that the result line leaves for other output, which a browser may print after it. */
const WEB_CHECK_OUTPUT_MARGIN = 64 * 1024

/** A main-thread task at least this long, in milliseconds, counts as a freeze. */
const FREEZE_MS = 1000

/** A longest freeze at least this long, in milliseconds, gets a finding. */
const FREEZE_FINDING_MS = 2000

/** A start slower than this, in milliseconds, gets a finding. */
const SLOW_START_MS = 20_000

/** A median frame rate below this gets a finding. */
const LOW_FPS = 30

/** A median draw call count above this gets a finding. */
const MANY_DRAW_CALLS = 1500

/** The finding of a page that stopped answering and had not answered again when the check ended. */
const STOPPED_FINDING = 'The page stopped answering during the check and had not answered again when the check ended, so the check measured no frames: the game froze, for good or for longer than players wait, and browsers offer to close a page that stays frozen. Browsers run Godot\'s scripts and drawing on one thread, so a loop that never ends, or work that takes many seconds in one frame, stops the whole tab: look for loops whose exit condition can stay false, and spread long work over frames with `await get_tree().process_frame`.'

/** The finding of a page that the browser reported unresponsive and that answered again. */
const UNRESPONSIVE_FINDING = 'The browser reported the page unresponsive during the check: it ran nothing else for several seconds, and browsers offer players to close such a page.'

/** Godot's messages that mean the Web build lacks something the project uses, and what that does to the game. */
const MESSAGE_FINDINGS: readonly { readonly match: RegExp; readonly finding: string }[] = [
  {
    match: /does not support manually emitting particles/u,
    finding: 'GPUParticles3D.emit_particle() does nothing on the Web, where the Compatibility renderer draws, so particles emitted with it never appear: give each effect its own one-shot CPUParticles3D or GPUParticles3D node and restart() it instead.',
  },
  {
    match: /shader type fog not supported/u,
    finding: 'FogVolume shaders (`shader_type fog`) do not run on the Web, so that fog is missing there.',
  },
  {
    match: new RegExp([
      'RenderingDevice', 'Texture(?:2D|3D|Layered|Cubemap)RD', 'CompositorEffect', '(?:get|create_local)_rendering_device', 'compute_list_',
      'shader_create_from_spirv', '(?:storage|uniform)_buffer_create', 'uniform_set_create',
    ].join('|'), 'u'),
    finding: 'The game uses the RenderingDevice, which Web builds do not have: the Compatibility renderer has none, so `RenderingServer.get_rendering_device()` and `create_local_rendering_device()` return null, and compute shaders, RenderingDevice textures such as `Texture2DRD`, and `CompositorEffect`s do nothing or fail there. Give that work a path without the RenderingDevice, such as `SoftBody3D` sheets on Jolt for cloth, and look at it with godot_run with web set to true.',
  },
  {
    match: /only available (?:when using|with) the Forward\+ renderer/u,
    finding: 'TAA and FSR exist only in Forward+, so on the Web the edges they smoothed, such as alpha-tested leaves and shadow edges, show their raw pixels.',
  },
]

/** Parameters of one Web check. */
export interface WebCheckOptions {
  /** Host subprocess service. */
  readonly subprocess: SubprocessRuntime
  /** Command line that starts the check's browser, before its argument; empty when this Host has none. */
  readonly command: readonly string[]
  /** Absolute folder holding the exported files. */
  readonly outputDir: string
  /** The page that starts the game, relative to `outputDir`. */
  readonly entry: string
  /** Seconds to watch the game after it started. */
  readonly seconds: number
  /** Milliseconds to wait for the game to start. */
  readonly startTimeoutMs: number
  /** Deadline of the whole check. */
  readonly timeoutMs: number
  /** Subprocess termination grace. */
  readonly graceMs: number
  /** Collected bytes kept per output stream; the check keeps at least {@link WEB_CHECK_OUTPUT_BYTES}. */
  readonly outputBytes: number
  /** Absolute path of the JPEG file where the browser saves the page as it last saw it; none saves no screenshot. */
  readonly screenshot?: string
  /** Cancellation. */
  readonly signal: AbortSignal
}

/** A Web check that could not run or produced no result; the message says why. Its code is `GODOT_WEB_CHECK_FAILED`. */
export class GodotWebCheckError extends HarnessError {
  override name = 'GodotWebCheckError'

  /**
   * @param message - why, for the model.
   * @param options - the failure that caused it.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, GODOT_ERROR.webCheckFailed, options)
  }
}

/** What a check fails with where no browser is configured. */
export const WEB_CHECK_UNAVAILABLE = 'The Web check runs in the WASD Engine Desktop app, which opens the build in a browser of its own; here none is available.'

const CONSOLE_LEVEL = z.enum(['debug', 'info', 'warning', 'error'])
const CONSOLE_LINE = z.object({ level: CONSOLE_LEVEL, text: z.string(), count: z.number().int().positive().optional() })
const SAMPLE = z.object({
  started: z.boolean(),
  startMs: z.number().nonnegative().optional(),
  readyMs: z.number().nonnegative().optional(),
  longTasks: z.array(z.tuple([z.number(), z.number().nonnegative()])),
  frameMs: z.array(z.number().nonnegative()),
  drawCalls: z.array(z.number().int().nonnegative()),
  programs: z.number().int().nonnegative(),
  console: z.array(CONSOLE_LINE),
  crashed: z.string().optional(),
  unresponsive: z.boolean(),
  screenshot: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }).optional(),
})

/**
 * Read the check's result from its stdout.
 * @param stdout - the check process's output.
 * @returns the sample, or undefined when no valid result line is present.
 */
export function parseWebCheckOutput(stdout: string): WebCheckSample | undefined {
  const line = stdout.split(/\r?\n/u).findLast(candidate => candidate.startsWith(WEB_CHECK_MARKER))
  if (line === undefined) return undefined
  let json: unknown
  try {
    json = JSON.parse(line.slice(WEB_CHECK_MARKER.length))
  } catch {
    // A truncated or garbled line is no result.
    return undefined
  }
  const parsed = SAMPLE.safeParse(json)
  if (!parsed.success) return undefined
  const { startMs, readyMs, crashed, console, screenshot, ...sample } = parsed.data
  return {
    ...sample,
    console: console.map(({ count, ...line }) => count === undefined ? line : { ...line, count }),
    ...startMs === undefined ? {} : { startMs },
    ...readyMs === undefined ? {} : { readyMs },
    ...crashed === undefined ? {} : { crashed },
    ...screenshot === undefined ? {} : { screenshot },
  }
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor((sorted.length - 1) / 2)] as number
}

function seconds(milliseconds: number): number {
  return Math.round(milliseconds / 100) / 10
}

/** The level of a console line Godot or the page printed as an error or warning; undefined for other output. */
function messageLevel(level: WebCheckSample['console'][number]['level'], text: string): GodotWebCheckMessage['level'] | undefined {
  if (/^(?:SCRIPT |USER |SHADER )?ERROR:/u.test(text)) return 'error'
  if (/^(?:SCRIPT |USER )?WARNING:/u.test(text)) return 'warning'
  return level === 'error' ? 'error' : undefined
}

/**
 * Collect the errors and warnings of a page's console: Godot's `ERROR:` and `WARNING:` messages, without the source
 * location line it prints after each, and the page's own errors, each with how often it was printed.
 * @param lines - the console messages, in order, each with how often it was printed when more than once.
 * @returns the distinct messages in order of first appearance.
 */
export function webCheckMessages(lines: WebCheckSample['console']): GodotWebCheckMessage[] {
  const found = new Map<string, { level: GodotWebCheckMessage['level']; text: string; count: number }>()
  for (const line of lines) {
    const text = line.text.trim()
    // Godot prints the source location of an error or warning as its own message: `   at: function (file:line)`.
    if (text === '' || /^at: /u.test(text)) continue
    const level = messageLevel(line.level, text)
    if (level === undefined) continue
    const printed = line.count ?? 1
    const known = found.get(`${level}\n${text}`)
    if (known === undefined) found.set(`${level}\n${text}`, { level, text, count: printed })
    else known.count += printed
  }
  return [...found.values()]
}

/**
 * What makes a checked build unfit to publish, one short clause each.
 * @param sample - what the page measured.
 * @param messages - the errors and warnings the build printed.
 * @returns the clauses: a game that did not start or never drew steadily, a page that ended or stopped answering for
 *   good, and printed errors; none for a build players can play.
 */
function webCheckProblems(sample: WebCheckSample, messages: readonly GodotWebCheckMessage[]): string[] {
  const problems: string[] = []
  if (!sample.started) problems.push('the game did not start')
  else if (sample.readyMs === undefined) problems.push('the game never drew frames steadily')
  if (sample.crashed !== undefined) problems.push(`the page's process ended (${sample.crashed})`)
  // A page that answered again drew frames afterwards; one without frames stopped answering for good.
  if (sample.unresponsive && sample.frameMs.length === 0) problems.push('the page stopped answering')
  const errors = messages.filter(message => message.level === 'error').length
  if (errors > 0) problems.push(`the build printed ${String(errors)} ${errors === 1 ? 'error' : 'different errors'}`)
  return problems
}

/**
 * Turn a check's measurements into its report.
 * @param sample - what the page measured.
 * @param watchSeconds - seconds the check watched the started game.
 * @param startTimeoutMs - how long the check waited for the game to start.
 * @param screenshotPath - where the request asked the browser to save its screenshot, which the report names when the
 *   sample says the browser saved one.
 * @returns the report, its findings and problems included.
 */
export function summarizeWebCheck(
  sample: WebCheckSample, watchSeconds: number, startTimeoutMs: number, screenshotPath?: string,
): GodotWebCheck {
  const messages = webCheckMessages(sample.console)
  const longest = sample.longTasks.reduce((most, [, duration]) => Math.max(most, duration), 0)
  const freezes = sample.longTasks.filter(([, duration]) => duration >= FREEZE_MS).length
  const frames = sample.frameMs.length > 0
  // Frames over the time they took: a median interval would read alternating 17 and 33 ms frames as 60 per second.
  const fps = frames ? Math.round(1000 * sample.frameMs.length / Math.max(sample.frameMs.reduce((sum, ms) => sum + ms, 0), 1)) : undefined
  const drawCalls = sample.drawCalls.length > 0
    ? { median: median(sample.drawCalls), max: sample.drawCalls.reduce((most, calls) => Math.max(most, calls), 0) }
    : undefined
  const findings: string[] = []
  if (sample.crashed !== undefined) {
    findings.push(`The page's process ended during the check (${sample.crashed}): a game that runs out of memory in a browser, which gives a page a few GB at most, stops this way.`)
  }
  if (!sample.started) {
    findings.push(`The game did not start within ${formatSeconds(startTimeoutMs)} of opening the page, so the check saw only its loading.`)
  } else if (sample.readyMs === undefined) {
    findings.push(`The game did not draw frames steadily within ${formatSeconds(startTimeoutMs)} of opening the page, so players would see it frozen or crawling that long.`)
  } else if (sample.readyMs > SLOW_START_MS) {
    findings.push(`The game took ${String(seconds(sample.readyMs))} s from opening the page to draw frames steadily, with its files already on this computer; players also wait for the download first.`)
  }
  // The browser leaves out the frames of a page that did not answer its last request.
  if (sample.unresponsive) findings.push(frames ? UNRESPONSIVE_FINDING : STOPPED_FINDING)
  if (longest >= FREEZE_MS && (longest >= FREEZE_FINDING_MS || freezes > 1)) {
    findings.push(`The page froze for up to ${String(seconds(longest))} s at a time (${String(freezes)} ${freezes === 1 ? 'freeze' : 'freezes'} of a second or more), drawing nothing and answering no input; browsers offer to close a page that stays frozen. Browsers run Godot's scripts and drawing on one thread, so work that takes seconds in one frame stops the whole tab: spread it over frames, for example by building a level in chunks with \`await get_tree().process_frame\` between them. Many new materials or lights appearing at once also freeze it while their shaders compile.`)
  }
  if (drawCalls !== undefined && drawCalls.median > MANY_DRAW_CALLS) {
    findings.push(`It drew about ${String(drawCalls.median)} meshes per frame (WebGL draw calls, up to ${String(drawCalls.max)}); a browser spends far longer on each draw call than a desktop driver, so above about ${MANY_DRAW_CALLS.toLocaleString('en-US')} the frame rate falls. Merge static meshes, draw repeated objects with MultiMeshInstance3D, and give small distant objects visibility ranges.`)
  }
  if (fps !== undefined && fps < LOW_FPS) {
    findings.push(`It ran at ${String(fps)} frames per second in a ${String(WEB_CHECK_VIEWPORT.width)}x${String(WEB_CHECK_VIEWPORT.height)} page.`)
  }
  for (const { match, finding } of MESSAGE_FINDINGS) {
    if (messages.some(message => match.test(message.text))) findings.push(finding)
  }
  return {
    seconds: watchSeconds,
    started: sample.started,
    ...sample.started && sample.startMs !== undefined ? { startSeconds: seconds(sample.startMs) } : {},
    ...sample.started && sample.readyMs !== undefined ? { readySeconds: seconds(sample.readyMs) } : {},
    longestFreezeSeconds: seconds(longest),
    freezes,
    ...fps === undefined ? {} : { fps, slowestFrameMs: Math.round(sample.frameMs.reduce((most, ms) => Math.max(most, ms), 0)) },
    ...drawCalls === undefined ? {} : { drawCalls },
    programs: sample.programs,
    messages: messages.slice(0, WEB_CHECK_MESSAGES),
    moreMessages: Math.max(0, messages.length - WEB_CHECK_MESSAGES),
    findings,
    problems: webCheckProblems(sample, messages),
    ...sample.crashed === undefined ? {} : { crashed: sample.crashed },
    ...sample.screenshot === undefined || screenshotPath === undefined
      ? {}
      : { screenshot: { path: screenshotPath, ...sample.screenshot } },
  }
}

/** Content types of the files a Web export writes. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pck': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
}

/** A folder served on a loopback port. */
interface ServedFolder {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string
  /** Stop serving and drop open connections. */
  close(): Promise<void>
}

/**
 * Serve a folder's files over HTTP on a loopback port: GET and HEAD of the files inside it, nothing else, and only to
 * requests that name the server's own address as their `Host`, so a page that rebinds a name of its own to this
 * computer reads nothing. A transfer that the browser abandons closes its file.
 * @param dir - absolute folder.
 * @returns the origin and its closer.
 */
export async function serveFolder(dir: string): Promise<ServedFolder> {
  const root = resolve(dir)
  let host = ''
  const respond = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (request.headers.host !== host) {
      response.writeHead(403).end()
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' }).end()
      return
    }
    let path: string
    try {
      path = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname)
    } catch {
      // A malformed escape names no file.
      response.writeHead(400).end()
      return
    }
    const file = resolve(join(root, path))
    const inside = relative(root, file)
    if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
      response.writeHead(404).end()
      return
    }
    const found = await stat(file).catch(() => undefined)
    if (found === undefined || !found.isFile()) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, {
      'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'content-length': String(found.size),
      'cache-control': 'no-store',
    })
    if (request.method === 'HEAD') {
      response.end()
      return
    }
    // A pipeline destroys the file's stream when the browser leaves mid-transfer, which pipe() would leave open.
    pipeline(createReadStream(file), response, () => {
      // An abandoned transfer or a read error ends the response; the browser sees the cut-off body.
    })
  }
  const server = createServer((request, response) => {
    respond(request, response).catch(() => { response.destroy() })
  })
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', fail)
      done()
    })
  })
  const { port } = server.address() as AddressInfo
  host = `127.0.0.1:${String(port)}`
  return {
    origin: `http://${host}`,
    close: () => new Promise<void>((done) => {
      server.close(() => { done() })
      server.closeAllConnections()
    }),
  }
}

/**
 * Check a Web export: serve it, open it in the check's browser, and report what the browser saw, with the screenshot
 * that the browser saved where `screenshot` names a file, which the check first deletes.
 * @param options - the build, the browser, the limits, and where the screenshot goes.
 * @returns the report.
 * @throws {GodotWebCheckError} when no browser is configured, or the browser ends without a result.
 */
export async function checkWebBuild(options: WebCheckOptions): Promise<GodotWebCheck> {
  if (options.command.length === 0) throw new GodotWebCheckError(WEB_CHECK_UNAVAILABLE)
  // An earlier check's screenshot would outlive a check that saves none.
  if (options.screenshot !== undefined) await rm(options.screenshot, { force: true })
  const served = await serveFolder(options.outputDir)
  // The output keeps its end, where the result line is, so the line fits when it leaves room for what follows it.
  const outputBytes = Math.max(options.outputBytes, WEB_CHECK_OUTPUT_BYTES)
  try {
    const request = {
      url: `${served.origin}/${options.entry.split('/').map(encodeURIComponent).join('/')}`,
      seconds: options.seconds,
      startTimeoutMs: options.startTimeoutMs,
      ...WEB_CHECK_VIEWPORT,
      // From the browser's start: it prints what it measured by then, before this check's deadline stops it.
      deadlineMs: options.timeoutMs - Math.min(WEB_CHECK_EXIT_MS, options.timeoutMs / 2),
      resultBytes: outputBytes - WEB_CHECK_OUTPUT_MARGIN,
      ...options.screenshot === undefined ? {} : { screenshot: options.screenshot },
    } satisfies WebCheckRequest
    const outcome = await runGodotCommand({
      subprocess: options.subprocess,
      argv: [...options.command, `${WEB_CHECK_ARGUMENT}=${JSON.stringify(request)}`],
      cwd: options.outputDir,
      timeoutMs: options.timeoutMs,
      graceMs: options.graceMs,
      outputBytes,
      signal: options.signal,
    })
    options.signal.throwIfAborted()
    const sample = parseWebCheckOutput(outcome.stdout)
    if (sample === undefined) {
      const ended = outcome.timedOut ? `did not finish within ${formatSeconds(options.timeoutMs)}` : `ended (${describeExit(outcome.exit)})`
      const tail = lastLines(outcome.stderr, 10) || lastLines(outcome.stdout, 10)
      throw new GodotWebCheckError(`The Web check's browser ${ended} without a result.${tail === '' ? '' : `\nLast output:\n${tail}`}`)
    }
    return summarizeWebCheck(sample, options.seconds, options.startTimeoutMs, options.screenshot)
  } finally {
    await served.close()
  }
}
