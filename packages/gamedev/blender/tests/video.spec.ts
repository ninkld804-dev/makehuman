/**
 * `edit_video`: its argument checks and defaults, the edit it hands the renderer, the result of each way a run ends, and
 * the renderer's hidden file of a video whose render did not finish, which is each call's own.
 */
import { existsSync } from 'node:fs'
import { link, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { AppToolDependencies } from '@deepseek-ai/dsh-app-mcp'
import type { ScriptCall, ScriptCallReport, ScriptRunReport } from '../src/scripts.ts'
import {
  EDIT_VIDEO_SCRIPT, EDITS_FOLDER, editFiles, editReportText, editSpec, editVideoTool, partialVideoPath, type EditVideoArgs,
  type EditVideoReport,
} from '../src/video.ts'

let root = ''
let media = ''
let clip = ''
let still = ''
let voice = ''
let music = ''
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-blender-video-'))
  media = join(root, 'game')
  await mkdir(media)
  clip = join(media, 'jump.mp4')
  still = join(media, 'boss.png')
  voice = join(media, 'voice.mp3')
  music = join(media, 'music.mp3')
  for (const file of [clip, still, voice, music]) await writeFile(file, 'x')
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

const signal = new AbortController().signal
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])

/**
 * The tool with script runs that record each call and end it as `end` says, writing the run's files first. The script
 * runs delete the run's folder once the tool has read it, as a newer call may.
 */
function harness(end?: (call: ScriptCall, files: string) => Promise<Partial<ScriptRunReport>>) {
  const calls: { call: ScriptCall; edit: string }[] = []
  const dependencies: AppToolDependencies = {
    call: async () => null, takeNotes: () => [], stopWorker: async () => false, dataRoot: join(root, 'data'), requestTimeoutMs: 600_000, maxTimeoutMs: 900_000,
  }
  const tool = editVideoTool(dependencies, {
    async runAndRead<T>(call: ScriptCall, _signal: AbortSignal, read: (report: ScriptCallReport) => Promise<T>): Promise<T> {
      calls.push({ call, edit: await readFile(call.runs[0]!.args[0]!, 'utf8') })
      if (end === undefined) throw new Error('no script runs in this spec')
      await mkdir(join(root, 'runs'), { recursive: true })
      const folder = await mkdtemp(join(root, 'runs', 'run-'))
      const files = join(folder, 'files')
      await mkdir(files, { recursive: true })
      const run: ScriptRunReport = {
        args: call.runs[0]!.args, folder, status: 'finished', durationMs: 1000, limitMs: call.timeoutMs, files: [], totalFiles: 0, ...await end(call, files),
      }
      try {
        return await read({
          script: call.script, runtime: 'the bpy module that WASD Engine ships', resultsDir: join(root, 'runs'), parallel: 1, durationMs: 1000,
          notes: [], runs: [run], ...run.status === 'finished' ? {} : { output: 'Traceback (most recent call last):\nMemoryError', omittedLines: 0 },
        })
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    },
  })
  const schema = z.object(tool.input)
  return {
    calls,
    schema,
    /** The arguments as the tool's schema checks them, typed as the tool's run receives them. */
    parse: (value: Record<string, unknown>): EditVideoArgs => schema.parse(value) as EditVideoArgs,
    run: async (args: Record<string, unknown>) => await tool.run(args, signal),
  }
}

/**
 * The hidden file that a call's render writes, as the edit that the call hands its run names it.
 * @param call - a call whose run has not ended, so its edit file exists.
 * @returns the file's path.
 */
async function partialOf(call: ScriptCall): Promise<string> {
  const edit = z.object({ output: z.string(), render_token: z.string() }).parse(JSON.parse(await readFile(call.runs[0]!.args[0]!, 'utf8')))
  return partialVideoPath(edit.output, edit.render_token)
}

const REPORT: EditVideoReport = {
  draft: false, width: 1920, height: 1080, fps: 30, seconds: 75.5, output: '/game/devlog/episodes/1/devlog.mp4', bytes: 50 * 1024 * 1024,
  srt: '/game/devlog/episodes/1/devlog.srt',
  scenes: [
    { scene: 1, start: 0, end: 5.2, narration: { start: 0.3, end: 4.9 }, shots: [{ start: 0, end: 5.2, kind: 'video', file: '/game/jump.mp4', from: 1, to: 6.2 }] },
    { scene: 2, start: 4.7, end: 8, title: 'Devlog #1', shots: [{ start: 4.7, end: 8, kind: 'color' }] },
    {
      scene: 3, start: 7.5, end: 75.5, label: 'Boss', shots: [
        { start: 7.5, end: 9.5, kind: 'image', file: '/game/boss.png' },
        { start: 9.5, end: 75.5, kind: 'video', file: '/game/boss.mp4', from: 0, to: 33, speed: 0.5 },
      ],
    },
  ],
  music: [{ file: '/game/music.mp3', start: 0, end: 75.5 }],
  captions: 4, warnings: ['Scene 3 runs 66.0 s past its narration.'], sheets: [], sheet_frames: 4, render_seconds: 41.25,
}

describe('arguments', () => {
  const { schema, parse } = harness()

  it('takes an edit with an absolute .mp4 output and at least one scene of shots', () => {
    expect(schema.safeParse({ output: '/v/devlog.MP4', scenes: [{ shots: [{ color: '#10141c' }] }] }).success).toBe(true)
    expect(schema.safeParse({ output: 'devlog.mp4', scenes: [{ shots: [{ color: '#10141c' }] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mov', scenes: [{ shots: [{ color: '#10141c' }] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', scenes: [] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', scenes: [{ shots: [] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', scenes: [{ shots: [{ color: 'red' }] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', scenes: [{ shots: [{ file: '/v/a.mp4', speed: 5 }] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', width: 1081, scenes: [{ shots: [{ color: '#000000' }] }] }).success).toBe(false)
    expect(schema.safeParse({ output: '/v/devlog.mp4', timeout_seconds: 901, scenes: [{ shots: [{ color: '#000000' }] }] }).success).toBe(false)
  })

  it('fills in every default and tells each shot\'s kind by its file', () => {
    const spec = editSpec(parse({
      output: '/v/devlog.mp4',
      scenes: [
        { shots: [{ file: '/v/Jump.MP4' }, { file: '/v/boss.png', zoom: 1.1 }], narration: '/v/voice.mp3', caption: 'Two jumps.' },
        { shots: [{ color: '#336699', seconds: 2 }], title: 'Devlog #1', subtitle: 'A boss', transition: 'cut' },
        { shots: [{ file: '/v/jump.mp4', from: 1, to: 2, speed: 0.5, fit: 'fill' }] },
      ],
      music: [{ file: '/v/music.mp3' }],
      sounds: [{ file: '/v/blip.wav', at: 3 }],
    }))
    expect(spec).toEqual({
      output: '/v/devlog.mp4', render_token: expect.stringMatching(/^[0-9a-f]{8}$/u) as string, draft: false, sheet: 'overview',
      width: 1920, height: 1080, fps: 30, burn_captions: false, narration_db: 0, duck_db: -12, end_fade: 1,
      scenes: [
        {
          transition: 'fade', label: null, title: null, subtitle: null, caption: 'Two jumps.', narration: { file: '/v/voice.mp3', delay: 0.3 },
          shots: [
            { kind: 'video', file: '/v/Jump.MP4', from: 0, to: null, speed: 1, zoom: 1, fit: 'fit' },
            { kind: 'image', file: '/v/boss.png', seconds: 3, zoom: 1.1, fit: 'fit' },
          ],
        },
        {
          transition: 'cut', label: null, title: 'Devlog #1', subtitle: 'A boss', caption: null, narration: null,
          shots: [{ kind: 'color', color: [0x33 / 255, 0x66 / 255, 0x99 / 255], seconds: 2, zoom: 1, fit: 'fit' }],
        },
        {
          transition: 'dissolve', label: null, title: null, subtitle: null, caption: null, narration: null,
          shots: [{ kind: 'video', file: '/v/jump.mp4', from: 1, to: 2, speed: 0.5, zoom: 1, fit: 'fill' }],
        },
      ],
      music: [{ file: '/v/music.mp3', start: 0, end: null, from: 0, volume_db: 0 }],
      sounds: [{ file: '/v/blip.wav', at: 3, volume_db: 0 }],
    })
    expect(editFiles(spec)).toEqual(['/v/Jump.MP4', '/v/boss.png', '/v/voice.mp3', '/v/jump.mp4', '/v/music.mp3', '/v/blip.wav'])
    expect(editSpec(parse({ output: '/v/d.mp4', draft: true, scenes: [{ shots: [{ color: '#000000' }] }] })).sheet).toBe('detail')
  })

  it('cuts an animated GIF as a video', () => {
    const spec = editSpec(parse({ output: '/v/d.mp4', scenes: [{ shots: [{ file: '/v/Run.GIF', from: 0.5, speed: 2 }] }] }))
    expect(spec.scenes[0]?.shots).toEqual([{ kind: 'video', file: '/v/Run.GIF', from: 0.5, to: null, speed: 2, zoom: 1, fit: 'fit' }])
  })

  it('refuses shots and scenes that cannot be', () => {
    const refused = (scene: Record<string, unknown>, music: Record<string, unknown>[] = []) => () => editSpec(parse({ output: '/v/d.mp4', scenes: [scene], music }))
    expect(refused({ shots: [{}] })).toThrow('scenes[0].shots[0] needs file or color, not both.')
    expect(refused({ shots: [{ file: '/v/a.mp4', color: '#000000' }] })).toThrow('needs file or color, not both.')
    expect(refused({ shots: [{ color: '#000000', from: 1 }] })).toThrow('scenes[0].shots[0] is a color: from, to, and speed are for videos.')
    expect(refused({ shots: [{ file: '/v/a.png', speed: 2 }] })).toThrow('is an image: from, to, and speed are for videos')
    expect(refused({ shots: [{ file: '/v/a.mp4', seconds: 2 }] })).toThrow('is a video: from and to choose its part')
    expect(refused({ shots: [{ file: '/v/a.mp4', from: 3, to: 2 }] })).toThrow('scenes[0].shots[0]: to must come after from.')
    expect(refused({ shots: [{ file: '/v/a.avi' }] })).toThrow('/v/a.avi is neither a video (.mp4, .mov, .webm, .mkv, .m4v, .gif) nor an image')
    expect(refused({ shots: [{ color: '#000000' }], subtitle: 'x' })).toThrow('scenes[0]: a subtitle goes under a title; add title.')
    expect(refused({ shots: [{ color: '#000000' }], narration_delay: 1 })).toThrow('scenes[0]: narration_delay needs narration.')
    expect(refused({ shots: [{ color: '#000000' }], narration: '/v/voice.txt' })).toThrow('scenes[0].narration: /v/voice.txt is not audio')
    expect(refused({ shots: [{ color: '#000000' }] }, [{ file: '/v/m.mp3', start: 5, end: 5 }])).toThrow('music[0]: end must come after start.')
  })
})

describe('runs', () => {
  it('renders through the renderer script and shows the first sheets', async () => {
    const { calls, run } = harness(async (_call, files) => {
      const sheets = []
      for (let index = 1; index <= 6; index++) {
        const path = join(files, `sheet-${String(index)}.jpg`)
        await writeFile(path, JPEG)
        sheets.push(path)
      }
      await writeFile(join(files, 'report.json'), JSON.stringify({ ...REPORT, sheets, sheet_frames: 70 }))
      return { exitCode: 0 }
    })
    const output = join(media, 'devlog.mp4')
    const scenes = [{ shots: [{ file: clip, from: 1 }], narration: voice }]
    const result = await run({ output, scenes, music: [{ file: music }], timeout_seconds: 120 })
    expect(calls).toHaveLength(1)
    const { call, edit } = calls[0]!
    expect(call).toMatchObject({ timeoutMs: 120_000, callTimeoutMs: 900_000, runs: [{ name: 'edit-video' }] })
    // The run reads a copy of the renderer script under the data directory, which Blender can open in a packaged app.
    const shipped = fileURLToPath(EDIT_VIDEO_SCRIPT)
    expect(shipped.endsWith(join('blender', 'py', 'wasd_edit_video.py'))).toBe(true)
    expect(dirname(dirname(call.script))).toBe(await realpath(join(root, 'data', 'payload')))
    expect(basename(call.script)).toBe('wasd_edit_video.py')
    expect(await readFile(call.script, 'utf8')).toBe(await readFile(shipped, 'utf8'))
    expect(JSON.parse(edit)).toMatchObject({ output, scenes: [{ shots: [{ kind: 'video', file: clip, from: 1 }], narration: { file: voice } }] })
    // The edit file lives only while its run reads it.
    expect(await readdir(join(root, 'data', EDITS_FOLDER))).toEqual([])
    expect(result.isError).toBeUndefined()
    expect(result.images).toHaveLength(4)
    expect(result.images?.map(image => image.mimeType)).toEqual(['image/jpeg', 'image/jpeg', 'image/jpeg', 'image/jpeg'])
    expect([...result.images?.[0]?.data ?? []]).toEqual([...JPEG])
    expect(result.text).toContain('the rest are in ')
    expect(result.text).toContain('sheet-5.jpg, ')
  })

  it('refuses missing files and an output that would replace an input before Blender starts', async () => {
    const { calls, run } = harness(async () => ({}))
    await expect(run({ output: join(media, 'out.mp4'), scenes: [{ shots: [{ file: join(media, 'gone.mp4') }, { file: still }] }] }))
      .rejects.toThrow(`These files do not exist: ${join(media, 'gone.mp4')}.`)
    await expect(run({ output: clip, scenes: [{ shots: [{ file: clip }] }] })).rejects.toThrow(`output ${clip} is one of the edit's own files`)
    // The output replaces the same input however its path spells that file.
    const roundabout = `${media}${sep}sub${sep}..${sep}jump.mp4`
    await expect(run({ output: roundabout, scenes: [{ shots: [{ file: clip }] }] }))
      .rejects.toThrow(`output ${roundabout} is ${clip}, one of the edit's own files; choose a new path.`)
    const linked = join(media, 'linked.mp4')
    await link(clip, linked)
    await expect(run({ output: linked, scenes: [{ shots: [{ file: clip }] }] })).rejects.toThrow(`output ${linked} is ${clip}, one of the edit's own files`)
    expect(calls).toEqual([])
  })

  it('returns the renderer\'s message for an edit that does not fit together', async () => {
    const { run } = harness(async (_call, files) => {
      await writeFile(join(files, 'error.json'), JSON.stringify({ message: 'Scene 1: its narration lasts 9.0 s.' }))
      return { status: 'failed', exitCode: 2 }
    })
    expect(await run({ output: join(media, 'out.mp4'), scenes: [{ shots: [{ file: clip }], narration: voice }] }))
      .toEqual({ text: 'Scene 1: its narration lasts 9.0 s.', isError: true })
  })

  it('reports a run that ended without a report', async () => {
    const { run } = harness(async () => ({ status: 'failed', signal: 'SIGSEGV' }))
    const result = await run({ output: join(media, 'out.mp4'), scenes: [{ shots: [{ file: clip }] }] })
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^Blender's edit run ended by SIGSEGV\. Its folder: .*\nEnd of its output:\n/u)
    expect(result.text.endsWith('Traceback (most recent call last):\nMemoryError')).toBe(true)
    const stopped = harness(async () => ({ status: 'timed-out' }))
    expect((await stopped.run({ output: join(media, 'out.mp4'), scenes: [{ shots: [{ file: clip }] }] })).text).toContain('was stopped at its time limit')
  })

  it('deletes the hidden file of a video whose render did not finish', async () => {
    const output = join(media, 'episode #1.mp4')
    const scenes = [{ shots: [{ file: clip }] }]
    const partials: string[] = []
    // Blender stopped at the time limit or on the server's close, and Blender cancelled, ends before it deletes the file.
    const stopped = async (call: ScriptCall): Promise<Partial<ScriptRunReport>> => {
      const partial = await partialOf(call)
      partials.push(partial)
      await writeFile(partial, 'half a video')
      return { status: 'timed-out' }
    }
    for (const end of [stopped, async (call: ScriptCall) => ({ ...await stopped(call), status: 'failed' as const, signal: 'SIGKILL' })]) {
      expect((await harness(end).run({ output, scenes })).isError).toBe(true)
    }
    const cancelled = harness(async (call) => {
      await stopped(call)
      throw new Error('cancelled by the agent')
    })
    await expect(cancelled.run({ output, scenes })).rejects.toThrow('cancelled by the agent')
    expect(partials).toHaveLength(3)
    for (const partial of partials) {
      expect(dirname(partial)).toBe(media)
      expect(basename(partial)).toMatch(/^\.episode _1\.[0-9a-f]{8}\.rendering\.mp4$/u)
      expect(existsSync(partial)).toBe(false)
    }
  })

  it('gives each call to one output a hidden file of its own, which the other call\'s end leaves alone', async () => {
    const output = join(media, 'trailer.mp4')
    const scenes = [{ shots: [{ file: clip }] }]
    let first = ''
    let second = ''
    let refusal = ''
    let kept = false
    // The second call's edit does not fit together, so its run ends before rendering while the first call's renders.
    const refused = harness(async (call, files) => {
      second = await partialOf(call)
      await writeFile(join(files, 'error.json'), JSON.stringify({ message: 'Scene 1: its narration lasts 9.0 s.' }))
      return { status: 'failed', exitCode: 2 }
    })
    const rendering = harness(async (call) => {
      first = await partialOf(call)
      await writeFile(first, 'half a video')
      refusal = (await refused.run({ output, scenes })).text
      kept = existsSync(first)
      return { status: 'timed-out' }
    })
    expect((await rendering.run({ output, scenes })).isError).toBe(true)
    expect(refusal).toBe('Scene 1: its narration lasts 9.0 s.')
    expect([dirname(first), dirname(second)]).toEqual([media, media])
    expect(second).not.toBe(first)
    expect(kept).toBe(true)
    expect(existsSync(first)).toBe(false)
  })

  it('keeps the call\'s own result or error when its hidden file cannot be deleted', async () => {
    const output = join(media, 'held.mp4')
    const scenes = [{ shots: [{ file: clip }] }]
    const held: string[] = []
    // A folder in the hidden file's place fails the deletion, as a file that another program holds open does on Windows.
    const stopped = async (call: ScriptCall): Promise<Partial<ScriptRunReport>> => {
      const partial = await partialOf(call)
      held.push(partial)
      await mkdir(partial)
      return { status: 'timed-out' }
    }
    expect((await harness(stopped).run({ output, scenes })).text).toContain('was stopped at its time limit')
    const cancelled = harness(async (call) => {
      await stopped(call)
      throw new Error('cancelled by the agent')
    })
    await expect(cancelled.run({ output, scenes })).rejects.toThrow('cancelled by the agent')
    expect(held).toHaveLength(2)
    for (const partial of held) {
      expect(existsSync(partial)).toBe(true)
      await rm(partial, { recursive: true })
    }
  })

  it('names the hidden file as the renderer does', () => {
    const named = (...parts: string[]): string => partialVideoPath(join(sep, ...parts), '0a1b2c3d')
    expect(named('game', 'devlog', 'episode #1.mp4')).toBe(join(sep, 'game', 'devlog', '.episode _1.0a1b2c3d.rendering.mp4'))
    expect(named('game', '#dir', 'devlog.MP4')).toBe(join(sep, 'game', '#dir', '.devlog.0a1b2c3d.rendering.mp4'))
    expect(named('game', 'v1.2.mp4')).toBe(join(sep, 'game', '.v1.2.0a1b2c3d.rendering.mp4'))
    expect(named('game', '.mp4')).toBe(join(sep, 'game', '..mp4.0a1b2c3d.rendering.mp4'))
  })

  it('refuses sheets outside the run\'s folder', async () => {
    const { run } = harness(async (_call, files) => {
      await writeFile(join(files, 'report.json'), JSON.stringify({ ...REPORT, sheets: [still] }))
      return {}
    })
    await expect(run({ output: join(media, 'out.mp4'), scenes: [{ shots: [{ file: clip }] }] })).rejects.toThrow('The edit run named a file outside its folder')
  })
})

describe('result text', () => {
  it('gives what was written, the timeline, the music, and the warnings', () => {
    expect(editReportText({ ...REPORT, sheets: ['/r/sheet-1.jpg'] }, 1).split('\n')).toEqual([
      'Rendered /game/devlog/episodes/1/devlog.mp4 in 41.3 s: 1:15.5 of 1920x1080 video at 30 fps, H.264 and AAC, 50.0 MiB. '
      + 'Captions: /game/devlog/episodes/1/devlog.srt.',
      'Timeline (scene.shot, video time):',
      '1 0:00.0-0:05.2, narration 0:00.3-0:04.9',
      '  1.1 0:00.0-0:05.2 jump.mp4 1.00-6.20 s',
      '2 0:04.7-0:08.0 title "Devlog #1"',
      '  2.1 0:04.7-0:08.0 color',
      '3 0:07.5-1:15.5 label "Boss"',
      '  3.1 0:07.5-0:09.5 boss.png',
      '  3.2 0:09.5-1:15.5 boss.mp4 0.00-33.00 s at 0.5x',
      'Music: music.mp3 0:00.0-1:15.5.',
      'Warning: Scene 3 runs 66.0 s past its narration.',
      'The 1 sheets below show the middle frame of each shot, 4 in all, labeled with scene.shot, video time, and the clip\'s own time.',
    ])
  })

  it('says when a draft rendered no video', () => {
    const text = editReportText({ ...REPORT, draft: true, sheets: [] }, 0)
    expect(text.split('\n')[0]).toBe('Checked the draft in 41.3 s: 1:15.5 of 1920x1080 video at 30 fps. The video was not rendered.')
    expect(text).toContain('show three frames of each shot')
  })
})
