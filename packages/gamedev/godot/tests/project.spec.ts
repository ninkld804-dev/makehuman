/** Project discovery finds the nearest project.godot, reads its settings, refuses C# projects, and maps res:// paths. */
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  GodotCSharpError, GodotProjectError, listProjectFiles, parseProjectSettings, projectDataDirectory, PROJECT_SEARCH_DEPTH, readGodotProject,
  refuseCSharp, resolveGodotProject, resolveProjectPath, resolveScene, toResPath,
} from '../src/project.ts'

let root: string
const signal = new AbortController().signal

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'dsh-godot-project-')) })
afterEach(async () => {
  await chmod(join(root, 'locked'), 0o755).catch(() => {})
  await rm(root, { recursive: true, force: true })
})

async function project(dir: string, text = 'config_version=5\n[application]\nconfig/name="Game"\n'): Promise<string> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'project.godot'), text)
  return dir
}

describe('parseProjectSettings', () => {
  it('reads the name and main scene of the application section', () => {
    const text = [
      '; Engine configuration file.', 'config_version=5', '', '[application]', '',
      'config/name="Say \\"hi\\"\\tnow\\nplease \\\\ok"', 'run/main_scene="uid://b12"', 'config/features=PackedStringArray("4.8")', '',
      '[input]', 'run/main_scene="res://elsewhere.tscn"', 'ui_left={', '"deadzone": 0.5', '}',
    ].join('\r\n')
    expect(parseProjectSettings(text)).toEqual({ name: 'Say "hi"\tnow\nplease \\ok', mainScene: 'uid://b12' })
  })

  it('ignores values that are not plain strings and reports absent settings as missing', () => {
    expect(parseProjectSettings('[application]\nconfig/name=StringName("x")\nrun/main_scene\n')).toEqual({})
    expect(parseProjectSettings('')).toEqual({})
  })
})

describe('projectDataDirectory', () => {
  it('names the hidden data folder unless the application section turns it off', () => {
    expect(projectDataDirectory('config_version=5\n[application]\nconfig/name="Game"\n')).toBe('.godot')
    expect(projectDataDirectory('[application]\nconfig/use_hidden_project_data_directory=false\n')).toBe('godot')
    expect(projectDataDirectory('[application]\nconfig/use_hidden_project_data_directory=true\n')).toBe('.godot')
    expect(projectDataDirectory('[rendering]\nconfig/use_hidden_project_data_directory=false\n')).toBe('.godot')
  })
})

describe('refuseCSharp', () => {
  const settings = (...lines: string[]) => ['config_version=5', '', '[application]', '', 'config/name="Game"', ...lines, ''].join('\r\n')

  /** A text scene whose root node takes `script` as its script, and that instances `instances`. */
  const scene = (script: string, ...instances: string[]) => [
    `[gd_scene load_steps=${String(instances.length + 2)} format=3 uid="uid://b1"]`, '',
    `[ext_resource type="Script" uid="uid://c1" path="${script}" id="1_s"]`,
    ...instances.map((path, index) => `[ext_resource type="PackedScene" path="${path}" id="${String(index + 2)}_p"]`), '',
    '[node name="Main" type="Node2D"]', 'script = ExtResource("1_s")', '',
  ].join('\n')

  it('refuses a project set up for C# whose scenes, resources, or settings use a C# script, naming the script and its user', async () => {
    const features = await project(join(root, 'features'), settings('config/features=PackedStringArray("4.8", "C#", "Forward Plus")'))
    await mkdir(join(features, 'scripts'))
    await writeFile(join(features, 'scripts', 'Player.cs'), 'public partial class Player : Node {}\n')
    await writeFile(join(features, 'main.tscn'), scene('res://scripts/Player.cs'))
    await expect(refuseCSharp(await readGodotProject(features), signal)).rejects.toThrow(new GodotCSharpError('res://scripts/Player.cs', 'res://main.tscn'))
    const dotnet = await project(join(root, 'dotnet'), `${settings()}\r\n[autoload]\r\n\r\nGame="*res://Main.CS"\r\n\r\n[dotnet]\r\n\r\nproject/assembly_name="Game"\r\n`)
    await writeFile(join(dotnet, 'Main.CS'), '')
    await expect(refuseCSharp(await readGodotProject(dotnet), signal)).rejects.toThrow(new GodotCSharpError('res://Main.CS', 'res://project.godot'))
    // A scene of the game that instances an add-on's scene, which instances another, uses the C# script of the other.
    const addon = await project(join(root, 'addon'), settings('config/features=PackedStringArray("4.8", "C#")'))
    await mkdir(join(addon, 'addons', 'widgets'), { recursive: true })
    await writeFile(join(addon, 'addons', 'widgets', 'Widget.cs'), '')
    await writeFile(join(addon, 'addons', 'widgets', 'widget.tscn'), scene('res://addons/widgets/Widget.cs'))
    await writeFile(join(addon, 'addons', 'widgets', 'panel.tscn'), scene('res://addons/widgets/panel.gd', 'res://addons/widgets/widget.tscn'))
    await writeFile(join(addon, 'main.tscn'), scene('res://main.gd', 'res://addons/widgets/panel.tscn'))
    await expect(refuseCSharp(await readGodotProject(addon), signal)).rejects.toThrow(
      new GodotCSharpError('res://addons/widgets/Widget.cs', 'res://addons/widgets/widget.tscn'))
    expect(new GodotCSharpError('res://Main.cs', 'res://main.tscn').message).toBe('This is a C# project: its project.godot sets it up for C#, and '
      + 'res://main.tscn uses the C# script res://Main.cs. WASD Engine runs Godot without .NET, so it runs GDScript but no C# script, and the game '
      + 'did not start. Rewrite the C# scripts in GDScript and attach the .gd scripts in their place, then remove "C#" from application/config/features, '
      + 'the [dotnet] section, and the .csproj and .sln files.')
  })

  it('runs a project whose C# files nothing uses, or that is not set up for C#, or whose users the scan does not reach', async () => {
    const editor = await project(join(root, 'editor'), settings('config/features=PackedStringArray("4.8", "C#")'))
    await writeFile(join(editor, 'player.gd'), 'extends Node\n')
    await writeFile(join(editor, 'Unused.cs'), '')
    await writeFile(join(editor, 'main.tscn'), scene('res://player.gd', 'res://missing.tscn'))
    await expect(refuseCSharp(await readGodotProject(editor), signal)).resolves.toBeUndefined()
    // An add-on that ships C# scripts and a scene that uses them, which the game does not use.
    const addon = await project(join(root, 'addon'), settings('config/features=PackedStringArray("4.8", "C#")'))
    await mkdir(join(addon, 'addons', 'csharp_tool'), { recursive: true })
    await writeFile(join(addon, 'addons', 'csharp_tool', 'Helper.cs'), '')
    await writeFile(join(addon, 'addons', 'csharp_tool', 'example.tscn'), scene('res://addons/csharp_tool/Helper.cs'))
    await writeFile(join(addon, 'main.tscn'), scene('res://main.gd'))
    await expect(refuseCSharp(await readGodotProject(addon), signal)).resolves.toBeUndefined()
    const stray = await project(join(root, 'stray'), settings('config/features=PackedStringArray("4.8")'))
    await writeFile(join(stray, 'Tool.cs'), '')
    await writeFile(join(stray, 'main.tscn'), scene('res://Tool.cs'))
    await expect(refuseCSharp(await readGodotProject(stray), signal)).resolves.toBeUndefined()
    const ignored = await project(join(root, 'ignored'), settings('config/features=PackedStringArray("4.8", "C#")'))
    await mkdir(join(ignored, 'tools'))
    await mkdir(join(ignored, '.hidden'))
    await writeFile(join(ignored, 'tools', '.gdignore'), '')
    await writeFile(join(ignored, 'tools', 'Build.cs'), '')
    await writeFile(join(ignored, 'tools', 'build.tscn'), scene('res://tools/Build.cs'))
    await writeFile(join(ignored, '.hidden', 'old.tres'), scene('res://tools/Build.cs'))
    await expect(refuseCSharp(await readGodotProject(ignored), signal)).resolves.toBeUndefined()
  })
})

describe('resolveGodotProject', () => {
  it('finds the shallowest project in name order and skips tool folders', async () => {
    await project(join(root, 'node_modules', 'pkg'))
    await project(join(root, '.godot', 'x'))
    await project(join(root, 'b', 'game'))
    await project(join(root, 'a', 'deeper', 'game'))
    await project(join(root, 'c', 'game'), '[application]\nrun/main_scene="res://main.tscn"\n')
    await writeFile(join(root, 'notes.txt'), '')
    expect(await resolveGodotProject(root, undefined, signal)).toEqual({ dir: join(root, 'b', 'game'), name: 'Game', window: { width: 1152, height: 648, stretch: 'disabled' } })
  })

  it('prefers the working directory itself and stops below the search depth', async () => {
    await project(root)
    expect((await resolveGodotProject(root, undefined, signal)).dir).toBe(root)
    const other = await mkdtemp(join(tmpdir(), 'dsh-godot-depth-'))
    try {
      const levels = Array.from({ length: PROJECT_SEARCH_DEPTH + 1 }, (_, index) => `l${index}`)
      await project(join(other, ...levels))
      await expect(resolveGodotProject(other, undefined, signal)).rejects.toThrow(GodotProjectError)
      await project(join(other, ...levels.slice(0, PROJECT_SEARCH_DEPTH)))
      expect((await resolveGodotProject(other, undefined, signal)).dir).toBe(join(other, ...levels.slice(0, PROJECT_SEARCH_DEPTH)))
    } finally {
      await rm(other, { recursive: true, force: true })
    }
  })

  it('reports where it searched when no project exists', async () => {
    await mkdir(join(root, 'empty'))
    const error = await resolveGodotProject(join(root, 'empty'), undefined, signal).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GodotProjectError)
    expect(error).toMatchObject({ directory: join(root, 'empty'), message: expect.stringContaining('No project.godot') as string })
    await expect(resolveGodotProject(join(root, 'missing'), undefined, signal)).rejects.toThrow(GodotProjectError)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('skips unreadable folders', async () => {
    await project(join(root, 'locked', 'game'))
    await chmod(join(root, 'locked'), 0)
    await expect(resolveGodotProject(root, undefined, signal)).rejects.toThrow(GodotProjectError)
  })

  it('resolves a requested folder or project.godot path relative to the working directory', async () => {
    await project(join(root, 'games', 'one'))
    expect((await resolveGodotProject(root, 'games/one', signal)).dir).toBe(join(root, 'games', 'one'))
    expect((await resolveGodotProject(root, 'games/one/project.godot', signal)).dir).toBe(join(root, 'games', 'one'))
    await expect(resolveGodotProject(root, 'games', signal)).rejects.toMatchObject({ directory: join(root, 'games') })
    await writeFile(join(root, 'file'), '')
    await expect(resolveGodotProject(root, 'file', signal)).rejects.toThrow(GodotProjectError)
  })

  it('words a missing project.godot for callers that name folders relative to the working directory or absolute', async () => {
    await mkdir(join(root, 'new-game'))
    const message = `No project.godot in ${join(root, 'new-game')}; pass the folder that holds project.godot, or create the Godot project there first.`
    await expect(resolveGodotProject(root, 'new-game', signal)).rejects.toThrow(new GodotProjectError(message, join(root, 'new-game')))
    // Agents connected through WASD Engine's MCP server name the folder by its absolute path.
    await expect(resolveGodotProject(join(root, 'new-game'), join(root, 'new-game'), signal)).rejects.toThrow(message)
  })

  it.skipIf(process.platform === 'win32')('reports file system failures other than absence', async () => {
    await symlink(join(root, 'loop-b'), join(root, 'loop-a'))
    await symlink(join(root, 'loop-a'), join(root, 'loop-b'))
    await expect(resolveGodotProject(root, 'loop-a', signal)).rejects.toMatchObject({ code: 'ELOOP' })
    await expect(resolveGodotProject(join(root, 'loop-a'), undefined, signal)).rejects.toMatchObject({ code: 'ELOOP' })
  })

  it('stops when cancelled', async () => {
    await project(join(root, 'game'))
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await expect(resolveGodotProject(root, undefined, controller.signal)).rejects.toThrow('stop')
    await expect(resolveGodotProject(root, 'game', controller.signal)).rejects.toThrow('stop')
  })
})

describe('project files', () => {
  it('lists scripts in path order up to a limit and counts all of them', async () => {
    await project(root)
    await mkdir(join(root, 'b'), { recursive: true })
    await mkdir(join(root, '.git'), { recursive: true })
    await writeFile(join(root, 'a.gd'), '')
    await writeFile(join(root, 'b', 'c.gd'), '')
    await writeFile(join(root, 'b', 'd.txt'), '')
    await writeFile(join(root, '.git', 'e.gd'), '')
    expect(await listProjectFiles(root, '.gd', 10, signal)).toEqual({ files: [join(root, 'a.gd'), join(root, 'b', 'c.gd')], total: 2 })
    expect(await listProjectFiles(root, '.gd', 1, signal)).toEqual({ files: [join(root, 'a.gd')], total: 2 })
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await expect(listProjectFiles(root, '.gd', 1, controller.signal)).rejects.toThrow('stop')
  })

  it('maps between file paths and res:// paths inside the project only', async () => {
    const dir = await project(join(root, 'game'))
    expect(toResPath(dir, join(dir, 'scenes', 'a.gd'))).toBe('res://scenes/a.gd')
    expect(resolveProjectPath(dir, root, 'res://scenes/a.gd')).toBe(join(dir, 'scenes', 'a.gd'))
    expect(resolveProjectPath(dir, root, 'game/b.gd')).toBe(join(dir, 'b.gd'))
    expect(resolveProjectPath(dir, root, join(dir, '..foo.gd'))).toBe(join(dir, '..foo.gd'))
    expect(resolveProjectPath(dir, root, 'other.gd')).toBeUndefined()
    expect(resolveProjectPath(dir, root, 'res://../x.gd')).toBeUndefined()
    expect(resolveProjectPath(dir, root, '.')).toBeUndefined()
    expect((await readGodotProject(dir)).name).toBe('Game')
  })

  it('accepts uid scenes and existing res:// scenes', async () => {
    const dir = await project(join(root, 'game'))
    await writeFile(join(dir, 'level.tscn'), '')
    const game = { dir }
    expect(await resolveScene(game, 'uid://abc')).toBe('uid://abc')
    expect(await resolveScene(game, 'res://level.tscn')).toBe('res://level.tscn')
    await expect(resolveScene(game, 'res://missing.tscn')).rejects.toThrow('does not exist')
    await expect(resolveScene(game, 'level.tscn')).rejects.toThrow('res:// or uid://')
  })
})
