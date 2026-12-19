/**
 * The Unreal tools against a real Unreal Engine, as the agent calls them, on a Mac or a Windows PC: the plugin compiled
 * for that engine, a project from a template, its level changed in the windowless editor, its game played with keys and
 * code, and a C++ project compiled, streamed as to a window without the Mac's layer, and packaged. No runner of CI has
 * Unreal Engine, so the suite skips unless `WASD_UNREAL_DIR` names the folder that holds `Engine`.
 * `WASD_UNREAL_CACHE_DIR` keeps the compiled plugin and Unreal's shaders for the next run, which without it go to a
 * temporary folder; the user's own shader cache stays as it is either way. No process opens a window.
 */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { callTool, compose, text, type Composition } from './composition.ts'
import { until } from './scratch.ts'

const engineRoot = process.env.WASD_UNREAL_DIR ?? ''
const cacheRoot = process.env.WASD_UNREAL_CACHE_DIR ?? ''

/** A first start compiles the shaders of everything that the template draws. */
const START_MS = 20 * 60_000

const LEVEL = '/Game/ThirdPerson/Lvl_ThirdPerson'

/** The location of the player's pawn, in whole centimeters. */
const PLAYER = '[round(v) for v in unreal.GameplayStatics.get_player_pawn(world, 0).get_actor_location().to_tuple()]'

/** C++ code that a running game shows to be compiled into it: a console variable with a value of its own. */
const ANSWER = '\n#include "HAL/IConsoleManager.h"\nstatic TAutoConsoleVariable<int32> CVarCodedAnswer(TEXT("coded.Answer"), 42, TEXT("An answer."));\n'

/** Whether a picture shows more than one color. */
async function showsSomething(image: Uint8Array): Promise<boolean> {
  const { channels } = await sharp(image).stats()
  return Math.max(...channels.map(channel => channel.stdev)) > 10
}

describe.skipIf(engineRoot === '')('Unreal tools with a real Unreal Engine', { timeout: START_MS, retry: 0 }, () => {
  let root = ''
  let composition: Composition

  /** Call a tool that must succeed, and return its text. */
  const call = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const result = await callTool(composition, name, args)
    expect(result.isError, text(result)).not.toBe(true)
    return text(result)
  }

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-unreal-e2e-')))
    const cache = cacheRoot === '' ? join(root, 'cache') : cacheRoot
    await mkdir(join(cache, 'zen'), { recursive: true })
    composition = await compose({ root, config: { engineRoot, dataRoot: join(cache, 'unreal'), engineArgs: [`-ZenDataPath=${join(cache, 'zen')}`] } })
  })

  afterAll(async () => {
    await composition.cleanup()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }, 60_000)

  it('makes a game from a template, changes its level in the editor, and plays it', async () => {
    expect(await call('unreal_project', { name: 'Walker', template: 'third_person', project: 'walker' })).toContain(`Its game opens ${LEVEL}.`)

    // The editor's own tools place a shape in the level, whose actor then lies in a file of its own.
    expect(await call('unreal_tools', { search: 'add actor to scene from asset', limit: 3 })).toContain('EditorToolset.LevelToolset.AddToSceneFromAsset')
    const edited = await call('unreal_edit', {
      calls: [
        { tool: 'LevelToolset.LoadLevel', args: { levelPath: LEVEL } },
        { tool: 'LevelToolset.AddToSceneFromAsset', args: { assetPath: '/Engine/BasicShapes/Cone', name: 'Signpost', xform: { translation: { x: 600, y: 0, z: 200 } } } },
      ],
    })
    expect(edited).not.toContain('failed')
    expect(edited).toContain('/Game/__ExternalActors__/ThirdPerson/Lvl_ThirdPerson/')
    // A script in the editor sees the same level and what the tools changed in it.
    expect(await call('unreal_python', {
      code: 'actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors()\n[a.get_actor_label() for a in actors if a.get_actor_label() == "Signpost"]',
    })).toContain('["Signpost"]')

    // The game has the shape that the editor saved, and takes the keys of a player.
    const played = await callTool(composition, 'unreal_play', {
      steps: [
        { label: 'shape', python: '[a.static_mesh_component.static_mesh.get_name() for a in unreal.GameplayStatics.get_all_actors_of_class(world, unreal.StaticMeshActor) if a.static_mesh_component.static_mesh].count("Cone")' },
        { label: 'before', python: PLAYER, shot: true },
        { label: 'walk', events: [{ key: 'W', hold: 0.5 }], wait: 0.8, shot: true },
        { label: 'after', python: PLAYER },
        { label: 'gamepad', events: [{ stick: 'left_y', value: 1 }, { wait: 0.5 }, { stick: 'left_y', value: 0 }], wait: 0.8 },
        { label: 'let go', python: PLAYER, wait: 0.5 },
        { label: 'at rest', python: PLAYER },
        { label: 'console', console: 'r.ScreenPercentage' },
      ],
    })
    expect(played.isError, text(played)).not.toBe(true)
    const values = [...text(played).matchAll(/^ {3}value (.+)$/gmu)].map(match => JSON.parse(match[1] as string) as number | number[])
    const [cones, ...places] = values
    expect(cones).toBe(1)
    const [before, after, letGo, atRest] = places as [number[], number[], number[], number[]]
    const distance = (from: number[], to: number[]): number => Math.hypot(to[0]! - from[0]!, to[1]! - from[1]!)
    expect(distance(before, after)).toBeGreaterThan(50)
    expect(distance(after, letGo)).toBeGreaterThan(50)
    expect(distance(letGo, atRest)).toBeLessThan(1)
    expect(text(played)).toContain('r.ScreenPercentage')
    expect(text(played)).toContain('No new errors or warnings.')

    // Both shots are tiles of one picture, which shows more than one color.
    expect(await showsSomething(composition.images.at(-1)!.data)).toBe(true)

    expect(await call('unreal_stop', { editor: true })).toBe('Stopped the game and the editor.')
  })

  it('compiles a C++ game, streams it, reports errors in its code, and packages it', async () => {
    await call('unreal_project', { name: 'Coded', template: 'third_person', project: 'coded', cpp: true })
    const file = join(composition.work, 'coded/Source/Coded/CodedCharacter.cpp')
    const code = await readFile(file, 'utf8') + ANSWER
    await writeFile(file, code)
    const { ctx, agent } = composition
    // Without the layer that a Mac's app shows, a window gets encoded frames, as every window on Windows does.
    expect(await call('unreal_run', { project: 'coded', args: ['-WasdNoLayer'] })).toContain('Coded runs in Unreal Engine 5.9')
    expect(await call('unreal_play', { project: 'coded', steps: [{ label: 'answer', console: 'coded.Answer' }] })).toContain('"42"')
    const frames: { readonly width: number; readonly height: number; readonly image: Uint8Array }[] = []
    const leave = ctx.godot.session(agent).run!.subscribeFrames({ frame: (frame) => { frames.push(frame) }, end: () => {} })
    await until(() => frames.length >= 30, 30_000)
    leave()
    expect(frames.at(-1)).toMatchObject({ width: 1280, height: 720 })
    expect(await showsSomething(frames.at(-1)!.image)).toBe(true)

    // The code is compiled while its editor runs, which ends first, since Windows locks the libraries of a running program.
    expect(await call('unreal_python', { project: 'coded', code: '1 + 1' })).toContain('Value: 2')
    await writeFile(file, `${code}\nint32 Broken = "text";\n`)
    const failed = await callTool(composition, 'unreal_run', { project: 'coded' })
    expect(failed.isError).toBe(true)
    expect(text(failed)).toMatch(/CodedCharacter\.cpp.*error/u)
    await writeFile(file, code)

    const packaged = /^Packaged the game: (.+)$/u.exec(await call('unreal_package', { project: 'coded', configuration: 'development' }))?.[1] ?? ''
    expect(basename(packaged)).toBe(process.platform === 'win32' ? 'Coded.exe' : 'Coded.app')
    const folder = process.platform === 'win32' ? dirname(packaged) : packaged
    const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).map(({ name }) => name)
    expect(files.some(name => name.endsWith('.pak') || name.endsWith('.ucas'))).toBe(true)
    // The game holds nothing of WASD Engine.
    expect(files.filter(name => /wasd/iu.test(name))).toEqual([])
  }, 2 * START_MS)
})
