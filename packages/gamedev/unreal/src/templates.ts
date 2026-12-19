/**
 * New Unreal projects from the templates in the user's Unreal Engine, as the editor's project browser makes them: the
 * template's files with the project's name in them, the content that templates share, and the settings of a new project.
 * @module @deepseek-ai/dsh-unreal/src/templates
 */
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import type { UnrealEngine } from './engine.ts'
import { argumentError, UNREAL_ERROR, UnrealError } from './errors.ts'
import { exists, listFolder } from './files.ts'
import { userInstalls } from './own-project.ts'
import { projectMaps } from './project.ts'

/** The templates that a new game starts from, by the name the tool takes, and Epic's name of each. */
export const TEMPLATES = {
  blank: 'TP_Blank',
  first_person: 'TP_FirstPerson',
  third_person: 'TP_ThirdPerson',
  top_down: 'TP_TopDown',
  vehicle: 'TP_VehicleAdv',
} as const

/** One of {@link TEMPLATES}. */
export type TemplateName = keyof typeof TEMPLATES

/** A project to create. */
export interface NewProject {
  /** The project's name. */
  readonly name: string
  /** The template it starts from. */
  readonly template: TemplateName
  /** The template's genre-specific addition, such as `Combat`; undefined takes none. */
  readonly variant: string | undefined
  /** Whether the project starts with C++ code instead of Blueprints alone. */
  readonly cpp: boolean
  /** The absolute folder that will hold the project file. */
  readonly folder: string
}

/** What a template's `TemplateDefs.ini` says about copying it. */
interface TemplateRules {
  /** Folders and files to leave out, relative to the template, in lower case. */
  readonly ignored: readonly string[]
  /** The shared content it needs. */
  readonly packs: readonly string[]
  /** The shared content of each variant, by its name. */
  readonly variants: ReadonlyMap<string, readonly string[]>
}

/** One line of a config file that a new project gets. */
interface Setting {
  readonly section: string
  readonly key: string
  readonly value: string
  /** `set` replaces the template's value, `default` keeps it, and `add` appends one more value to a list. */
  readonly mode: 'set' | 'default' | 'add'
}

/** Files whose name and text carry the template's name. */
const NAMED_FILES = new Set(['.cpp', '.h', '.ini', '.cs'])

/** What a new project adds to its folder; a folder that holds one of them holds a project already. */
const PROJECT_ENTRIES = ['Config', 'Content', 'Source'] as const

/** The folders that Unreal fills while it works; a version or backup of a project needs none of them. */
const GENERATED_FOLDERS = ['Binaries', 'DerivedDataCache', 'Intermediate', 'Saved'] as const

/** Longest project name that Unreal accepts. */
const NAME_CHARS = 20

/** Names that Unreal refuses because a platform has them. */
const PLATFORM_NAMES = new Set(['windows', 'mac', 'ios', 'tvos', 'visionos', 'android', 'linux', 'linuxarm64'])

const RENDERER = '/Script/Engine.RendererSettings'
const HARDWARE = '/Script/HardwareTargeting.HardwareTargetingSettings'
const WINDOWS = '/Script/WindowsTargetPlatform.WindowsTargetSettings'
const ENGINE = '/Script/Engine.Engine'
const INTERFACE = '/Script/Engine.UserInterfaceSettings'
const VARIABLES = 'ConsoleVariables'

/** The settings that Unreal gives every new project for a desktop computer at its highest quality. */
const NEW_PROJECT: readonly Setting[] = [
  { section: HARDWARE, key: 'TargetedHardwareClass', value: 'Desktop', mode: 'set' },
  { section: HARDWARE, key: 'DefaultGraphicsPerformance', value: 'Maximum', mode: 'set' },
  { section: RENDERER, key: 'r.GenerateMeshDistanceFields', value: 'True', mode: 'set' },
  { section: RENDERER, key: 'r.DynamicGlobalIlluminationMethod', value: '1', mode: 'set' },
  { section: RENDERER, key: 'r.ReflectionMethod', value: '1', mode: 'set' },
  { section: WINDOWS, key: 'DefaultGraphicsRHI', value: 'DefaultGraphicsRHI_DX12', mode: 'default' },
  { section: RENDERER, key: 'r.SkinCache.CompileShaders', value: 'True', mode: 'default' },
  { section: RENDERER, key: 'r.RayTracing', value: 'True', mode: 'default' },
  { section: RENDERER, key: 'r.RayTracing.RayTracingProxies.ProjectEnabled', value: 'True', mode: 'default' },
  { section: RENDERER, key: 'r.Substrate', value: 'True', mode: 'default' },
  { section: RENDERER, key: 'r.Substrate.ProjectGBufferFormat', value: '0', mode: 'default' },
  { section: RENDERER, key: 'r.Shadow.Virtual.Enable', value: '1', mode: 'set' },
  { section: RENDERER, key: 'r.DefaultFeature.AutoExposure.ExtendDefaultLuminanceRange', value: 'True', mode: 'default' },
  { section: RENDERER, key: 'r.DefaultFeature.LocalExposure.HighlightContrastScale', value: '0.8', mode: 'default' },
  { section: RENDERER, key: 'r.DefaultFeature.LocalExposure.ShadowContrastScale', value: '0.8', mode: 'default' },
]

/** The settings that a blank project gets besides. */
const BLANK_PROJECT: readonly Setting[] = [
  { section: '/Script/WorldPartitionEditor.WorldPartitionEditorSettings', key: 'CommandletClass', value: 'Class\'/Script/UnrealEd.WorldPartitionConvertCommandlet\'', mode: 'set' },
  { section: INTERFACE, key: 'bAuthorizeAutomaticWidgetVariableCreation', value: 'False', mode: 'set' },
  { section: INTERFACE, key: 'FontDPIPreset', value: 'Standard', mode: 'set' },
  { section: INTERFACE, key: 'FontDPI', value: '72', mode: 'set' },
]

/** Read a text file that Unreal's tools wrote, without its byte order mark. */
async function readText(path: string): Promise<string> {
  return (await readFile(path, 'utf8')).replace(/^﻿/u, '')
}

/** The names of the shared content in a `SharedContentPacks` value. */
function packNames(value: string): string[] {
  return [...value.matchAll(/MountName="([^"]+)"/gu)].map(match => match[1] as string)
}

async function readRules(folder: string, template: string): Promise<TemplateRules> {
  const ignored: string[] = []
  const packs: string[] = []
  const variants = new Map<string, readonly string[]>()
  for (const line of (await readText(join(folder, 'Config', 'TemplateDefs.ini'))).split(/\r?\n/u)) {
    const skip = /^(?:FoldersToIgnore|FilesToIgnore)="?([^"]+)"?$/u.exec(line.trim())?.[1]
    if (skip !== undefined) ignored.push(skip.replace('%TEMPLATENAME%', template).toLowerCase())
    if (line.startsWith('SharedContentPacks=')) packs.push(...packNames(line))
    const variant = /^Variants=\(Name="([^"]+)"/u.exec(line)?.[1]
    if (variant !== undefined) variants.set(variant, packNames(line))
  }
  return { ignored, packs, variants }
}

/** Every file below a folder, relative to it, with `/` separators. */
async function filesBelow(folder: string, inner = ''): Promise<string[]> {
  const files: string[] = []
  for (const entry of await listFolder(join(folder, inner))) {
    const path = inner === '' ? entry.name : `${inner}/${entry.name}`
    if (entry.isDirectory()) files.push(...await filesBelow(folder, path))
    else files.push(path)
  }
  return files
}

/** Copy a file and create its folder; the copy takes no space of its own on a volume that shares blocks. */
async function copy(from: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to, constants.COPYFILE_FICLONE)
}

/** Put the project's name in place of the template's, in the same case. */
function renamed(text: string, template: string, name: string): string {
  return text.replace(new RegExp(template, 'giu'), (found) => {
    if (found === template.toUpperCase()) return name.toUpperCase()
    return found === template.toLowerCase() ? name.toLowerCase() : name
  })
}

/**
 * Copy the template's own files under the project's name.
 * @returns the C++ classes that got a new name, each with its old one, which the template's assets still refer to.
 */
async function copyTemplate(
  from: string, template: string, name: string, to: string, ignored: readonly string[], signal: AbortSignal,
): Promise<ReadonlyMap<string, string>> {
  const classes = new Map<string, string>()
  for (const file of await filesBelow(from)) {
    signal.throwIfAborted()
    const lower = file.toLowerCase()
    if (ignored.some(skip => lower === skip || lower.startsWith(`${skip}/`))) continue
    if (!NAMED_FILES.has(extname(file))) {
      await copy(join(from, file), join(to, file))
      continue
    }
    const target = renamed(file, template, name)
    const text = await readText(join(from, file))
    await mkdir(dirname(join(to, target)), { recursive: true })
    await writeFile(join(to, target), renamed(text, template, name))
    // A header that Unreal's header tool reads declares a class with the file's name.
    const declares = file.endsWith('.h') && baseName(target) !== baseName(file) && text.toLowerCase().includes('.generated.h"')
    if (declares) classes.set(baseName(file), baseName(target))
  }
  return classes
}

function baseName(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1, file.lastIndexOf('.'))
}

/**
 * Copy content that Epic's templates share, such as the mannequin characters, to `Content/<pack>`; the actors and
 * objects that Unreal keeps in files of their own go below the folders it looks for them in.
 */
async function copyPack(engine: UnrealEngine, pack: string, to: string, signal: AbortSignal): Promise<void> {
  const resources = join(engine.root, 'Templates', 'TemplateResources')
  const high = join(resources, 'High', pack)
  const from = await exists(high, 'folder') ? high : join(resources, 'Standard', pack)
  for (const folder of ['Content', '__ExternalActors__', '__ExternalObjects__']) {
    const target = folder === 'Content' ? join('Content', pack) : join('Content', folder, pack)
    for (const file of await filesBelow(join(from, folder))) {
      signal.throwIfAborted()
      await copy(join(from, folder, file), join(to, target, file))
    }
  }
}

/**
 * Change a config file.
 * @param text - the file's text.
 * @param settings - the settings; one whose section is missing adds it at the end.
 * @returns the new text.
 */
function withSettings(text: string, settings: readonly Setting[]): string {
  const lines = text.split(/\r?\n/u)
  for (const { section, key, value, mode } of settings) {
    const line = `${key}=${value}`
    const start = lines.findIndex(candidate => candidate.trim() === `[${section}]`)
    if (start === -1) {
      lines.push(`[${section}]`, line, '')
      continue
    }
    const next = lines.findIndex((candidate, index) => index > start && candidate.trim().startsWith('['))
    const end = next === -1 ? lines.length : next
    const found = mode === 'add' ? -1 : lines.findIndex((candidate, index) => index > start && index < end && candidate.trim().startsWith(`${key}=`))
    if (found === -1) lines.splice(start + 1, 0, line)
    else if (mode === 'set') lines[found] = line
  }
  return lines.join('\n')
}

async function changeConfig(project: string, file: string, settings: readonly Setting[]): Promise<void> {
  const path = join(project, 'Config', file)
  await writeFile(path, withSettings(await readText(path), settings))
}

/** The identity that Unreal gives each project, in the form its settings hold it. */
function projectId(): string {
  return randomBytes(16).toString('hex').toUpperCase()
}

/** Check a new project's name, which also names its C++ code. */
function checkName(name: string): void {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/u.test(name) || name.length > NAME_CHARS || PLATFORM_NAMES.has(name.toLowerCase())) {
    throw argumentError(`name must start with a letter, hold letters, digits, and _ alone, be at most ${NAME_CHARS} characters long, and name no platform, unlike ${JSON.stringify(name)}.`)
  }
}

/** Refuse a folder in which a new project would overwrite something or lie inside another project. */
async function checkFolder(folder: string): Promise<void> {
  const taken = (await listFolder(folder)).find(({ name }) => name.endsWith('.uproject') || PROJECT_ENTRIES.some(entry => entry === name))
  if (taken !== undefined) {
    throw new UnrealError(`${folder} already holds ${taken.name}, so no new project can go there. Pass another folder.`, UNREAL_ERROR.project)
  }
}

/** The shared content of the project's variant, and refuse a variant that its template lacks. */
function variantPacks(rules: TemplateRules, project: NewProject): readonly string[] {
  if (project.variant === undefined) return []
  if (project.cpp) throw argumentError('The C++ templates hold every variant, so leave variant out with cpp.')
  const packs = rules.variants.get(project.variant)
  if (packs === undefined) {
    const names = [...rules.variants.keys()]
    throw argumentError(`The ${project.template} template has ${names.length === 0 ? 'no variants' : `the variants ${names.join(', ')}`}, not ${JSON.stringify(project.variant)}.`)
  }
  return packs
}

/**
 * The settings that open a variant's own map. Epic's project browser leaves the template's plain map as the one that a
 * game opens, although the variant's map holds what the user picked it for.
 */
async function variantMap(folder: string, packs: readonly string[], signal: AbortSignal): Promise<readonly Setting[]> {
  const maps = (await projectMaps(folder, signal)).filter(map => packs.some(pack => map.startsWith(`/Game/${pack}/`)))
  const [map] = maps
  if (map === undefined || maps.length > 1) return []
  const value = `${map}.${map.slice(map.lastIndexOf('/') + 1)}`
  return ['GameDefaultMap', 'EditorStartupMap'].map(key => ({ section: '/Script/EngineSettings.GameMapsSettings', key, value, mode: 'set' }))
}

/** Write the project into an empty folder. */
async function writeProject(engine: UnrealEngine, project: NewProject, to: string, signal: AbortSignal): Promise<void> {
  const template = `${TEMPLATES[project.template]}${project.cpp ? '' : 'BP'}`
  const from = join(engine.root, 'Templates', template)
  if (!await exists(from, 'folder')) {
    throw new UnrealError(`This Unreal Engine has no ${template} template. Add "Templates and Feature Packs" to the installation's options in the Epic Games Launcher.`, UNREAL_ERROR.unavailable)
  }
  const { name } = project
  const rules = await readRules(from, template)
  const ofVariant = variantPacks(rules, project)
  const classes = await copyTemplate(from, template, name, to, rules.ignored, signal)
  for (const pack of [...rules.packs, ...ofVariant]) await copyPack(engine, pack, to, signal)
  await mkdir(join(to, 'Content'), { recursive: true })
  await changeConfig(to, 'DefaultEngine.ini', [
    ...NEW_PROJECT,
    ...project.template === 'blank' ? BLANK_PROJECT : [],
    ...await variantMap(to, ofVariant, signal),
    // The template's maps and Blueprints name its C++ classes by the template's name.
    { section: ENGINE, key: '+ActiveGameNameRedirects', value: `(OldGameName="${template}",NewGameName="/Script/${name}")`, mode: 'add' },
    { section: ENGINE, key: '+ActiveGameNameRedirects', value: `(OldGameName="/Script/${template}",NewGameName="/Script/${name}")`, mode: 'add' },
    ...[...classes].map(([from, to]): Setting => ({
      section: ENGINE, key: '+ActiveClassRedirects', value: `(OldClassName="${from}",NewClassName="${to}")`, mode: 'add',
    })),
  ])
  await changeConfig(to, 'DefaultGame.ini', [
    { section: '/Script/EngineSettings.GeneralProjectSettings', key: 'ProjectID', value: projectId(), mode: 'set' },
    { section: '/Script/EngineSettings.GeneralProjectSettings', key: 'ProjectName', value: name, mode: 'set' },
    ...project.template === 'blank'
      ? [{ section: '/Script/CommonUI.CommonUISettings', key: 'CommonButtonAcceptKeyHandling', value: 'TriggerClick', mode: 'set' } as const]
      : [],
    ...['CheckKeyboardFocusAndParentage', 'DisallowUserFocusedWidgetForPendingFocusRecipient', 'FallbackToDesiredOnAutoRestoreFailure']
      .map((key): Setting => ({ section: VARIABLES, key: `CommonUI.${key}`, value: '1', mode: 'set' })),
  ])
  // Epic's templates are project files of this engine, so their modules have names. Unreal's packaging takes a project
  // with a "Modules" list for one with C++ code, also when the list is empty, as in Epic's blank template.
  const { Modules: templateModules, ...descriptor } = JSON.parse(await readText(join(from, `${template}.uproject`))) as {
    readonly Modules?: ReadonlyArray<{ readonly Name: string }>
  }
  const modules = templateModules?.map(module => ({ ...module, Name: renamed(module.Name, template, name) })) ?? []
  await writeFile(join(to, `${name}.uproject`), `${JSON.stringify({
    ...descriptor,
    EngineAssociation: engine.version.split('.').slice(0, 2).join('.'),
    ...modules.length === 0 ? {} : { Modules: modules },
  }, undefined, '\t')}\n`)
}

/** Keep the folders that Unreal generates out of the project's versions, after the rules that the folder already has. */
async function ignoreGenerated(folder: string): Promise<void> {
  const file = join(folder, '.gitignore')
  const rules = await exists(file, 'file') ? await readText(file) : ''
  const ignored = new Set(rules.split('\n').map(line => line.trim().replace(/^\/|\/$/gu, '')))
  const missing = GENERATED_FOLDERS.filter(name => !ignored.has(name))
  if (missing.length === 0) return
  await writeFile(file, `${rules}${rules === '' || rules.endsWith('\n') ? '' : '\n'}${missing.map(name => `${name}/\n`).join('')}`)
}

/**
 * Create a project.
 * @param engine - the installed engine, whose templates it copies.
 * @param project - what to create.
 * @param signal - cancellation; nothing stays behind.
 * @returns the absolute project file.
 * @throws {UnrealError} `UNREAL_ARGUMENT` for a name or variant that cannot be used and for C++ with WASD Engine's own
 *   build, which has no compilers, and `UNREAL_PROJECT` when the folder holds a project.
 */
export async function createProject(engine: UnrealEngine, project: NewProject, signal: AbortSignal): Promise<string> {
  const { folder, name } = project
  checkName(name)
  if (project.cpp && engine.own !== undefined) {
    throw argumentError('WASD Engine\'s own build of Unreal Engine comes without compilers, so its games are made with Blueprints alone: leave cpp out. '
      + `For C++, the user installs ${userInstalls(engine)}.`)
  }
  await checkFolder(folder)
  await mkdir(folder, { recursive: true })
  // The project comes together beside its place, so a failure leaves nothing there.
  const work = await mkdtemp(join(folder, '.new-project-'))
  try {
    await writeProject(engine, project, work, signal)
    signal.throwIfAborted()
    await ignoreGenerated(folder)
    for (const entry of await listFolder(work)) await rename(join(work, entry.name), join(folder, entry.name))
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  return join(folder, `${name}.uproject`)
}
