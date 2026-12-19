/** Exports write a temporary preset, restore the project's presets, and report the build or why there is none. */
import { readFileSync } from 'node:fs'
import { access, appendFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, parse } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  androidVersionCode, customBootSplash, customWindow, DESKTOP_EXPORT_PRESETS, desktopFileName, EXPORT_SPLASH_PATH, exportDesktop,
  exportMobile, exportWarnings, exportWeb, FEATURE_SCAN_BYTES, GodotExportError, LARGE_PACK_BYTES, MOBILE_EXPORT_PRESETS, opensFullScreen,
  packNotes, pendingExportRestores, replayExportRestore, textureImports, WASD_SPLASH_IMAGES, wasdSplash, WEB_EXPORT_PRESET,
  WEB_RENDERER_NOTE, WEB_SPLASH_FILE, webFeatureNotes, webNotes, withDesktopPreset, withExportFullScreen, withExportSplash,
  withMobilePreset, withoutPreset, withTextureImports, withWebPreset, MICROPHONE_USAGE, usesMicrophone, withServerPreset,
  DESKTOP_ONLY_FILTER, type WebExportOptions,
} from '../src/export.ts'
import { storedAppIdentifier, withAppIdentifier, type AppIdentifierPlatform } from '../src/identifiers.ts'
import { UNSET_TEAM_ID } from '../src/ios.ts'
import type { GodotDesktopPlatform } from '../src/types.ts'
import { WEB_CLIPBOARD_HEAD_INCLUDE } from '../src/web-clipboard.ts'
import { compose } from './composition.ts'
import {
  configureFake, fakeLog, scratch, subprocessFixture, until, writeProject, type FakeGodotConfig, type Scratch, type SubprocessFixture,
} from './helpers.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const signal = new AbortController().signal

const folders: Scratch[] = []
const hosts: SubprocessFixture[] = []
afterEach(async () => {
  await Promise.all(hosts.splice(0).map(host => host.ctx.fiber.dispose()))
  await Promise.all(folders.splice(0).map(folder => folder.cleanup()))
})

const BUILD = { 'index.html': '<html>', 'index.js': 'js', 'index.wasm': 'wasm', 'index.pck': 'pck', 'index.png': 'png' }
/** WASD Engine's boot splash images as the plugin ships them. */
const SPLASH = { dark: readFileSync(fileURLToPath(WASD_SPLASH_IMAGES.dark)), light: readFileSync(fileURLToPath(WASD_SPLASH_IMAGES.light)) }
/** The real path of {@link EXPORT_SPLASH_PATH} in a project. */
const splashFile = (project: string): string => join(project, '.godot', 'wasd_engine_splash.png')
const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false)
/** The line that makes exported builds, and only them, open full screen: Godot's `WINDOW_MODE_FULLSCREEN` for the `template` feature. */
const FULL_SCREEN = 'window/size/mode.template=3'
/** A stretch mode that scales the game to the window, so that a desktop build may open full screen. */
const STRETCH = 'window/stretch/mode="canvas_items"'

/** What the fake recorded as an export started: the preset, the presets and `project.godot` it saw, and the boot splash's size. */
type ExportEntry = {
  readonly preset: string
  readonly presets: string
  readonly project: string
  readonly splashBytes: number | null
}

/** Set lines of a project's `[application]` section, as a project's own settings. */
async function setApplication(project: string, lines: string): Promise<void> {
  const text = await readFile(join(project, 'project.godot'), 'utf8')
  await writeFile(join(project, 'project.godot'), text.replace('[application]\n', `[application]\n\n${lines}\n`))
}

async function prepare(config: FakeGodotConfig, before?: (project: string) => Promise<void>, overrides: Partial<WebExportOptions> = {}) {
  const dir = await scratch('export')
  folders.push(dir)
  const host = await subprocessFixture()
  hosts.push(host)
  const project = await writeProject(join(dir.root, 'game'), config)
  await before?.(project)
  const outputDir = join(project, '.wasdengine', 'web')
  const restoreDir = join(dir.root, 'data', 'export-restore')
  const exportBuild = (call: Partial<WebExportOptions> = {}) => exportWeb({
    subprocess: host.subprocess, runtime: { kind: 'libgodot', runner: dir.fakeGodot, library: dir.fakeLibrary }, projectDir: project, outputDir,
    template: '/templates/web "release".zip', hostPid: process.pid, timeoutMs: 5000, graceMs: 500, outputBytes: 64 * 1024, signal, restoreDir,
    ...overrides, ...call,
  })
  return { project, outputDir, restoreDir, run: exportBuild }
}

/**
 * Check `project.godot` as an export left it: the text before the export, keeping the identifier that the platform's
 * first export chose, the game's name and six random letters.
 * @returns that identifier.
 */
function keptIdentifier(after: string, before: string, platform: AppIdentifierPlatform): string {
  const identifier = storedAppIdentifier(after, platform)
  const name = platform === 'android' ? 'fake_game' : 'fake-game'
  expect(identifier).toMatch(new RegExp(`^com\\.wasdengine\\.game\\.${name}\\.[a-z]{6}$`, 'u'))
  expect(after).toBe(withAppIdentifier(before, platform, identifier as string))
  return identifier as string
}

describe('withWebPreset', () => {
  it('adds the preset after the project\'s own presets and quotes the template path', () => {
    const original = '[preset.0]\n\nname="Windows"\nplatform="Windows Desktop"\n\n[preset.0.options]\n\nbinary_format/embed_pck=false\n'
    const text = withWebPreset(original, 'C:\\templates\\web "a".zip')
    expect(text).toContain('[preset.0]\n\nname="Windows"')
    expect(text).toContain('[preset.0.options]\n\nbinary_format/embed_pck=false')
    expect(text).toContain(`[preset.1]\n\nname="${WEB_EXPORT_PRESET}"\nplatform="Web"`)
    expect(text).toContain('custom_template/release="C:\\\\templates\\\\web \\"a\\".zip"')
    expect(text).toContain('variant/thread_support=false')
    expect(text).toContain('variant/extensions_support=false')
  })

  it('replaces an earlier Web export preset and renumbers the presets without gaps', () => {
    const original = [
      '[preset.0]', '', `name="${WEB_EXPORT_PRESET}"`, '', '[preset.0.options]', '', 'custom_template/release="/old.zip"', '',
      '[preset.1]', '', 'name="Linux"', '', '[preset.1.options]', '', 'a=1', '',
    ].join('\r\n')
    const text = withWebPreset(original, '/new.zip')
    expect(text).not.toContain('/old.zip')
    expect(text).toContain('[preset.0]\n\nname="Linux"')
    expect(text).toContain('[preset.0.options]\n\na=1')
    expect(text).toContain(`[preset.1]\n\nname="${WEB_EXPORT_PRESET}"`)
    expect(text.match(/\[preset\.\d+\]/gu)).toEqual(['[preset.0]', '[preset.1]'])
  })

  it('writes the preset alone for a project without presets, with the clipboard script as the page head\'s one addition', () => {
    const text = withWebPreset(undefined, '/t.zip')
    expect(text).toMatch(/^\[preset\.0\]\n\nname="WASD Engine Web"/u)
    expect(text.split('\n').filter(line => line.startsWith('html/head_include='))).toEqual([
      `html/head_include="${WEB_CLIPBOARD_HEAD_INCLUDE}"`,
    ])
  })
})

describe('customBootSplash', () => {
  it('finds a boot splash image path in the application section, feature overrides included', () => {
    expect(customBootSplash('[application]\n\nconfig/name="x"\nboot_splash/image="res://splash.png"\n')).toBe(true)
    expect(customBootSplash('[application]\r\nboot_splash/image.web="uid://b4k2"\r\n')).toBe(true)
  })

  it('ignores an empty path, other sections, and other splash settings', () => {
    expect(customBootSplash('[application]\nboot_splash/image=""\nboot_splash/bg_color=Color(0, 0, 0, 1)\n')).toBe(false)
    expect(customBootSplash('[display]\nboot_splash/image="res://splash.png"\n')).toBe(false)
    expect(customBootSplash('[application]\nconfig/name="x"\n')).toBe(false)
  })
})

describe('wasdSplash', () => {
  it('shows the light wordmark on Godot\'s default splash color and on other dark ones', () => {
    expect(wasdSplash('[application]\n\nconfig/name="x"\n')).toBe('dark')
    expect(wasdSplash('[application]\nboot_splash/bg_color=Color(0.2, 0.25, 0.3, 1)\n')).toBe('dark')
    expect(wasdSplash('[application]\nboot_splash/bg_color=Color(0, 0, 0, 1)\n')).toBe('dark')
    // Neither an unreadable color nor another section's setting replaces Godot's default.
    expect(wasdSplash('[application]\nboot_splash/bg_color=Color(a, b, c, 1)\n')).toBe('dark')
    expect(wasdSplash('[display]\nboot_splash/bg_color=Color(1, 1, 1, 1)\n')).toBe('dark')
  })

  it('shows the dark wordmark on a light splash color, overbright ones included', () => {
    expect(wasdSplash('[application]\r\nboot_splash/bg_color=Color(0.95, 0.93, 0.88, 1)\r\n')).toBe('light')
    expect(wasdSplash('[application]\nboot_splash/bg_color=Color(0.6, 0.6, 0.6, 1)\n')).toBe('light')
    expect(wasdSplash('[application]\nboot_splash/bg_color=Color(2, 3, 2.5, 1)\n')).toBe('light')
  })

  it('shows none for a project with a boot splash image of its own or with the image turned off', () => {
    expect(wasdSplash('[application]\nboot_splash/image="res://studio.png"\n')).toBeUndefined()
    expect(wasdSplash('[application]\nboot_splash/show_image=false\n')).toBeUndefined()
    expect(wasdSplash('[application]\nboot_splash/image=""\nboot_splash/show_image=true\n')).toBe('dark')
  })
})

describe('withExportSplash', () => {
  const project = 'config_version=5\n\n[application]\n\nconfig/name="x"\nboot_splash/image=""\n\n[rendering]\n\nrenderer/rendering_method="forward_plus"\n'

  it('names the export\'s image after the section\'s own lines, so Godot reads it last, and removes it again', () => {
    const named = withExportSplash(project, true)
    expect(named).toBe(project.replace('boot_splash/image=""\n', `boot_splash/image=""\nboot_splash/image="${EXPORT_SPLASH_PATH}"\n`))
    expect(withExportSplash(named, true)).toBe(named)
    expect(withExportSplash(named, false)).toBe(project)
    expect(withExportSplash(project, false)).toBe(project)
  })

  it('adds an application section to a project without one, keeping its line endings', () => {
    const text = withExportSplash('config_version=5\r\n\r\n[rendering]\r\n\r\nx=1\r\n', true)
    expect(text).toBe(`config_version=5\r\n\r\n[rendering]\r\n\r\nx=1\r\n\r\n[application]\r\n\r\nboot_splash/image="${EXPORT_SPLASH_PATH}"\r\n`)
    // The export's own image is no image of the project's: a line an interrupted export left still gets the splash.
    expect(customBootSplash(text)).toBe(false)
    expect(wasdSplash(text)).toBe('dark')
  })
})

describe('customWindow', () => {
  it('finds the window mode a project sets, feature overrides included, as Godot reads the setting\'s name', () => {
    expect(customWindow('[display]\n\nwindow/size/viewport_width=1280\nwindow/size/mode=2\n')).toBe(true)
    expect(customWindow('[display]\r\nwindow/size/mode.windows=0\r\n')).toBe(true)
    expect(customWindow('config_version=5\ndisplay/window/size/mode=0\n')).toBe(true)
    expect(customWindow('[display/window]\n"size/mode" = 4\n')).toBe(true)
  })

  it('finds a window that full screen would undo: borderless, transparent, or always on top', () => {
    expect(customWindow('[display]\nwindow/size/borderless=true\n')).toBe(true)
    expect(customWindow('[display]\nwindow/per_pixel_transparency/allowed=true\nwindow/size/transparent=true\n')).toBe(true)
    expect(customWindow('[display]\nwindow/size/always_on_top.macos = true\n')).toBe(true)
    expect(customWindow('[display]\nwindow/size/borderless=false\nwindow/size/transparent=false\nwindow/size/always_on_top=false\n')).toBe(false)
  })

  it('ignores the other window settings, other sections, and comments', () => {
    expect(customWindow('[display]\nwindow/size/viewport_width=1280\nwindow/stretch/mode="canvas_items"\nwindow/size/mode_x=1\nwindow/size/resizable=false\n')).toBe(false)
    expect(customWindow('[rendering]\nwindow/size/mode=3\nwindow/size/transparent=true\n')).toBe(false)
    expect(customWindow('[display]\n;window/size/mode=0\n')).toBe(false)
  })
})

describe('opensFullScreen', () => {
  it('opens full screen when the stretch mode scales the game to the window and the project does not describe its window', () => {
    expect(opensFullScreen(`[display]\n\n${STRETCH}\n`)).toBe(true)
    expect(opensFullScreen('[display]\n\nwindow/stretch/mode="viewport"\nwindow/stretch/aspect="expand"\n')).toBe(true)
    expect(opensFullScreen(`[display]\n\n${STRETCH}\nwindow/size/mode=0\n`)).toBe(false)
    expect(opensFullScreen(`[display]\n\n${STRETCH}\nwindow/size/borderless=true\n`)).toBe(false)
  })

  it('keeps the window of a project whose stretch mode is disabled, Godot\'s default', () => {
    expect(opensFullScreen('config_version=5\n\n[application]\n\nconfig/name="x"\n')).toBe(false)
    expect(opensFullScreen('[display]\n\nwindow/size/viewport_width=320\nwindow/stretch/mode="disabled"\n')).toBe(false)
    // The setting counts only in the display section, where Godot keeps it.
    expect(opensFullScreen(`[rendering]\n\n${STRETCH}\n`)).toBe(false)
  })
})

describe('withExportFullScreen', () => {
  const project = 'config_version=5\n\n[application]\n\nconfig/name="x"\n\n[display]\n\nwindow/size/viewport_width=1280\n\n[rendering]\n\nx=1\n'

  it('names full screen for exported builds after the display section\'s own lines, and removes it again', () => {
    const named = withExportFullScreen(project, true)
    expect(named).toBe(project.replace('viewport_width=1280\n', `viewport_width=1280\n${FULL_SCREEN}\n`))
    expect(customWindow(named)).toBe(true)
    expect(withExportFullScreen(named, true)).toBe(named)
    expect(withExportFullScreen(named, false)).toBe(project)
  })

  it('adds a display section to a project without one, keeping its line endings', () => {
    expect(withExportFullScreen('config_version=5\r\n\r\n[application]\r\n\r\nconfig/name="x"\r\n', true))
      .toBe(`config_version=5\r\n\r\n[application]\r\n\r\nconfig/name="x"\r\n\r\n[display]\r\n\r\n${FULL_SCREEN}\r\n`)
  })
})

describe('webNotes', () => {
  it('names the Compatibility renderer for every project that does not render with it', () => {
    expect(webNotes('[rendering]\nrenderer/rendering_method="forward_plus"\n')).toEqual([WEB_RENDERER_NOTE])
    expect(webNotes('[rendering]\nrenderer/rendering_method="mobile"\n')).toEqual([WEB_RENDERER_NOTE])
    // Without a rendering method, the project renders with Forward+, Godot 4's default.
    expect(webNotes('[application]\nconfig/name="x"\n')).toEqual([WEB_RENDERER_NOTE])
    expect(webNotes('[rendering]\nrenderer/rendering_method="gl_compatibility"\n')).toEqual([])
  })
})

/** The note on the RenderingDevice, naming files. */
function deviceNote(files: string): string {
  return `Web builds have no RenderingDevice, which these files use: ${files}. The Compatibility renderer that Web builds draw with has none, so compute shaders, RenderingDevice textures, and compositor effects do nothing or fail there unless the code takes a path without it. Give the Web build such a path, for example SoftBody3D sheets on Jolt for cloth, and look at it with godot_run with web set to true.`
}

/** The note on FogVolumes and volumetric fog, naming files. */
function fogNote(files: string): string {
  return `Web builds draw no FogVolume shaders, FogVolume nodes, or volumetric fog, which these files use: ${files}. The Environment's depth and height fog work there.`
}

/** The note on screen-space effects, subsurface scattering, and the normal-roughness texture, naming files. */
function screenNote(files: string): string {
  return `Web builds draw no screen-space reflections, SSIL, SDFGI, depth of field, or subsurface scattering, and a shader that reads the normal-roughness texture fails to compile there; these files use one of them: ${files}. There, ReflectionProbes and planar mirrors reflect, ambient light and baked textures stand in for bounced light, and a rim or wrapped-light term in the shader stands in for scattering.`
}

/** The note on Decal nodes and light projectors, naming files. */
function decalNote(files: string): string {
  return `Web builds draw no Decal nodes and no light projector textures, which these files use: ${files}. There, draw a mark as a flat mesh with a transparent material just above the surface, and a projected pattern as a transparent card or cone in the light's path.`
}

/** The note on particle trails and sub-emitters, naming files. */
function trailNote(files: string): string {
  return `Web builds draw no particle trails and run no particle sub-emitters, which these files turn on: ${files}. There, draw a trail as a ribbon mesh that follows the object, and start a second particle node from code where a sub-emitter would fire.`
}

describe('webFeatureNotes', () => {
  /** Write a project's files under a scratch folder. */
  const project = async (files: Readonly<Record<string, string>>): Promise<string> => {
    const dir = await scratch('web-features')
    folders.push(dir)
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(dir.root, name, '..'), { recursive: true })
      await writeFile(join(dir.root, name), text)
    }
    return dir.root
  }

  it('names the scripts, shaders, and scenes that use the RenderingDevice or volumetric fog', async () => {
    const root = await project({
      'project.godot': '[application]\nconfig/name="Pier"\n',
      'scripts/cloth.gd': 'extends MeshInstance3D\nvar rd := RenderingServer.create_local_rendering_device()\n',
      'scripts/player.gd': 'extends CharacterBody3D\n',
      'shaders/solver.glsl': '#[compute]\n#version 450\nvoid main() {}\n',
      'shaders/mist.gdshader': '// Mist that drifts over the pier.\nshader_type fog;\nvoid fog() {}\n',
      'shaders/water.gdshader': 'shader_type spatial;\n',
      'scenes/pier.tscn': '[gd_scene format=3]\n[ext_resource type="Texture2DRD" id="1"]\n[node name="Mist" type="FogVolume" parent="."]\n',
      'scenes/night.tres': '[gd_resource type="Environment" format=3]\n[resource]\nvolumetric_fog_enabled = true\n',
      // Godot's cache, hidden folders, and dependencies are not the project's own files.
      '.godot/shader_cache/fog.gdshader': 'shader_type fog;\n',
      'node_modules/lib/compute.gd': 'var rd: RenderingDevice\n',
      'textures/notes.txt': 'RenderingDevice',
    })
    expect(await webFeatureNotes(root, signal)).toEqual([
      deviceNote('scenes/pier.tscn, scripts/cloth.gd, shaders/solver.glsl'),
      fogNote('scenes/night.tres, scenes/pier.tscn, shaders/mist.gdshader'),
    ])
  })

  it('names the files that turn on screen-space effects, subsurface scattering, decals, light projectors, particle trails, or sub-emitters', async () => {
    const root = await project({
      'project.godot': '[application]\nconfig/name="Alley"\n',
      'scenes/alley.tscn': '[gd_scene format=3]\n[node name="Puddle" type="Decal" parent="."]\n[node name="Lamp" type="SpotLight3D" parent="."]\nlight_projector = ExtResource("2_cookie")\n',
      'scenes/night.tres': '[gd_resource type="Environment" format=3]\n[resource]\nssr_enabled = true\nssao_enabled = true\nglow_enabled = true\n',
      'scenes/lens.tres': '[gd_resource type="CameraAttributesPractical" format=3]\n[resource]\ndof_blur_far_enabled = true\n',
      'scenes/sparks.tscn': '[gd_scene format=3]\n[node name="Sparks" type="GPUParticles3D" parent="."]\ntrail_enabled = true\n',
      'scenes/fire.tscn': '[gd_scene format=3]\n[node name="Fire" type="GPUParticles3D" parent="."]\nsub_emitter = NodePath("../Smoke")\n',
      'materials/skin.tres': '[gd_resource type="StandardMaterial3D" format=3]\n[resource]\nsubsurf_scatter_enabled = true\n',
      'shaders/outline.gdshader': 'shader_type spatial;\nuniform sampler2D normals : hint_normal_roughness_texture;\n',
      'scripts/bullet_hole.gd': 'extends Node3D\nfunc mark() -> void:\n\tadd_child(Decal.new())\n',
      'scripts/burst.gd': 'extends GPUParticles3D\nfunc pop() -> void:\n\temit_particle(Transform3D(), Vector3.ZERO, Color.WHITE, Color.WHITE, 0)\n',
      // What draws on the Web names no file: SSAO, glow, a light without a projector, and a sub-emitter mode of none.
      'scenes/day.tres': '[gd_resource type="Environment" format=3]\n[resource]\nssao_enabled = true\nssr_enabled = false\n',
      'scenes/lamp.tscn': '[gd_scene format=3]\n[node name="Lamp" type="SpotLight3D" parent="."]\nlight_projector = null\n',
      'materials/smoke.tres': '[gd_resource type="ParticleProcessMaterial" format=3]\n[resource]\nsub_emitter_mode = 0\n',
      'scripts/decal_pool.gd': 'extends Node3D\n## Pools flat mark meshes, which stand in for Decal nodes.\nvar decals: Array[MeshInstance3D] = []\n',
    })
    expect(await webFeatureNotes(root, signal)).toEqual([
      screenNote('materials/skin.tres, scenes/lens.tres, scenes/night.tres, shaders/outline.gdshader'),
      decalNote('scenes/alley.tscn, scripts/bullet_hole.gd'),
      trailNote('scenes/fire.tscn, scenes/sparks.tscn, scripts/burst.gd'),
    ])
  })

  it('names nothing in a project that uses neither, and skips files over the size limit', async () => {
    const root = await project({
      'project.godot': '[application]\nconfig/name="Shrine"\n',
      'scripts/main.gd': 'extends Node3D\n',
      'scenes/big.tscn': `${'x'.repeat(FEATURE_SCAN_BYTES)}\n[node name="Mist" type="FogVolume" parent="."]\n`,
    })
    expect(await webFeatureNotes(root, signal)).toEqual([])
  })

  it('names five files and counts the rest', async () => {
    const files = Object.fromEntries(Array.from({ length: 7 }, (_, index) => [`scripts/solver_${String(index)}.gd`, 'var rd: RenderingDevice\n']))
    const root = await project(files)
    expect(await webFeatureNotes(root, signal)).toEqual([
      deviceNote('scripts/solver_0.gd, scripts/solver_1.gd, scripts/solver_2.gd, scripts/solver_3.gd, scripts/solver_4.gd, and 2 more'),
    ])
  })
})

describe('exportWarnings', () => {
  const notes = (count: number): string[] => Array.from({ length: count }, (_, index) => `note ${String(index)}`)
  const godot = (count: number): string[] => Array.from({ length: count }, (_, index) => `warning ${String(index)}`)

  it('lists the notes, then Godot\'s warnings, ten at most, and keeps Godot\'s warnings five places when the notes would fill them', () => {
    expect(exportWarnings([], [])).toEqual([])
    expect(exportWarnings(notes(3), godot(2))).toEqual([...notes(3), ...godot(2)])
    expect(exportWarnings(notes(8), godot(2))).toEqual([...notes(8), ...godot(2)])
    // Past ten, Godot's warnings keep five places, or as many as they fill, and the notes the rest.
    expect(exportWarnings(notes(8), godot(12))).toEqual([...notes(5), ...godot(5)])
    expect(exportWarnings(notes(8), godot(3))).toEqual([...notes(7), ...godot(3)])
    // Fewer notes leave Godot's warnings more places, and without Godot's warnings the notes take all ten.
    expect(exportWarnings(notes(2), godot(12))).toEqual([...notes(2), ...godot(8)])
    expect(exportWarnings([], godot(12))).toEqual(godot(10))
    expect(exportWarnings(notes(12), [])).toEqual(notes(10))
  })
})

describe('packNotes', () => {
  it('notes a pack larger than 100 MB', () => {
    expect(packNotes([{ path: 'index.pck', bytes: LARGE_PACK_BYTES }, { path: 'index.wasm', bytes: 1 }])).toEqual([])
    expect(packNotes([{ path: 'index.wasm', bytes: 2 * LARGE_PACK_BYTES }])).toEqual([])
    expect(packNotes([{ path: 'index.pck', bytes: 373 * 1024 * 1024 }])).toEqual([
      'The game\'s pack is 373 MB, and players download all of it before the game starts. Textures are most of most packs: lower the size limit of large ones (process/size_limit in their .import files), reuse textures, and keep sounds compressed.',
    ])
  })
})

posix('exportWeb', () => {
  it('refuses an output folder that holds the project, the home folder, a root, or a relative path, and empties nothing', async () => {
    const { project, run } = await prepare({ export: { files: BUILD } })
    for (const outputDir of [project, join(project, '..'), homedir(), parse(project).root, 'build/web']) {
      await expect(run({ outputDir })).rejects.toBeInstanceOf(GodotExportError)
    }
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('config/name="Fake game"')
    expect(await fakeLog(project)).toEqual([])
  })

  it('exports with the temporary preset, restores the project\'s presets, and lists the build', async () => {
    const original = '[preset.0]\n\nname="Windows"\nplatform="Windows Desktop"\n'
    const { project, outputDir, run } = await prepare({ export: { files: BUILD, stderr: 'WARNING: Screen-space AA is only available when using the Forward+ or Mobile renderer.\n' } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), original)
      await writeFile(join(dir, '.stale'), '')
    })
    const exported = await run()
    expect(exported.entry).toBe('index.html')
    expect(exported.outputDir).toBe(outputDir)
    expect(exported.files.map(file => file.path)).toEqual(['index.html', 'index.js', 'index.pck', 'index.png', 'index.wasm'])
    // The splash image Godot wrote became WASD Engine's.
    expect(exported.files.find(file => file.path === WEB_SPLASH_FILE)?.bytes).toBe(SPLASH.dark.length)
    expect(exported.totalBytes).toBe(Object.values(BUILD).join('').length - BUILD['index.png'].length + SPLASH.dark.length)
    // Files named after the build take the game's name, as its desktop builds do.
    expect(exported.fileName).toBe('Fake game')
    // The fixture project sets no rendering method, so it renders with Forward+ on desktop.
    expect(exported.warnings).toEqual([WEB_RENDERER_NOTE, 'Screen-space AA is only available when using the Forward+ or Mobile renderer.'])
    // A project file that uses the RenderingDevice gets its note after the renderer's.
    await mkdir(join(project, 'scripts'), { recursive: true })
    await writeFile(join(project, 'scripts', 'cloth.gd'), 'var rd := RenderingServer.get_rendering_device()\n')
    expect((await run()).warnings).toEqual([
      WEB_RENDERER_NOTE, deviceNote('scripts/cloth.gd'), 'Screen-space AA is only available when using the Forward+ or Mobile renderer.',
    ])
    expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe(original)
    const log = await fakeLog(project)
    const exportEntry = log.find(entry => entry.preset !== undefined) as { preset: string; presets: string }
    expect(exportEntry.preset).toBe(WEB_EXPORT_PRESET)
    expect(exportEntry.presets).toContain('name="Windows"')
    expect(exportEntry.presets).toContain('custom_template/release="/templates/web \\"release\\".zip"')
    const argv = (log[0] as { argv: string[] }).argv
    expect(argv.slice(0, 5)).toEqual(['--headless', '--path', project, '--export-release', WEB_EXPORT_PRESET])
    expect(argv[5]).toBe(join(outputDir, 'index.html'))
  })

  it('replaces Godot\'s splash image with WASD Engine\'s for the project\'s splash color unless the project names its own', async () => {
    const plain = await prepare({ export: { files: BUILD } })
    await plain.run()
    expect(await readFile(join(plain.outputDir, WEB_SPLASH_FILE))).toEqual(SPLASH.dark)
    const light = await prepare({ export: { files: BUILD } }, dir => setApplication(dir, 'boot_splash/bg_color=Color(0.95, 0.93, 0.88, 1)'))
    await light.run()
    expect(await readFile(join(light.outputDir, WEB_SPLASH_FILE))).toEqual(SPLASH.light)
    const branded = await prepare({ export: { files: BUILD } }, dir => setApplication(dir, 'boot_splash/image="res://studio.png"'))
    await branded.run()
    expect(await readFile(join(branded.outputDir, WEB_SPLASH_FILE), 'utf8')).toBe('png')
    const hidden = await prepare({ export: { files: BUILD } }, dir => setApplication(dir, 'boot_splash/show_image=false'))
    await hidden.run()
    expect(await readFile(join(hidden.outputDir, WEB_SPLASH_FILE), 'utf8')).toBe('png')
    // The page's head carries the clipboard script and nothing about the splash, and the export leaves the project's files alone.
    const presets = (await fakeLog(plain.project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(presets.presets).toContain(`html/head_include="${WEB_CLIPBOARD_HEAD_INCLUDE}"`)
    expect(presets.splashBytes).toBeNull()
    expect(await exists(splashFile(plain.project))).toBe(false)
  })

  it('writes no splash image when Godot wrote none', async () => {
    const { outputDir, run } = await prepare({ export: { files: { 'index.html': '<html>' } } })
    await expect(run()).rejects.toBeInstanceOf(GodotExportError)
    expect(await readdir(outputDir)).toEqual(['index.html'])
  })

  it('keeps Godot\'s export warnings five places when the notes would fill the list', async () => {
    const godot = Array.from({ length: 12 }, (_, index) => `Resource ${String(index)} uses a property that Godot 4.7 renamed.`)
    const { run } = await prepare({ export: { files: BUILD, stderr: godot.map(line => `WARNING: ${line}\n`).join('') } }, async (dir) => {
      await writeFile(join(dir, 'ship.blend'), 'blend')
      await mkdir(join(dir, 'scenes'), { recursive: true })
      await writeFile(join(dir, 'scenes', 'cloth.gd'), 'var rd: RenderingDevice\n')
      await writeFile(join(dir, 'scenes', 'mist.gdshader'), 'shader_type fog;\n')
      await writeFile(join(dir, 'scenes', 'night.tres'), '[resource]\nssr_enabled = true\n')
      await writeFile(join(dir, 'scenes', 'alley.tscn'), '[node name="Puddle" type="Decal" parent="."]\n')
      await writeFile(join(dir, 'scenes', 'sparks.tscn'), '[node name="Sparks" type="GPUParticles3D" parent="."]\ntrail_enabled = true\n')
    })
    // Seven notes: the Blender importer's, the renderer's, and five of what Web builds lack.
    const { warnings } = await run()
    expect(warnings).toHaveLength(10)
    expect(warnings[0]).toContain('because of res://ship.blend')
    expect(warnings.slice(1, 5)).toEqual([WEB_RENDERER_NOTE, deviceNote('scenes/cloth.gd'), fogNote('scenes/mist.gdshader'), screenNote('scenes/night.tres')])
    expect(warnings.slice(5)).toEqual(godot.slice(0, 5))
  })

  it('turns off the Blender importer of a project that holds a .blend file and says so first', async () => {
    const { project, run } = await prepare({ export: { files: BUILD } }, async (dir) => { await writeFile(join(dir, 'ship.blend'), 'blend') })
    const exported = await run()
    expect(exported.warnings[0]).toContain('because of res://ship.blend')
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toContain('import/blender/enabled=false')
  })

  it('removes the presets file it created and empties the output folder of an earlier build', async () => {
    const { project, outputDir, run } = await prepare({ export: { files: BUILD } })
    await run()
    await writeFile(join(outputDir, 'old.js'), 'stale')
    await run()
    expect(await readdir(outputDir)).not.toContain('old.js')
    await expect(readFile(join(project, 'export_presets.cfg'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('reports Godot\'s errors when the export writes no playable build', async () => {
    const { project, run } = await prepare({ export: { files: { 'index.html': '<html>' }, stderr: 'ERROR: Cannot export project with preset "WASD Engine Web": template missing.\n' } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), 'kept')
    })
    const failure = run()
    await expect(failure).rejects.toBeInstanceOf(GodotExportError)
    await expect(failure).rejects.toThrow(/without writing index\.js, index\.wasm, index\.pck[\s\S]*template missing/u)
    expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe('kept')
  })

  it('fails an export that Godot reports failed after it wrote the files, and removes them', async () => {
    const stderr = [
      'WARNING: Screen-space AA is only available when using the Forward+ or Mobile renderer.',
      '     at: add_message (editor/export/editor_export_platform.h:267)',
      'ERROR: Cannot save file "index.wasm".', '   at: export_project (platform/web/export/export_plugin.cpp:812)',
      `ERROR: Project export for preset "${WEB_EXPORT_PRESET}" failed.`, '   at: _fs_changed (editor/editor_node.cpp:1416)', '',
    ].join('\n')
    const { project, outputDir, run } = await prepare({ export: { files: BUILD, stderr } })
    await expect(run()).rejects.toThrow(new GodotExportError([
      'The Godot Web export failed, so the export removed the files Godot wrote.', 'Last output:',
      'WARNING: Screen-space AA is only available when using the Forward+ or Mobile renderer.', 'ERROR: Cannot save file "index.wasm".',
      `ERROR: Project export for preset "${WEB_EXPORT_PRESET}" failed.`,
    ].join('\n')))
    expect(await readdir(outputDir)).toEqual([])
    await expect(readFile(join(project, 'export_presets.cfg'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('stops an export that outlives its deadline and says where Godot stood and how long it printed nothing', async () => {
    const stdout = 'Godot Engine v4.7.2.stable.wasd.4 - https://godotengine.org\n'
      + '[   0% ] \u001b[90m\u001b[1mfirst_scan_filesystem\u001b[22m | Started Project initialization (5 steps)\u001b[39m\u001b[0m\n'
      + '[   0% ] \u001b[90m\u001b[1mfirst_scan_filesystem\u001b[22m | Scanning file structure...\u001b[39m\u001b[0m\n'
    const { run } = await prepare({ export: { files: {}, stdout, delayMs: 10_000 } }, undefined, { timeoutMs: 1500 })
    await expect(run()).rejects.toThrow(new RegExp(
      '^The Godot Web export did not finish within 1\\.5 s without writing index\\.html, index\\.js, index\\.wasm, index\\.pck\\. '
      + 'Godot\'s last progress line was "first_scan_filesystem \\| Scanning file structure\\.\\.\\.", and it printed nothing in its last [\\d.]+ s\\. '
      + 'The godot plugin\'s exportTimeoutMs setting sets the time limit\\.\\nLast output:\\n[\\s\\S]*Scanning file structure\\.\\.\\.$',
      'u',
    ))
  })

  it('fails an export that reached its deadline after Godot wrote every file, without replacing its splash image', async () => {
    const { outputDir, run } = await prepare({ export: { partialFiles: BUILD, delayMs: 10_000 } }, undefined, { timeoutMs: 1500 })
    await expect(run()).rejects.toThrow(/^The Godot Web export did not finish within 1\.5 s, so the files it wrote may be incomplete\. /u)
    expect(await readFile(join(outputDir, WEB_SPLASH_FILE), 'utf8')).toBe('png')
  })
})

describe('withoutPreset', () => {
  it('removes one preset by name and renumbers the rest, and leaves a text without it alone', () => {
    const text = withDesktopPreset(withWebPreset('[preset.0]\n\nname="Linux"\nplatform="Linux"\n', '/t.zip'), 'windows', '/w.exe', 'Game')
    const kept = withoutPreset(text, WEB_EXPORT_PRESET)
    expect(kept).toMatch(/^\[preset\.0\]\n\nname="Linux"[\s\S]*\[preset\.1\]\n\nname="WASD Engine Windows"/u)
    expect(kept).not.toContain(WEB_EXPORT_PRESET)
    expect(withoutPreset(kept, WEB_EXPORT_PRESET)).toBe(kept)
    expect(withoutPreset(withWebPreset(undefined, '/t.zip'), WEB_EXPORT_PRESET)).toBe('')
  })
})

describe('withDesktopPreset', () => {
  it('builds one self-contained 64-bit Windows executable from the template', () => {
    const text = withDesktopPreset('[preset.0]\n\nname="Web"\nplatform="Web"\n', 'windows', '/t/win "x".exe', 'Tiny Farm')
    expect(text).toContain('[preset.0]\n\nname="Web"')
    expect(text).toContain(`[preset.1]\n\nname="${DESKTOP_EXPORT_PRESETS.windows}"\nplatform="Windows Desktop"`)
    expect(text).toContain('custom_template/release="/t/win \\"x\\".exe"')
    expect(text).toContain('custom_template/debug="/t/win \\"x\\".exe"')
    expect(text).toContain('binary_format/embed_pck=true')
    expect(text).toContain('binary_format/architecture="x86_64"')
    expect(text).toContain('codesign/enable=false')
  })

  it('builds a universal Mac app signed ad hoc, with a bundle identifier from the game\'s name', () => {
    const text = withDesktopPreset(undefined, 'macos', '/t/macos.zip', 'Tiny Farm')
    expect(text).toMatch(/^\[preset\.0\]\n\nname="WASD Engine macOS"\nplatform="macOS"/u)
    expect(text).toContain('binary_format/architecture="universal"')
    expect(text).toContain('application/bundle_identifier="com.wasdengine.game.tiny-farm"')
    expect(text).toContain('codesign/codesign=1')
    expect(text).toContain('notarization/notarization=0')
    expect(text).not.toContain('microphone')
  })

  it('keeps the native extensions in desktop builds alone', () => {
    const exclude = `exclude_filter="${DESKTOP_ONLY_FILTER}"`
    expect(DESKTOP_ONLY_FILTER).toBe('addons/wasd_native/*')
    for (const platform of ['windows', 'macos'] as const) expect(withDesktopPreset(undefined, platform, '/t', 'Game')).toContain('exclude_filter=""')
    expect(withWebPreset(undefined, '/t.zip')).toContain(exclude)
    expect(withServerPreset(undefined, '/t.x86_64')).toContain(exclude)
    expect(withMobilePreset(undefined, '/t.apk', { platform: 'android', packageName: 'com.example.game', versionCode: 1 })).toContain(exclude)
  })

  it('names the microphone and its entitlement in a Mac app of a game that reads it, such as one with voice chat', () => {
    const mac = withDesktopPreset(undefined, 'macos', '/t/macos.zip', 'Tiny Farm', undefined, true)
    expect(mac).toContain(`privacy/microphone_usage_description="${MICROPHONE_USAGE}"`)
    expect(mac).toContain('codesign/entitlements/audio_input=true')
    // Windows asks the player itself and needs nothing in the build.
    expect(withDesktopPreset(undefined, 'windows', '/w.exe', 'Tiny Farm', undefined, true)).not.toContain('microphone')
    expect(usesMicrophone('[application]\n\nconfig/name="A"\n\n[audio]\n\ndriver/enable_input=true\n')).toBe(true)
    expect(usesMicrophone('[audio]\n\ndriver/enable_input=false\n')).toBe(false)
    // The same key in another section is not the setting.
    expect(usesMicrophone('[other]\n\ndriver/enable_input=true\n')).toBe(false)
    expect(usesMicrophone('[application]\n\nconfig/name="A"\n')).toBe(false)
  })

  it('replaces an earlier preset of its own name only', () => {
    const first = withDesktopPreset(undefined, 'windows', '/old.exe', 'A')
    const both = withDesktopPreset(first, 'macos', '/m.zip', 'A')
    const again = withDesktopPreset(both, 'windows', '/new.exe', 'A')
    expect(again).not.toContain('/old.exe')
    expect(again.match(/name="[^"]+"/gu)).toEqual([`name="${DESKTOP_EXPORT_PRESETS.macos}"`, `name="${DESKTOP_EXPORT_PRESETS.windows}"`])
  })
})

describe('desktopFileName', () => {
  it('names the build after the game without the characters file systems refuse', () => {
    expect(desktopFileName('Tiny Farm')).toBe('Tiny Farm')
    expect(desktopFileName('Who: Are/You? <3> "quoted" | a\\b')).toBe('Who Are You 3 quoted a b')
    expect(desktopFileName('..hidden')).toBe('hidden')
    expect(desktopFileName('  \u0007 ')).toBe('Game')
    expect(desktopFileName(undefined)).toBe('Game')
    expect(desktopFileName('游戏 '.repeat(40))).toHaveLength(64)
  })
})

describe('textureImports and withTextureImports', () => {
  const project = '[application]\n\nconfig/name="x"\n\n[rendering]\n\nrenderer/rendering_method="forward_plus"\ntextures/vram_compression/import_etc2_astc=false\n\n[physics]\n\ncommon/max_physics_steps_per_frame=8\n'

  it('reads the settings of the rendering section only', () => {
    expect(textureImports(project)).toEqual({ etc2_astc: 'false' })
    expect(textureImports('[display]\ntextures/vram_compression/import_s3tc_bptc=true\n')).toEqual({})
  })

  it('changes and adds settings inside the rendering section, and removes the ones set to undefined', () => {
    const on = withTextureImports(project, { s3tc_bptc: 'true', etc2_astc: 'true' })
    expect(textureImports(on)).toEqual({ s3tc_bptc: 'true', etc2_astc: 'true' })
    expect(on).toContain('textures/vram_compression/import_etc2_astc=true\ntextures/vram_compression/import_s3tc_bptc=true\n\n[physics]')
    expect(withTextureImports(on, { s3tc_bptc: undefined, etc2_astc: 'false' })).toBe(project)
  })

  it('adds a rendering section to a project without one, keeping its line endings', () => {
    const text = withTextureImports('[application]\r\n\r\nconfig/name="x"\r\n', { etc2_astc: 'true' })
    expect(text).toBe('[application]\r\n\r\nconfig/name="x"\r\n\r\n[rendering]\r\n\r\ntextures/vram_compression/import_etc2_astc=true\r\n')
    expect(withTextureImports(text, { etc2_astc: undefined })).toBe('[application]\r\n\r\nconfig/name="x"\r\n\r\n[rendering]\r\n\r\n')
  })
})

posix('exportDesktop', () => {
  /**
   * A project to export, with a stretch mode that scales the game to the window unless `scaled` is false, so that its
   * builds open full screen unless the project describes its window.
   */
  async function prepareDesktop(
    platform: GodotDesktopPlatform,
    config: FakeGodotConfig,
    before?: (project: string) => Promise<void>,
    options: { readonly scaled?: boolean; readonly timeoutMs?: number } = {},
  ) {
    const dir = await scratch('export-desktop')
    folders.push(dir)
    const host = await subprocessFixture()
    hosts.push(host)
    const project = await writeProject(join(dir.root, 'game'), config)
    if (options.scaled !== false) await appendFile(join(project, 'project.godot'), `\n[display]\n\n${STRETCH}\n`)
    await before?.(project)
    const outputDir = join(project, '.wasdengine', 'desktop', platform)
    const restoreDir = join(dir.root, 'data', 'export-restore')
    const run = () => exportDesktop({
      subprocess: host.subprocess, runtime: { kind: 'libgodot', runner: dir.fakeGodot, library: dir.fakeLibrary }, projectDir: project, outputDir,
      platform, template: `/templates/${platform}`, hostPid: process.pid, timeoutMs: options.timeoutMs ?? 5000, graceMs: 500, outputBytes: 64 * 1024, signal,
      restoreDir,
    })
    return { project, outputDir, restoreDir, run }
  }

  /**
   * Run an export, and keep the project's files, the boot splash image, and the restore record as they were while it
   * ran, as an app that quit then leaves them.
   */
  async function interrupt(
    project: string, restoreDir: string, run: () => Promise<unknown>,
  ): Promise<{ readonly presets: string; readonly project: string; readonly splash: Buffer | undefined }> {
    const exporting = run()
    let name: string
    let record: string
    let during: { readonly presets: string; readonly project: string; readonly splash: Buffer | undefined }
    try {
      // Godot starts once the export changed the project's files, and the record came before those changes.
      await until(async () => (await fakeLog(project).catch(() => [])).some(entry => entry.preset !== undefined))
      name = (await readdir(restoreDir)).filter(entry => entry.endsWith('.json'))[0] as string
      record = await readFile(join(restoreDir, name), 'utf8')
      during = {
        presets: await readFile(join(project, 'export_presets.cfg'), 'utf8'),
        project: await readFile(join(project, 'project.godot'), 'utf8'),
        splash: await readFile(splashFile(project)).catch(() => undefined),
      }
    } finally {
      await exporting
    }
    expect(await readdir(restoreDir)).toEqual([])
    expect(await exists(splashFile(project))).toBe(false)
    await writeFile(join(project, 'export_presets.cfg'), during.presets)
    await writeFile(join(project, 'project.godot'), during.project)
    if (during.splash !== undefined) await writeFile(splashFile(project), during.splash)
    await writeFile(join(restoreDir, name), record)
    return during
  }

  it('returns the files of an export that the app quit during from its restore record, which it then deletes', async () => {
    const original = '[preset.0]\n\nname="Linux"\nplatform="Linux"\n'
    const { project, restoreDir, run } = await prepareDesktop('macos', { export: { files: { 'Fake game.zip': 'zip' }, delayMs: 300 } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), original)
    })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    const during = await interrupt(project, restoreDir, run)
    expect(during.presets).toContain(DESKTOP_EXPORT_PRESETS.macos)
    expect(textureImports(during.project)).toEqual({ s3tc_bptc: 'true', etc2_astc: 'true' })
    expect(during.project).toContain(`boot_splash/image="${EXPORT_SPLASH_PATH}"`)
    expect(during.project).toContain(`[display]\n\n${STRETCH}\n${FULL_SCREEN}\n`)
    expect(during.splash).toEqual(SPLASH.dark)
    expect(await pendingExportRestores(restoreDir)).toEqual([project])
    expect(await replayExportRestore(restoreDir, project)).toBe(true)
    expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe(original)
    keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'macos')
    expect(await exists(splashFile(project))).toBe(false)
    expect(await readdir(restoreDir)).toEqual([])
    expect(await replayExportRestore(restoreDir, project)).toBe(false)
  })

  it('returns the files of an interrupted export when the plugin starts', async () => {
    const original = '[preset.0]\n\nname="Linux"\nplatform="Linux"\n'
    const { project, restoreDir, run } = await prepareDesktop('macos', { export: { files: { 'Fake game.zip': 'zip' }, delayMs: 300 } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), original)
    })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    await interrupt(project, restoreDir, run)
    const plugin = await compose({ config: { dataRoot: join(restoreDir, '..') } })
    try {
      await until(async () => (await readdir(restoreDir)).length === 0)
      expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe(original)
      keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'macos')
    } finally {
      await plugin.cleanup()
    }
  })

  it('keeps the changes made since the interrupted export, and the next export replays its record first', async () => {
    const { project, restoreDir, run } = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' }, delayMs: 300 } })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    const during = await interrupt(project, restoreDir, run)
    // The user added a preset and a setting after the app quit.
    const own = '[preset.1]\n\nname="Web"\nplatform="Web"'
    await writeFile(join(project, 'export_presets.cfg'), `${during.presets}\n${own}\n`)
    await writeFile(join(project, 'project.godot'), `${during.project}\n[display]\n\nwindow/size/viewport_width=640\n`)
    await configureFake(project, { export: { files: { 'Fake game.zip': 'zip' } } })
    await run()
    const exportEntry = (await fakeLog(project)).filter(entry => entry.preset !== undefined).at(-1) as { presets: string; project: string }
    // The second export saw the project as the user left it, without the first export's changes.
    expect(exportEntry.presets.match(/name="WASD Engine Windows"/gu)).toHaveLength(1)
    expect(exportEntry.presets).toContain('[preset.0]\n\nname="Web"')
    expect(exportEntry.project.match(/boot_splash\/image=/gu)).toHaveLength(1)
    expect(exportEntry.project).toContain(`window/size/viewport_width=640\n${FULL_SCREEN}\n`)
    expect(exportEntry.project.match(/window\/size\/mode/gu)).toHaveLength(1)
    expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe('[preset.0]\n\nname="Web"\nplatform="Web"\n')
    const after = await readFile(join(project, 'project.godot'), 'utf8')
    expect(after).toContain('window/size/viewport_width=640')
    expect(after).not.toContain(EXPORT_SPLASH_PATH)
    expect(after).not.toContain('window/size/mode')
    expect(textureImports(after)).toEqual(textureImports(settings))
    expect(await exists(splashFile(project))).toBe(false)
    expect(await readdir(restoreDir)).toEqual([])
  })

  it('exports a macOS ZIP named after the game with both texture formats imported, then restores the project', async () => {
    const original = '[preset.0]\n\nname="Linux"\nplatform="Linux"\n'
    const { project, outputDir, run } = await prepareDesktop('macos', { export: { files: { 'Fake game.zip': 'zip!' }, stderr: 'WARNING: Code signing: Using ad-hoc signature.\n' } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), original)
    })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    const exported = await run()
    expect(exported).toEqual({
      projectDir: project, platform: 'macos', outputDir, entry: 'Fake game.zip', bytes: 4, warnings: ['Code signing: Using ad-hoc signature.'],
    })
    const log = await fakeLog(project)
    const exportEntry = log.find(entry => entry.preset !== undefined) as ExportEntry
    expect(exportEntry.preset).toBe(DESKTOP_EXPORT_PRESETS.macos)
    expect(exportEntry.presets).toContain('name="Linux"')
    const identifier = keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'macos')
    expect(exportEntry.presets).toContain(`application/bundle_identifier="${identifier}"`)
    expect(textureImports(exportEntry.project)).toEqual({ s3tc_bptc: 'true', etc2_astc: 'true' })
    // Godot packed WASD Engine's boot splash, which the export then took out of the project again.
    expect(wasdSplash(settings)).toBe('dark')
    expect(exportEntry.project).toContain(`boot_splash/image="${EXPORT_SPLASH_PATH}"`)
    expect(exportEntry.splashBytes).toBe(SPLASH.dark.length)
    expect(await exists(splashFile(project))).toBe(false)
    // The build opens full screen: the project, which scales the game to the window and sets no window mode, named it for the export alone.
    expect(opensFullScreen(settings)).toBe(true)
    expect(exportEntry.project).toContain(`[display]\n\n${STRETCH}\n${FULL_SCREEN}\n`)
    const argv = (log[0] as { argv: string[] }).argv
    expect(argv.slice(0, 5)).toEqual(['--headless', '--path', project, '--export-release', DESKTOP_EXPORT_PRESETS.macos])
    expect(argv[5]).toBe(join(outputDir, 'Fake game.zip'))
    expect(await readFile(join(project, 'export_presets.cfg'), 'utf8')).toBe(original)
    keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'macos')
  })

  it('keeps a preset added to export_presets.cfg during the export and takes out only its own', async () => {
    const original = '[preset.0]\n\nname="Windows"\nplatform="Windows Desktop"\n'
    const added = '\n[preset.9]\n\nname="Mine"\nplatform="Linux"\n'
    const { project, run } = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' }, appendPresets: added } }, async (dir) => {
      await writeFile(join(dir, 'export_presets.cfg'), original)
    })
    await run()
    const after = await readFile(join(project, 'export_presets.cfg'), 'utf8')
    expect(after).toContain('name="Windows"')
    expect(after).toContain('name="Mine"')
    expect(after).not.toContain('WASD Engine')
  })

  it('keeps a change to project.godot made during the export and still restores the import settings', async () => {
    const { project, run } = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' }, appendProject: '\n[display]\n\nwindow/size/viewport_width=640\n' } }, async (dir) => {
      const text = await readFile(join(dir, 'project.godot'), 'utf8')
      await writeFile(join(dir, 'project.godot'), `${text}\n[rendering]\n\ntextures/vram_compression/import_s3tc_bptc=false\n`)
    })
    await run()
    const after = await readFile(join(project, 'project.godot'), 'utf8')
    expect(after).toContain('window/size/viewport_width=640')
    expect(after).not.toContain(EXPORT_SPLASH_PATH)
    expect(after).not.toContain('window/size/mode')
    expect(textureImports(after)).toEqual({ s3tc_bptc: 'false' })
    const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as { project: string }
    expect(textureImports(exportEntry.project)).toEqual({ s3tc_bptc: 'true' })
    expect(exportEntry.project).toContain(`boot_splash/image="${EXPORT_SPLASH_PATH}"`)
    expect(exportEntry.project).toContain(FULL_SCREEN)
  })

  it('keeps a window mode line of the project\'s own, the export\'s line included, also when project.godot changes during the export', async () => {
    const { project, run } = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' }, appendProject: '\n[display]\n\nwindow/size/viewport_width=640\n' } }, async (dir) => {
      const text = await readFile(join(dir, 'project.godot'), 'utf8')
      await writeFile(join(dir, 'project.godot'), `${text}\n[display]\n\n${FULL_SCREEN}\n`)
    })
    await run()
    const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(exportEntry.project.match(/window\/size\/mode/gu)).toHaveLength(1)
    const after = await readFile(join(project, 'project.godot'), 'utf8')
    expect(after).toContain(`[display]\n\n${FULL_SCREEN}\n`)
    expect(after).toContain('window/size/viewport_width=640')
    expect(after).not.toContain(EXPORT_SPLASH_PATH)
  })

  it('leaves project.godot untouched when it already imports what the platform needs and names its own boot splash and window mode', async () => {
    const { project, run } = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' } } }, async (dir) => {
      await setApplication(dir, 'boot_splash/image="res://studio.png"')
      const text = await readFile(join(dir, 'project.godot'), 'utf8')
      // A game that asks for a window keeps it.
      await writeFile(join(dir, 'project.godot'), `${text}\n[display]\n\nwindow/size/mode=0\n\n[rendering]\n\ntextures/vram_compression/import_s3tc_bptc=true\n`)
      await writeFile(join(dir, 'studio.png'), 'studio')
    })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    await run()
    expect(await readFile(join(project, 'project.godot'), 'utf8')).toBe(settings)
    const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(exportEntry.project).toBe(settings)
    expect(exportEntry.splashBytes).toBe('studio'.length)
  })

  it('names WASD Engine\'s boot splash for a light splash color and none for a project that turns the image off', async () => {
    const light = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' } } }, dir => setApplication(dir, 'boot_splash/bg_color=Color(1, 1, 1, 1)'))
    await light.run()
    const lightEntry = (await fakeLog(light.project)).find(entry => entry.preset !== undefined) as { splashBytes: number | null }
    expect(lightEntry.splashBytes).toBe(SPLASH.light.length)
    const hidden = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' } } }, dir => setApplication(dir, 'boot_splash/show_image=false'))
    await hidden.run()
    const hiddenEntry = (await fakeLog(hidden.project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(hiddenEntry.project).not.toContain('boot_splash/image')
    expect(hiddenEntry.splashBytes).toBeNull()
  })

  it('keeps the window of a project whose stretch mode is disabled, as Godot\'s default is, and leaves its project.godot as it was', async () => {
    const unset = await prepareDesktop('windows', { export: { files: { 'Fake game.zip': 'zip' } } }, undefined, { scaled: false })
    const disabled = await prepareDesktop('macos', { export: { files: { 'Fake game.zip': 'zip' } } }, async (dir) => {
      await appendFile(join(dir, 'project.godot'), '\n[display]\n\nwindow/size/viewport_width=320\nwindow/stretch/mode="disabled"\n')
    }, { scaled: false })
    for (const { project, run } of [unset, disabled]) {
      const settings = await readFile(join(project, 'project.godot'), 'utf8')
      await run()
      const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as ExportEntry
      expect(exportEntry.project).not.toContain('window/size/mode')
      expect(await readFile(join(project, 'project.godot'), 'utf8')).not.toContain('window/size/mode')
      expect(textureImports(await readFile(join(project, 'project.godot'), 'utf8'))).toEqual(textureImports(settings))
    }
  })

  it('fails an export that reached its deadline after Godot began writing the ZIP file', async () => {
    const stdout = '[  50% ] \u001b[90m\u001b[1mexport\u001b[22m | Storing File: res://main.tscn\u001b[39m\u001b[0m\n'
    const { outputDir, run } = await prepareDesktop('windows', { export: { partialFiles: { 'Fake game.zip': 'PK' }, stdout, delayMs: 10_000 } }, undefined, {
      timeoutMs: 1500,
    })
    const failure = run()
    await expect(failure).rejects.toBeInstanceOf(GodotExportError)
    await expect(failure).rejects.toThrow(new RegExp(
      '^The Godot Windows export did not finish within 1\\.5 s, so the files it wrote may be incomplete\\. '
      + 'Godot\'s last progress line was "export \\| Storing File: res://main\\.tscn", and it printed nothing in its last [\\d.]+ s\\. '
      + 'The godot plugin\'s exportTimeoutMs setting sets the time limit\\.\\n',
      'u',
    ))
    expect(await readdir(outputDir)).toEqual(['Fake game.zip'])
  })

  it('fails a macOS build that Godot could not sign, which no Apple silicon Mac runs, and removes it', async () => {
    const stderr = [
      'WARNING: Code Signing: Built-in CodeSign failed with error "Can\'t sign the executable.".',
      '     at: add_message (editor/export/editor_export_platform.h:267)',
      `WARNING: Project export for preset "${DESKTOP_EXPORT_PRESETS.macos}" completed with warnings.`,
      '     at: _fs_changed (editor/editor_node.cpp:1418)', '',
    ].join('\n')
    const { outputDir, run } = await prepareDesktop('macos', { export: { files: { 'Fake game.zip': 'zip!' }, stderr } })
    await expect(run()).rejects.toThrow(new GodotExportError([
      'The Godot macOS export could not sign the build, so the export removed the files Godot wrote.', 'Last output:',
      'WARNING: Code Signing: Built-in CodeSign failed with error "Can\'t sign the executable.".',
      `WARNING: Project export for preset "${DESKTOP_EXPORT_PRESETS.macos}" completed with warnings.`,
    ].join('\n')))
    expect(await readdir(outputDir)).toEqual([])
  })

  it('reports Godot\'s errors when the export writes no ZIP file, and empties the folder of an earlier build', async () => {
    const { outputDir, run } = await prepareDesktop('macos', { export: { files: {}, stderr: 'ERROR: Cannot export for universal or arm64 if ETC2 ASTC texture format is disabled.\n' } })
    await mkdir(outputDir, { recursive: true })
    await writeFile(join(outputDir, 'Old.zip'), 'old')
    const failure = run()
    await expect(failure).rejects.toBeInstanceOf(GodotExportError)
    await expect(failure).rejects.toThrow(/The Godot macOS export ended \(.*\) without writing Fake game\.zip\.[\s\S]*ETC2 ASTC/u)
    expect(await readdir(outputDir)).toEqual([])
  })
})

describe('withMobilePreset', () => {
  it('packs the Android template for 64-bit ARM without Gradle, signed, with the package, version code, and internet', () => {
    const text = withMobilePreset(undefined, '/templates/android "release".apk', { platform: 'android', packageName: 'com.wasdengine.game.tiny_farm', versionCode: 29_914_733 })
    expect(text).toContain(`name="${MOBILE_EXPORT_PRESETS.android}"\nplatform="Android"`)
    for (const line of [
      'custom_template/debug="/templates/android \\"release\\".apk"', 'custom_template/release="/templates/android \\"release\\".apk"',
      'gradle_build/use_gradle_build=false', 'architectures/arm64-v8a=true', 'architectures/armeabi-v7a=false', 'architectures/x86_64=false',
      'version/code=29914733', 'package/unique_name="com.wasdengine.game.tiny_farm"', 'package/signed=true', 'permissions/internet=true',
    ]) expect(text.split('\n')).toContain(line)
    // The key reaches Godot through the environment, never through the presets file.
    expect(text).not.toMatch(/keystore/u)
  })

  it('writes the iOS Xcode project only, with the team and the bundle identifier', () => {
    const text = withMobilePreset('[preset.0]\n\nname="Web"\nplatform="Web"\n', '/templates/ios.zip', { platform: 'ios', bundleIdentifier: 'com.wasdengine.game.tiny-farm', teamId: 'ABCDE12345' })
    expect(text).toContain(`[preset.1]\n\nname="${MOBILE_EXPORT_PRESETS.ios}"\nplatform="iOS"`)
    for (const line of [
      'custom_template/release="/templates/ios.zip"', 'architectures/arm64=true', 'application/app_store_team_id="ABCDE12345"',
      'application/bundle_identifier="com.wasdengine.game.tiny-farm"', 'application/export_project_only=true',
    ]) expect(text.split('\n')).toContain(line)
  })

  it('counts Android version codes in minutes, so each build is newer than the last', () => {
    expect(androidVersionCode(new Date('2026-11-16T00:00:00Z'))).toBe(29_913_120)
    expect(androidVersionCode(new Date('2026-11-16T00:01:00Z'))).toBe(29_913_121)
  })
})

posix('exportMobile', () => {
  const ANDROID_ENV = {
    JAVA_HOME: '/jdk', ANDROID_HOME: '/sdk', GODOT_ANDROID_KEYSTORE_RELEASE_PATH: '/keys/release.keystore',
    GODOT_ANDROID_KEYSTORE_RELEASE_USER: 'release', GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD: 'secret',
  }

  async function prepareMobile(config: FakeGodotConfig, name = 'Fake game') {
    const dir = await scratch('export-mobile')
    folders.push(dir)
    const host = await subprocessFixture()
    hosts.push(host)
    const project = await writeProject(join(dir.root, 'game'), config, { name })
    const common = {
      subprocess: host.subprocess, runtime: { kind: 'libgodot' as const, runner: dir.fakeGodot, library: dir.fakeLibrary }, projectDir: project,
      hostPid: process.pid, timeoutMs: 5000, graceMs: 500, outputBytes: 64 * 1024, signal, restoreDir: join(dir.root, 'data', 'export-restore'),
    }
    return { project, common }
  }

  it('exports a signed APK named after the game with the environment it is given, then restores the project', async () => {
    const { project, common } = await prepareMobile({ export: { files: { 'Fake game.apk': 'apk!' } } })
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    const outputDir = join(project, '.wasdengine', 'mobile', 'android')
    const exported = await exportMobile({
      ...common, outputDir, platform: 'android', template: '/templates/android.apk', env: ANDROID_ENV,
      keystore: '/keys/release.keystore', keystoreCreated: true, now: new Date('2026-11-16T00:00:00Z'),
    })
    const identifier = keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'android')
    expect(exported).toEqual({
      projectDir: project, platform: 'android', outputDir, entry: 'Fake game.apk', bytes: 4, identifier,
      signing: { keystore: '/keys/release.keystore', created: true }, warnings: [],
    })
    const log = await fakeLog(project)
    const exportEntry = log.find(entry => entry.preset !== undefined) as ExportEntry & { env: Record<string, string> }
    expect(exportEntry.preset).toBe(MOBILE_EXPORT_PRESETS.android)
    expect(exportEntry.env).toMatchObject(ANDROID_ENV)
    expect(exportEntry.presets).toContain(`package/unique_name="${identifier}"`)
    expect(exportEntry.presets).toContain('version/code=29913120')
    // Godot exports for Android only with ETC2/ASTC imported, and the build shows WASD Engine's boot splash. Its window
    // mode stays the project's: the preset makes the app immersive.
    expect(textureImports(exportEntry.project)).toEqual({ etc2_astc: 'true' })
    expect(exportEntry.splashBytes).toBe(SPLASH.dark.length)
    expect(exportEntry.project).not.toContain('window/size/mode')
    expect((log[0] as { argv: string[] }).argv.slice(3, 6)).toEqual(['--export-release', MOBILE_EXPORT_PRESETS.android, join(outputDir, 'Fake game.apk')])
    expect(await exists(join(project, 'export_presets.cfg'))).toBe(false)
  })

  it('keeps the identifier of a project\'s earlier builds, or the one its creator set, and refuses one Android rejects', async () => {
    const run = async (common: object, outputDir: string) => await exportMobile({
      ...common as Parameters<typeof exportMobile>[0], outputDir, platform: 'android', template: '/templates/android.apk', env: ANDROID_ENV,
      keystore: '/keys/release.keystore', keystoreCreated: false, now: new Date('2026-11-16T00:00:00Z'),
    })
    // A project whose output folder holds an APK of an earlier version keeps the name's identifier, which that APK has.
    const earlier = await prepareMobile({ export: { files: { 'Fake game.apk': 'apk!' } } })
    const earlierOutput = join(earlier.project, '.wasdengine', 'mobile', 'android')
    await mkdir(earlierOutput, { recursive: true })
    await writeFile(join(earlierOutput, 'Fake game.apk'), 'old apk')
    expect((await run(earlier.common, earlierOutput)).identifier).toBe('com.wasdengine.game.fake_game')
    expect(storedAppIdentifier(await readFile(join(earlier.project, 'project.godot'), 'utf8'), 'android')).toBe('com.wasdengine.game.fake_game')
    // An identifier the creator set wins.
    const custom = await prepareMobile({ export: { files: { 'Fake game.apk': 'apk!' } } })
    const projectFile = join(custom.project, 'project.godot')
    await writeFile(projectFile, withAppIdentifier(await readFile(projectFile, 'utf8'), 'android', 'com.studio.fake_game'))
    const output = join(custom.project, '.wasdengine', 'mobile', 'android')
    expect((await run(custom.common, output)).identifier).toBe('com.studio.fake_game')
    const entry = (await fakeLog(custom.project)).find(item => item.preset !== undefined) as ExportEntry
    expect(entry.presets).toContain('package/unique_name="com.studio.fake_game"')
    // A value Android rejects stops the export before Godot runs.
    await writeFile(projectFile, (await readFile(projectFile, 'utf8')).replace('com.studio.fake_game', 'com.studio.fake-game'))
    await expect(run(custom.common, output)).rejects.toThrow(
      /android_package_name to "com\.studio\.fake-game", which is not an Android package name\. Set it to one, or remove the line/u,
    )
  })

  it('exports an Xcode project that asks for the team when it has none', async () => {
    const pbxproj = ['\t\t\t\t\t\tDevelopmentTeam = WASDNOTEAM;', '\t\t\t\tDEVELOPMENT_TEAM = WASDNOTEAM;', '\t\t\t\tPRODUCT_NAME = Fakegame;', ''].join('\n')
    const plist = '<dict>\n    <key>method</key>\n    <string>app-store</string>\n\n    <key>teamID</key>\n    <string>WASDNOTEAM</string>\n</dict>\n'
    const { project, common } = await prepareMobile({
      export: {
        files: { 'Fakegame.xcodeproj/project.pbxproj': pbxproj, 'Fakegame/export_options.plist': plist, 'Fakegame.pck': 'pck' },
        stderr: 'WARNING: Icon is small.\n',
      },
    })
    const outputDir = join(project, '.wasdengine', 'mobile', 'ios')
    const settings = await readFile(join(project, 'project.godot'), 'utf8')
    const exported = await exportMobile({ ...common, outputDir, platform: 'ios', template: '/templates/ios.zip', appleTeamId: undefined })
    const identifier = keptIdentifier(await readFile(join(project, 'project.godot'), 'utf8'), settings, 'ios')
    const pbxprojAfter = '\t\t\t\tPRODUCT_NAME = Fakegame;\n'
    const options = '<dict>\n    <key>method</key>\n    <string>app-store</string>\n</dict>\n'
    expect(await readFile(join(outputDir, 'Fakegame.xcodeproj', 'project.pbxproj'), 'utf8')).toBe(pbxprojAfter)
    expect(await readFile(join(outputDir, 'Fakegame', 'export_options.plist'), 'utf8')).toBe(options)
    // The size counts every file of the project, as the team's removal left them.
    expect(exported).toEqual({
      projectDir: project, platform: 'ios', outputDir, entry: 'Fakegame.xcodeproj', bytes: pbxprojAfter.length + options.length + 'pck'.length,
      identifier, warnings: ['Icon is small.'],
    })
    const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(exportEntry.presets).toContain(`application/app_store_team_id="${UNSET_TEAM_ID}"`)
    expect(textureImports(exportEntry.project)).toEqual({ etc2_astc: 'true' })
  })

  it('signs the Xcode project for the team it is given', async () => {
    const pbxproj = '\t\t\t\tDEVELOPMENT_TEAM = ABCDE12345;\n'
    const { project, common } = await prepareMobile({ export: { files: { 'Fakegame.xcodeproj/project.pbxproj': pbxproj } } })
    const outputDir = join(project, '.wasdengine', 'mobile', 'ios')
    const exported = await exportMobile({ ...common, outputDir, platform: 'ios', template: '/templates/ios.zip', appleTeamId: 'ABCDE12345' })
    expect(exported.appleTeamId).toBe('ABCDE12345')
    const exportEntry = (await fakeLog(project)).find(entry => entry.preset !== undefined) as ExportEntry
    expect(exportEntry.presets).toContain('application/app_store_team_id="ABCDE12345"')
    expect(await readFile(join(outputDir, 'Fakegame.xcodeproj', 'project.pbxproj'), 'utf8')).toBe(pbxproj)
  })

  it('fails an APK that Godot wrote but could not sign, and removes it', async () => {
    const exportApk = async (stderr: string) => {
      const { project, common } = await prepareMobile({ export: { files: { 'Fake game.apk': 'apk!' }, stderr } })
      const outputDir = join(project, '.wasdengine', 'mobile', 'android')
      const failure = await exportMobile({
        ...common, outputDir, platform: 'android', template: '/templates/android.apk', env: ANDROID_ENV,
        keystore: '/keys/release.keystore', keystoreCreated: false, now: new Date(),
      }).then(() => undefined, (error: unknown) => error)
      expect(failure).toBeInstanceOf(GodotExportError)
      return { message: (failure as Error).message, files: await readdir(outputDir) }
    }
    // The signing tool refused the key: Godot reports the export failed, and the APK it wrote stays unsigned.
    const refused = await exportApk([
      'WARNING: Code Signing: \'apksigner\' returned with error #1', '     at: add_message (editor/export/editor_export_platform.h:267)',
      'WARNING: Code Signing: output: ', 'Failed to load signer "signer #1"', '     at: add_message (editor/export/editor_export_platform.h:267)',
      `ERROR: Project export for preset "${MOBILE_EXPORT_PRESETS.android}" failed.`, '   at: _fs_changed (editor/editor_node.cpp:1416)', '',
    ].join('\n'))
    expect(refused).toEqual({
      message: [
        'The Godot Android export failed, so the export removed the files Godot wrote.', 'Last output:',
        'WARNING: Code Signing: \'apksigner\' returned with error #1', 'WARNING: Code Signing: output: ', 'Failed to load signer "signer #1"',
        `ERROR: Project export for preset "${MOBILE_EXPORT_PRESETS.android}" failed.`,
      ].join('\n'),
      files: [],
    })
    // No signing tool runs: Godot writes the APK unsigned and reports the export complete.
    const notice = 'WARNING: Code Signing: \'apksigner\' could not be found. Please check that the command is available in the Android SDK '
      + 'build-tools directory. The resulting APK is unsigned.'
    const unsigned = await exportApk([
      notice, '     at: add_message (editor/export/editor_export_platform.h:267)',
      `WARNING: Project export for preset "${MOBILE_EXPORT_PRESETS.android}" completed with warnings.`, '',
    ].join('\n'))
    expect(unsigned).toEqual({
      message: [
        'The Godot Android export could not sign the build, so the export removed the files Godot wrote.', 'Last output:', notice,
        `WARNING: Project export for preset "${MOBILE_EXPORT_PRESETS.android}" completed with warnings.`,
      ].join('\n'),
      files: [],
    })
  })

  it('reports Godot\'s errors when the export writes no APK file', async () => {
    const stderr = [
      'ERROR: Cannot export project with preset "WASD Engine Android" due to configuration errors:',
      'A valid Java SDK path is required in Editor Settings.', '', '   at: _fs_changed (editor/editor_node.cpp:1234)', 'WARNING: Unrelated.', '',
    ].join('\n')
    const { project, common } = await prepareMobile({ export: { files: {}, stderr } })
    const failure = exportMobile({
      ...common, outputDir: join(project, '.wasdengine', 'mobile', 'android'), platform: 'android', template: '/templates/android.apk', env: ANDROID_ENV,
      keystore: '/keys/release.keystore', keystoreCreated: false, now: new Date(),
    })
    await expect(failure).rejects.toBeInstanceOf(GodotExportError)
    const message = (await failure.catch((error: unknown) => error) as Error).message
    expect(message).toMatch(/^The Godot Android export ended \(.*\) without writing Fake game\.apk\.\nLast output:\n/u)
    // Godot's reasons follow its error line, which the message keeps with them, and nothing after the message's end.
    expect(message.split('\nLast output:\n')[1]).toBe(stderr.split('\n').slice(0, 2).join('\n'))
  })
})
