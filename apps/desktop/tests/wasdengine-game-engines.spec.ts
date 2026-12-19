/** The Desktop app ships no part of a game engine: packaging leaves their folders out and stops at one that is there. */
import type { WriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { finished } from 'node:stream/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assertNoGameEngine, assertNoGameEngineInApp, gameEngineFolder } from '../scripts/wasdengine-game-engines.ts'

const builderRequire = createRequire(createRequire(import.meta.url).resolve('app-builder-lib/package.json'))
const { createPackageWithOptions } = builderRequire('@electron/asar') as {
  createPackageWithOptions: (source: string, destination: string, options: { readonly unpackDir?: string }) => Promise<WriteStream>
}

const PACKAGES = 'node_modules/@deepseek-ai'
/** What the plugin packages ship beside an engine: scripts, an add-on archive, and the source of the Unreal Engine plugin. */
const SHIPPED = [
  `${PACKAGES}/dsh-godot/package.json`,
  `${PACKAGES}/dsh-godot/runtime/wasd_harness.gd`,
  `${PACKAGES}/dsh-godot/src/templates.ts`,
  `${PACKAGES}/dsh-game-addons/archives/pack.zip`,
  `${PACKAGES}/dsh-unreal/plugin/WASDEngine/WASDEngine.uplugin`,
  `${PACKAGES}/dsh-unreal/plugin/WASDEngine/Source/WASDEngine/Private/Module.cpp`,
]
const RUNNER = `${PACKAGES}/dsh-godot/libgodot/darwin-arm64/godot_runner`
const TEMPLATE = `${PACKAGES}/dsh-godot/templates/web.zip`
const COMPILED = `${PACKAGES}/dsh-unreal/plugin/WASDEngine/Binaries/Mac/UnrealEditor-WASDEngine.dylib`

let root: string

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'wasd-game-engines-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

/** Write files of these paths below the test's folder `name`, and return that folder. */
async function tree(name: string, paths: readonly string[]): Promise<string> {
  const folder = join(root, name)
  await mkdir(folder, { recursive: true })
  for (const path of paths) {
    await mkdir(join(folder, dirname(path)), { recursive: true })
    await writeFile(join(folder, path), path)
  }
  return folder
}

/** Write a packaged app whose `app.asar` holds these files of its `dsh` tree; those below `unpackDir` stay on disk. */
async function packagedApp(paths: readonly string[], unpackDir?: string): Promise<string> {
  const source = await tree('source', paths.map(path => `dsh/${path}`))
  const app = await tree('app', ['WASD Engine.app/Contents/Resources/icon.icns'])
  const archive = join(app, 'WASD Engine.app', 'Contents', 'Resources', 'app.asar')
  const stream = await createPackageWithOptions(source, archive, unpackDir === undefined ? {} : { unpackDir })
  if (!stream.closed) await finished(stream)
  return app
}

describe('the folder of a game engine', () => {
  it('is LibGodot or the Web export template of the Godot plugin, or WASD Engine\'s build of Unreal or what Unreal compiles beside its plugin', () => {
    expect(gameEngineFolder(RUNNER)).toBe(`${PACKAGES}/dsh-godot/libgodot`)
    expect(gameEngineFolder(TEMPLATE)).toBe(`${PACKAGES}/dsh-godot/templates`)
    expect(gameEngineFolder(COMPILED)).toBe(`${PACKAGES}/dsh-unreal/plugin/WASDEngine/Binaries`)
    expect(gameEngineFolder(`${PACKAGES}/dsh-unreal/plugin/Intermediate/Build/Unity.cpp`)).toBe(`${PACKAGES}/dsh-unreal/plugin/Intermediate`)
    expect(gameEngineFolder(`${PACKAGES}/dsh-unreal/runtime/darwin-arm64/5.9.0-wasd.1/runtime.json`)).toBe(`${PACKAGES}/dsh-unreal/runtime`)
    expect(gameEngineFolder(`${PACKAGES}/dsh-unreal/src/runtime.ts`)).toBeUndefined()
  })

  it('is found from the folder itself, in a path relative to node_modules, in a nested package, and with Windows separators', () => {
    expect(gameEngineFolder('@deepseek-ai/dsh-godot/libgodot')).toBe('@deepseek-ai/dsh-godot/libgodot')
    expect(gameEngineFolder(`node_modules/.pnpm/one/${RUNNER}`)).toBe(`node_modules/.pnpm/one/${PACKAGES}/dsh-godot/libgodot`)
    expect(gameEngineFolder(`resources\\app.asar.unpacked\\dsh\\${TEMPLATE.replaceAll('/', '\\')}`))
      .toBe(`resources/app.asar.unpacked/dsh/${PACKAGES}/dsh-godot/templates`)
  })

  it.each(['', PACKAGES, ...SHIPPED, `${PACKAGES}/dsh-blender/runtime/templates/startup.blend`, `${PACKAGES}/dsh-godot/runtime/templates/x.gd`])(
    'is not %j', (path) => { expect(gameEngineFolder(path)).toBeUndefined() })
})

describe('a prepared dsh tree', () => {
  it('passes with what the plugin packages ship', async () => {
    await expect(assertNoGameEngine(await tree('dsh', SHIPPED))).resolves.toBeUndefined()
  })

  it('stops packaging when it holds a game engine, and names each folder once', async () => {
    const dsh = await tree('dsh', [...SHIPPED, RUNNER, `${dirname(RUNNER)}/runtime.json`, TEMPLATE, COMPILED])
    const message = await assertNoGameEngine(dsh).then(() => '', (reason: unknown) => String(reason))
    expect(message).toContain(`desktop runtime: the app ships no part of a game engine, but ${dsh} holds `)
    for (const folder of ['dsh-godot/libgodot', 'dsh-godot/templates', 'dsh-unreal/plugin/WASDEngine/Binaries']) {
      expect(message.split(`${PACKAGES}/${folder}`), folder).toHaveLength(2)
    }
  })

  it('stops packaging at an engine folder without files', async () => {
    const dsh = await tree('dsh', SHIPPED)
    await mkdir(join(dsh, dirname(TEMPLATE)))
    await expect(assertNoGameEngine(dsh)).rejects.toThrow(`${PACKAGES}/dsh-godot/templates.`)
  })
})

describe('a packaged app', () => {
  const ARCHIVE = 'WASD Engine.app/Contents/Resources/app.asar'

  it('passes with what the plugin packages ship, inside app.asar and beside it', async () => {
    await expect(assertNoGameEngineInApp(await packagedApp(SHIPPED, `**/${PACKAGES}/dsh-unreal/plugin`))).resolves.toBeUndefined()
  })

  it('is refused for an engine that is packed inside app.asar', async () => {
    await expect(assertNoGameEngineInApp(await packagedApp([...SHIPPED, TEMPLATE])))
      .rejects.toThrow(`holds ${ARCHIVE}/dsh/${PACKAGES}/dsh-godot/templates. `)
  })

  it('is refused for an engine that is unpacked beside app.asar', async () => {
    await expect(assertNoGameEngineInApp(await packagedApp([...SHIPPED, RUNNER], `**/${PACKAGES}/dsh-godot/libgodot`)))
      .rejects.toThrow(`holds ${ARCHIVE}.unpacked/dsh/${PACKAGES}/dsh-godot/libgodot, `)
  })

  it('is refused when the folder holds no app to check', async () => {
    const empty = await tree('empty', [])
    await expect(assertNoGameEngineInApp(empty)).rejects.toThrow(`desktop runtime: ${empty} holds no packaged app: it has no app.asar`)
  })
})

describe('prepare-dsh', () => {
  it('stages no game engine, leaves the folders of one out of its copy, and checks the tree after its last staging step', async () => {
    const prepare = await readFile(new URL('../scripts/prepare-dsh.ts', import.meta.url), 'utf8')
    expect(prepare).not.toMatch(/libgodot|web-?template/iu)
    expect(prepare).toContain('&& gameEngineFolder(relative(modules, source)) === undefined,')
    const check = prepare.indexOf("'runtime:game-engines', () => assertNoGameEngine(DSH_OUTPUT_ROOT)")
    expect(check).toBeGreaterThan(prepare.lastIndexOf('() => stage'))
    expect(check).toBeLessThan(prepare.indexOf("'sign:dsh-native'"))
    expect(check).toBeLessThan(prepare.indexOf("'runtime:write-descriptor'"))
  })
})
