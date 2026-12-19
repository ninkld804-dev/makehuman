/**
 * Types that the game add-ons Host service shares with its browser half: catalog entries, what a project has
 * installed, the views the Add-ons dialog shows, and the failure codes of the `gameAddons` Remote.
 * @module @deepseek-ai/dsh-game-addons/types
 */
import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The id names no catalog add-on. */
    'game-addons/unknown-addon': { readonly id: string }
    /** The switches cannot be saved: the Host runs no Settings service, or the plugin has no profile entry. */
    'game-addons/settings-unavailable': Record<string, never>
  }
}

/** The application an add-on extends. */
export type GameAddonHost = 'godot' | 'blender'

/** A point in a game's development at which an add-on usually helps. */
export type GameAddonStage = 'prototype' | 'content' | 'polish' | 'ship'

/**
 * The game job an add-on does. The listings that agents read and the Add-ons dialog group the catalog by it:
 * `environment` is lighting, sky, weather, terrain, water, plants, roads, dungeons, and level layout; `rendering` is
 * materials, effects, light shafts, reflections, fur, surface marks, and screen looks; `characters` is humans, rigs,
 * animation, movement, and crowds; `physics` is cloth, ropes, ragdolls, vehicles, and destruction; `gameplay` is game
 * systems such as AI, state, dialogue, and items; `camera` is cameras and game feel; `interface` is menus, HUD,
 * loading screens, and button prompts; `two-d` is 2D levels and sprites; `kits` is starter games; `assets` is
 * preparing models and textures; `testing` is test frameworks.
 */
export type GameAddonCategory = 'environment' | 'rendering' | 'characters' | 'physics' | 'gameplay' | 'camera' | 'interface' | 'two-d' | 'kits' | 'assets' | 'testing'

/** The pinned archive an add-on installs from. */
export interface GameAddonArchive {
  /** HTTPS URL of the zip archive. */
  readonly url: string
  /** SHA-256 of the archive, as 64 lowercase hexadecimal digits. */
  readonly sha256: string
  /** Size of the archive in bytes. */
  readonly bytes: number
  /** Folder inside the archive whose contents are installed, with `/` separators; empty for the archive's root. */
  readonly root: string
  /** License file inside the archive, with `/` separators, copied beside the installed files when it lies outside `root`. */
  readonly license?: string
  /**
   * Files and folders below `root`, with `/` separators, that the installation leaves out, such as demos and
   * screenshots, which a Web release would otherwise pack. Each names a file or a whole folder and must match one.
   */
  readonly exclude?: readonly string[]
  /**
   * Whether `root` is the root of a whole Godot project, as a starter kit is: the installation then leaves out its
   * `project.godot`, `.godot` folder, and export presets, and rewrites the `res://` paths of its scenes, resources,
   * scripts, and shaders to the add-on folder, where the project's files now are.
   */
  readonly projectRoot?: true
}

/** A data pack that a Blender add-on reads, such as character assets, installed with it beside the add-on store. */
export interface GameAddonAssets {
  /** HTTPS URL of the zip archive. */
  readonly url: string
  /** SHA-256 of the archive, as 64 lowercase hexadecimal digits. */
  readonly sha256: string
  /** Size of the archive in bytes. */
  readonly bytes: number
  /** Folder inside the archive whose contents form the pack, with `/` separators; empty for the archive's root. */
  readonly root: string
  /** SPDX license identifier of the pack. */
  readonly license: string
  /** Page that describes the pack. */
  readonly homepage: string
}

/** The icon of a catalog add-on: an image in its catalog folder, with where it came from. */
export interface GameAddonIcon {
  /** `icon.png` or `icon.svg` in the entry's catalog folder. */
  readonly file: string
  /** HTTPS URL the image was downloaded from. */
  readonly source: string
  /** SPDX license identifier of the image. */
  readonly license: string
  /** Copyright line that the license requires to travel with the image; absent for public-domain and CC0 images. */
  readonly copyright?: string
}

/** An autoload singleton that a Godot add-on's editor plugin adds when it is enabled. */
export interface GodotAutoload {
  /** Global name of the singleton. */
  readonly name: string
  /** `res://` path of its script or scene. */
  readonly path: string
}

/** A project setting that a Godot add-on's editor plugin sets when it is enabled. */
export interface GodotProjectSetting {
  /** Section of `project.godot`, such as `dialogue_manager`. */
  readonly section: string
  /** Key within the section, such as `general/states`. */
  readonly key: string
  /** Value as `project.godot` writes it: a Godot variant literal such as `true`, `3`, or `"text"`. */
  readonly value: string
}

/** How a Godot add-on is placed and enabled in a project. */
export interface GodotAddonSpec {
  /** Folder under `res://addons/` that receives the add-on. */
  readonly addonDir: string
  /** Editor plugin configuration inside `addonDir`, usually `plugin.cfg`; absent for an add-on without editor plugin. */
  readonly plugin?: string
  /** Autoloads its editor plugin adds when enabled, which the installer writes into `project.godot`. */
  readonly autoloads?: readonly GodotAutoload[]
  /** Project settings its editor plugin sets when enabled. */
  readonly settings?: readonly GodotProjectSetting[]
  /** Whether resources of the add-on's formats import fully only on a second import pass. */
  readonly importTwice?: boolean
  /**
   * Folders of the catalog, relative to the catalog folder, whose files the installer adds to the add-on folder: after
   * unpacking the archive, such as import settings and scripts that WASD Engine ships with an asset pack, where none may
   * replace a file of the archive; or, for an entry without an archive, as the whole add-on that WASD Engine wrote.
   */
  readonly overlay?: readonly string[]
}

/** How a Blender add-on is enabled in the Blender worker. */
export interface BlenderAddonSpec {
  /** Python package name: the extension id of an extension, or the module of an add-on inside Blender. */
  readonly module: string
  /** `extension`: placed in the add-on store from its archive or its catalog files; `core`: ships inside Blender. */
  readonly kind: 'extension' | 'core'
  /**
   * Folder of the catalog, relative to the catalog folder, that holds an extension WASD Engine wrote: its
   * `blender_manifest.toml` and Python package, which the installer copies into the add-on store in place of an
   * archive.
   */
  readonly files?: string
  /**
   * Python file in the entry's catalog folder whose `setup(module, assets)` the Blender worker calls after it enables
   * the add-on, and again after factory settings reset the add-on's preferences: `module` is the module the add-on
   * runs as, `assets` the folder of its asset pack or None.
   */
  readonly setup?: string
  /** Data folder beside the setup script. The worker reads both from the same versioned copy in the store. */
  readonly setupData?: string
}

/** The runtime versions a catalog entry was verified with. */
export interface GameAddonVerification {
  /** Godot version, such as `4.8`. */
  readonly godot?: string
  /** Blender `bpy` version, such as `5.3.1`. */
  readonly bpy?: string
  /** Date of the verification, `YYYY-MM-DD`. */
  readonly date: string
}

/** One add-on of the curated catalog. */
export interface GameAddon {
  /** Kebab-case id; also the name of the add-on's usage skill. */
  readonly id: string
  /** Display name. */
  readonly title: string
  /** The application it extends. */
  readonly host: GameAddonHost
  /** Version of the add-on: the upstream version its archive holds, or the version of an add-on WASD Engine wrote. */
  readonly version: string
  /** The game job it does, which groups it in the listings. */
  readonly category: GameAddonCategory
  /** What it is for, in a few words: all that the catalog's index says of it, after its id. */
  readonly cue: string
  /** What it gives the game, in one sentence. */
  readonly summary: string
  /** When the agent should suggest it. */
  readonly useWhen: string
  /** When Godot or Blender alone is enough. */
  readonly avoidWhen?: string
  /** Lowercase search words. */
  readonly tags: readonly string[]
  /** Development stages at which it usually helps. */
  readonly stages: readonly GameAddonStage[]
  /** SPDX license identifier. */
  readonly license: string
  /** Copyright line of the license. */
  readonly copyright: string
  /** In-game credit line that the license requires, if any. */
  readonly credit?: string
  /** Project page. */
  readonly homepage: string
  /** Pinned archive; absent for a Blender add-on that ships inside Blender and for an add-on WASD Engine wrote. */
  readonly archive?: GameAddonArchive
  /** Data pack installed with a Blender add-on. */
  readonly assets?: GameAddonAssets
  /**
   * Whether the Desktop app ships the entry's archive and asset pack, so that installing the entry there reads them
   * from the app instead of downloading them.
   */
  readonly bundled?: true
  /** Icon the Add-ons dialog shows. */
  readonly icon?: GameAddonIcon
  /** Placement in a Godot project, for `host: 'godot'`. */
  readonly godot?: GodotAddonSpec
  /** Enabling in Blender, for `host: 'blender'`. */
  readonly blender?: BlenderAddonSpec
  /** Ids of add-ons that do the same job; at most one of them is installed in a project. */
  readonly conflicts?: readonly string[]
  /** The runtimes the entry was verified with. */
  readonly verified: GameAddonVerification
}

/** One add-on a project uses, as its `.wasdengine/addons.json` records it. */
export interface InstalledGameAddon {
  /** Catalog id. */
  readonly id: string
  /** Display name at installation. */
  readonly title: string
  /** The application it extends. */
  readonly host: GameAddonHost
  /** Installed upstream version. */
  readonly version: string
  /** SPDX license identifier. */
  readonly license: string
  /** Archive URL it was installed from; absent for a Blender add-on that ships inside Blender and one WASD Engine wrote. */
  readonly source?: string
  /** SHA-256 of that archive. */
  readonly sha256?: string
  /** Project-relative paths the installation created, with `/` separators. */
  readonly paths: readonly string[]
  /** Installation time, as an ISO 8601 string. */
  readonly installedAt: string
}

/** How a project uses one catalog add-on. */
export type GameAddonPresence =
  /** Installed through WASD Engine and recorded in `.wasdengine/addons.json`. */
  | { readonly state: 'installed'; readonly version: string }
  /** Its folder is in `res://addons/` without a record, for example copied in by hand; `version` from `plugin.cfg`. */
  | { readonly state: 'found'; readonly version?: string }
  /** Not in the project. */
  | { readonly state: 'absent' }

/** One catalog add-on as the Add-ons dialog and the search show it. */
export interface GameAddonView {
  /** Catalog id. */
  readonly id: string
  /** Display name. */
  readonly title: string
  /** The application it extends. */
  readonly host: GameAddonHost
  /** Version the catalog installs. */
  readonly version: string
  /** The game job it does. */
  readonly category: GameAddonCategory
  /** What it is for, in a few words. */
  readonly cue: string
  /** What it gives the game. */
  readonly summary: string
  /** When to use it. */
  readonly useWhen: string
  /** When Godot or Blender alone is enough. */
  readonly avoidWhen?: string
  /** Search words. */
  readonly tags: readonly string[]
  /** Development stages at which it usually helps. */
  readonly stages: readonly GameAddonStage[]
  /** SPDX license identifier. */
  readonly license: string
  /** In-game credit line that the license requires, if any. */
  readonly credit?: string
  /** Project page. */
  readonly homepage: string
  /** Download size in bytes, its asset pack included; absent when nothing is downloaded. */
  readonly bytes?: number
  /**
   * Where an add-on that nothing is downloaded for comes from: `blender` ships inside Blender, and `app` is one that
   * WASD Engine wrote and ships itself. Absent for an add-on with a download.
   */
  readonly shipsWith?: 'blender' | 'app'
  /** The asset pack installed with it, if any. */
  readonly assets?: GameAddonAssetsView
  /** Ids of add-ons that do the same job. */
  readonly conflicts: readonly string[]
  /** Whether agents may use it; false once the user turned it off in the Add-ons dialog. */
  readonly allowed: boolean
  /** How the project uses it; absent when no project was given. */
  readonly presence?: GameAddonPresence
}

/** What the views show of an add-on's asset pack. */
export interface GameAddonAssetsView {
  /** SPDX license identifier of the pack. */
  readonly license: string
  /** Size of the pack's archive in bytes. */
  readonly bytes: number
  /** Page that describes the pack. */
  readonly homepage: string
}

/** The catalog as the add-ons' pages on each part of a game read it, outside any project. */
export interface GameAddonsCatalogView {
  /** Every catalog add-on with whether agents may use it, Godot add-ons first, each group by title. */
  readonly addons: readonly GameAddonView[]
  /** Icons of the add-ons that have one, as data URLs, by id. */
  readonly icons: Readonly<Record<string, string>>
}

/** What the Add-ons dialog shows for the game project of a Workspace folder. */
export interface GameAddonsProjectView extends GameAddonsCatalogView {
  /** Absolute folder that holds `project.godot`; absent while the folder holds no Godot project. */
  readonly projectDir?: string
  /**
   * Every catalog add-on with whether agents may use it and, when there is a project, its presence there, Godot add-ons
   * first, each group by title.
   */
  readonly addons: readonly GameAddonView[]
}

/** The outcome of one installation. */
export interface GameAddonInstallResult {
  /** The installed add-on. */
  readonly addon: InstalledGameAddon
  /** Absolute folder that holds `project.godot`. */
  readonly projectDir: string
  /** Whether it was already installed at the catalog's version, so nothing changed. */
  readonly unchanged: boolean
  /** Problems the import of the project reported after installation, at most 20. */
  readonly importIssues: readonly string[]
  /** Facts the caller should pass on, such as a skipped import. */
  readonly notes: readonly string[]
}

/** One add-on of an installation of several: what its installation did, or why it was not installed. */
export type GameAddonBatchOutcome =
  | {
    readonly state: 'installed'
    /** The catalog id that the call named. */
    readonly id: string
    /** The installed add-on. */
    readonly addon: InstalledGameAddon
    /** Whether it was already installed at the catalog's version, so nothing changed. */
    readonly unchanged: boolean
    /** Facts about this add-on that the caller should pass on, such as the credit its license requires. */
    readonly notes: readonly string[]
  }
  | {
    readonly state: 'failed'
    /** The catalog id that the call named. */
    readonly id: string
    /**
     * Why it was not installed. Its installation left the project as it was, unless the error has the code
     * `GAME_ADDON_UNDO_INCOMPLETE`, whose message names what stays; the add-ons after that one did not start.
     */
    readonly error: Error
  }

/** The outcome of an installation of several add-ons into one project, which imports the project once after the last. */
export interface GameAddonBatchInstallResult {
  /** Absolute folder that holds `project.godot`. */
  readonly projectDir: string
  /** Each add-on that the call named, once, in the order named. */
  readonly outcomes: readonly GameAddonBatchOutcome[]
  /**
   * Whether the project was imported after the installations; false when no Godot add-on is in place, and when the
   * import was skipped, stopped, or failed, which a note says.
   */
  readonly imported: boolean
  /** Problems the import reported, at most 20. */
  readonly importIssues: readonly string[]
  /** Facts about the call as a whole that the caller should pass on, such as a skipped import. */
  readonly notes: readonly string[]
}

/** The outcome of one removal. */
export interface GameAddonRemoveResult {
  /** Catalog id. */
  readonly id: string
  /** Absolute folder that holds `project.godot`. */
  readonly projectDir: string
  /** Project-relative paths that were taken out of the project. */
  readonly removed: readonly string[]
  /**
   * Project-relative folder of the new backup that keeps what was taken out, `.wasdengine/backups/<id>/<time>`, with
   * the paths of `removed` below it; absent when nothing was taken out.
   */
  readonly backup?: string
  /** Project files outside the add-on that still name its folder, at most 20, which now need changes. */
  readonly references: readonly string[]
  /**
   * `project.godot` settings that the installation wrote and the project changed since, which keep the project's values,
   * as `[section] key`; absent when there are none.
   */
  readonly kept?: readonly string[]
}
