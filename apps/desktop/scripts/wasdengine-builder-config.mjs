/** Apply the WASDEngine product identity, the unpacked SuperCollider, GIMP, Blender, and Git runtimes, the unpacked add-on archives and Unreal Engine plugin source, the game layer module, and the Web check bundle to the ordinary Desktop release configuration. */

import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WASDENGINE_DESKTOP_BRAND as BRAND } from '../src/wasdengine-brand.ts'
import { createWebCheckHelper } from './wasdengine-web-check-helper.ts'
import { githubUpdateFeedUrl } from './wasdengine-update-service.mjs'

/** Start of upstream's packaged file names, which `applyWasdengineBrand` replaces with `WASDENGINE_DESKTOP_BRAND.artifactBase`. */
const UPSTREAM_ARTIFACT_PREFIX = 'deepseek-harness-'

/**
 * Resolve one brand file named relative to the Desktop application directory.
 * @param {string} path - Path relative to `apps/desktop`, as `WASDENGINE_DESKTOP_BRAND.icons` names it.
 * @returns {string} Absolute path.
 */
export function wasdengineBrandFile(path) {
  return fileURLToPath(new URL(`../${path}`, import.meta.url))
}

/**
 * Name the brand product in the Windows installer text, where upstream names DeepSeek Harness.
 * @param {import('./installer-locales.mjs').InstallerLocale[]} locales - Resources from `readInstallerLocales`.
 * @returns {import('./installer-locales.mjs').InstallerLocale[]} Copies whose installer and uninstaller text name `WASDENGINE_DESKTOP_BRAND.productName`.
 */
export function brandInstallerLocales(locales) {
  const rename = (/** @type {Record<string, string>} */ messages) => Object.fromEntries(Object.entries(messages)
    .map(([key, text]) => [key, text.replaceAll('DeepSeek Harness', BRAND.productName)]))
  return locales.map(locale => ({ ...locale, strings: rename(locale.strings), uninstaller: rename(locale.uninstaller) }))
}

/** `asarUnpack` pattern of the SuperCollider runtime that `wasdengine-supercollider.ts` ships in the SuperCollider plugin package. */
export const SUPERCOLLIDER_ASAR_UNPACK = '**/node_modules/@deepseek-ai/dsh-supercollider/runtime/**/*'

/**
 * Keep the shipped SuperCollider runtime on disk, outside `app.asar`: sclang and scsynth start as processes and read
 * their class library, UGen plugins, and help files by path, which none of them can do inside the archive.
 * @template {{ readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `asarUnpack` also lists the runtime folder.
 */
export function applyWasdengineSuperCollider(config) {
  return { ...config, asarUnpack: [...config.asarUnpack, SUPERCOLLIDER_ASAR_UNPACK] }
}

/** `asarUnpack` pattern of the GIMP runtime that `wasdengine-gimp.ts` ships in the GIMP plugin package. */
export const GIMP_ASAR_UNPACK = '**/node_modules/@deepseek-ai/dsh-gimp/runtime/**/*'

/**
 * Keep the shipped GIMP runtime on disk, outside `app.asar`: gimp-console, its plug-ins, and its Python start as
 * processes and read GIMP's libraries, data, and configuration by path, which none of them can do inside the archive.
 * @template {{ readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `asarUnpack` also lists the runtime folder.
 */
export function applyWasdengineGimp(config) {
  return { ...config, asarUnpack: [...config.asarUnpack, GIMP_ASAR_UNPACK] }
}

/** `asarUnpack` pattern of the Blender runtime that `wasdengine-blender.ts` ships in the Blender plugin package. */
export const BLENDER_ASAR_UNPACK = '**/node_modules/@deepseek-ai/dsh-blender/runtime/**/*'

/**
 * Keep the shipped Blender runtime on disk, outside `app.asar`: its Python starts as a process and loads the bpy
 * module, Blender's libraries, and Blender's scripts and data by path, which none of them can do inside the archive.
 * @template {{ readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `asarUnpack` also lists the runtime folder.
 */
export function applyWasdengineBlender(config) {
  return { ...config, asarUnpack: [...config.asarUnpack, BLENDER_ASAR_UNPACK] }
}

/** `asarUnpack` pattern of the Git runtime that `wasdengine-git.ts` ships in the `@deepseek-ai/dsh-git-runtime` package. */
export const GIT_ASAR_UNPACK = '**/node_modules/@deepseek-ai/dsh-git-runtime/runtime/**/*'

/**
 * Keep the shipped Git runtime on disk, outside `app.asar`: Git starts as a process and starts its transports and
 * reads its templates by path, which none of them can do inside the archive.
 * @template {{ readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `asarUnpack` also lists the runtime folder.
 */
export function applyWasdengineGit(config) {
  return { ...config, asarUnpack: [...config.asarUnpack, GIT_ASAR_UNPACK] }
}

/**
 * `asarUnpack` patterns of two kinds of bundled files: the archives of the catalog's bundled entries, which
 * `wasdengine-addon-archives.ts` ships in the add-on plugin package, and the source of WASD Engine's plugin for Unreal
 * Engine, which is part of the Unreal plugin package.
 */
export const BUNDLED_FILES_ASAR_UNPACK = [
  '**/node_modules/@deepseek-ai/dsh-game-addons/archives/**/*',
  '**/node_modules/@deepseek-ai/dsh-unreal/plugin/**/*',
]

/**
 * Keep the shipped add-on archives and Unreal Engine plugin source on disk, outside `app.asar`: the add-on manager reads
 * an archive's directory and files at their offsets, and Unreal's build tool compiles the plugin from its source files.
 * @template {{ readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `asarUnpack` also lists both folders.
 */
export function applyWasdengineBundledFiles(config) {
  return { ...config, asarUnpack: [...config.asarUnpack, ...BUNDLED_FILES_ASAR_UNPACK] }
}

/**
 * Add the Web check bundle of `src/wasdengine-web-check-helper.ts` to a packaged macOS application, after the
 * configuration's own `afterPack` hook and before electron-builder signs the application, which signs the bundle
 * with the application's other helpers. Other platforms' packages are unchanged.
 * @template {{ readonly afterPack?: unknown }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `afterPack` hook also creates the bundle in a macOS application.
 * @throws {Error} When `afterPack` names a module instead of being a function.
 */
export function applyWasdengineWebCheckHelper(config) {
  const previous = config.afterPack
  if (previous !== undefined && previous !== null && typeof previous !== 'function') {
    throw new Error('WASDEngine desktop: afterPack names a module; applyWasdengineWebCheckHelper wraps a function')
  }
  return {
    ...config,
    afterPack: async context => {
      if (typeof previous === 'function') await previous(context)
      if (context.electronPlatformName !== 'darwin') return
      const { productFilename, macBundleIdentifier } = context.packager.appInfo
      createWebCheckHelper(join(context.appOutDir, `${productFilename}.app`), {
        productName: BRAND.productName,
        executable: productFilename,
        bundleId: `${macBundleIdentifier}.helper.WebCheck`,
      })
    },
  }
}

/** The game layer module that `wasdengine-game-layer.ts` builds beside the main bundle, as electron-builder names it. */
export const GAME_LAYER_FILE = 'lib/wasdengine-game-layer.node'

/**
 * Ship the game layer module beside the main bundle, outside `app.asar`, where the main process loads it as a native
 * module. The packaged files list it before the dsh trees that end the list.
 * @template {{ readonly files: readonly (string | object)[], readonly asarUnpack: readonly string[] }} T
 * @param {T} config - Configuration from `createElectronBuilderConfig` or another `applyWasdengine*` function.
 * @returns {T} A new configuration whose `files` and `asarUnpack` also list the module.
 */
export function applyWasdengineGameLayer(config) {
  const trees = config.files.findIndex(entry => typeof entry !== 'string')
  const at = trees < 0 ? config.files.length : trees
  return {
    ...config,
    files: [...config.files.slice(0, at), GAME_LAYER_FILE, ...config.files.slice(at)],
    asarUnpack: [...config.asarUnpack, GAME_LAYER_FILE],
  }
}

/**
 * Replace the product identity in one electron-builder configuration: the product and bundle
 * names, the packaged manifest `productName` and `author`, which move Electron's data directory
 * and set the Windows publisher, its `description`, which electron-builder writes as the Windows
 * installer's and uninstaller's file description that Task Manager shows, the Start menu and desktop
 * shortcuts' tooltip, and the uninstall entry's comments, the deep-link scheme, the icons, the
 * microphone prompt, and the start of the packaged file names. The application identifier stays
 * `DSH_DESKTOP_APP_ID`; unsigned local builds set the WASDEngine one.
 * @param {object} config - Configuration from `createElectronBuilderConfig`.
 * @returns {object} A new configuration that keeps every hook and packaging rule of `config`.
 * @throws {Error} When the application identifier is DeepSeek's, when the configuration embeds an
 * update feed other than the GitHub releases feed of `WASDENGINE_DESKTOP_BRAND.releaseRepository`, or
 * when upstream no longer ships the About panel icon or the file name start that this function replaces.
 */
export function applyWasdengineBrand(config) {
  if (/^com\.deepseek(?:\.|$)/iu.test(config.appId)) {
    throw new Error(`WASDEngine desktop: application identifier ${config.appId} belongs to DeepSeek; set DSH_DESKTOP_APP_ID to a WASDEngine identifier such as ${BRAND.appId}`)
  }
  for (const provider of config.publish ?? []) {
    if (provider.provider === 'generic' && provider.url === githubUpdateFeedUrl()) continue
    throw new Error(`WASDEngine desktop: this build would embed the update feed ${provider.url}; WASDEngine publishes updates `
      + `only through ${githubUpdateFeedUrl()}, so set DSH_DESKTOP_AUTO_UPDATE_ENV to github or none`)
  }
  if (!config.extraResources.some(resource => resource.to === 'icon.png')) {
    throw new Error('WASDEngine desktop: the upstream configuration no longer ships icon.png; update applyWasdengineBrand')
  }
  if (!config.artifactName.startsWith(UPSTREAM_ARTIFACT_PREFIX)) {
    throw new Error(`WASDEngine desktop: the upstream artifactName ${config.artifactName} no longer starts with ${UPSTREAM_ARTIFACT_PREFIX}; update applyWasdengineBrand`)
  }
  const resourceIcons = { 'icon.png': wasdengineBrandFile(BRAND.icons.windows), 'tray.ico': wasdengineBrandFile(BRAND.icons.tray) }
  return {
    ...config,
    productName: BRAND.productName,
    artifactName: `${BRAND.artifactBase}-${config.artifactName.slice(UPSTREAM_ARTIFACT_PREFIX.length)}`,
    protocols: [{ name: BRAND.productName, schemes: [BRAND.urlScheme] }],
    extraMetadata: {
      ...config.extraMetadata,
      name: BRAND.packageName,
      productName: BRAND.productName,
      description: BRAND.productName,
      author: { name: BRAND.publisher },
    },
    extraResources: config.extraResources.map(resource => Object.hasOwn(resourceIcons, resource.to)
      ? { ...resource, from: resourceIcons[resource.to] }
      : resource),
    mac: {
      ...config.mac,
      icon: wasdengineBrandFile(BRAND.icons.macOS),
      extendInfo: { ...config.mac.extendInfo, NSMicrophoneUsageDescription: BRAND.microphoneUsage },
    },
    win: { ...config.win, icon: wasdengineBrandFile(BRAND.icons.windows) },
  }
}
