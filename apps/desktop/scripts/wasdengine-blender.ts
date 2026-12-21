/**
 * Ship the WASD Engine Blender runtime with the macOS Desktop app, and have the Windows app download it (fork-owned;
 * `wasdengine/FORK.md` lists the fork changes). The Windows installer holds no Blender: the Blender plugin downloads the
 * archive of the release that its `runtimeVersion`, `runtimeManifestUrl`, and `runtimeManifestSha256` defaults pin on the
 * first tool call (`packages/gamedev/blender/src/runtime-download.ts`), {@link BLENDER_RUNTIME} names the same one, and
 * `blenderReleaseProblems` checks before a Windows release that it downloads and verifies.
 * Before `prepare-dsh.ts` signs the prepared dsh tree and writes its runtime descriptor, `stageBlenderRuntime` puts the
 * runtime of the packaged platform, a Python with Blender's bpy module, into `@deepseek-ai/dsh-blender`'s
 * `runtime/<platform>-<arch>/` folder, where the Blender plugin looks for it, and `applyWasdengineBlender` in
 * `wasdengine-builder-config.mjs` keeps that folder outside `app.asar`. On macOS, the `sign:dsh-native` step then signs
 * the Python program, its extension modules, and bpy's libraries with the other Mach-O files of the tree. On Windows,
 * whose path length limit the deepest runtime files would pass below the app's install folder, the folder holds the
 * checked archive and its `archive.json`, which only `placeBlenderRuntime` writes, for the end-to-end suites and the
 * release check; `stageBlenderRuntime` stages nothing for it.
 *
 * The runtime comes from the release manifest that `.github/workflows/wasd-blender.yml` publishes, or from a
 * `wasdengine/blender/build.sh --out` folder. The archive must match the manifest's size and SHA-256, and its
 * `runtime.json` must name the manifest's runtime and bpy versions and the packaged platform and architecture, name a
 * Python program that the archive holds, and list every unpacked file, and only those, with its SHA-256.
 *
 * Environment (the macOS app's packaging and the release check; the Windows app stages nothing): `WASD_BLENDER_DIR` names a local folder holding `manifest.json` and its archives;
 * `WASD_BLENDER_MANIFEST_URL` replaces the default manifest; `WASD_BLENDER_BUNDLE=0` packages without the runtime.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BLENDER_RUNTIME_PIN } from '../../../packages/gamedev/blender/src/runtime-pin.ts'
import {
  isRecord, parseRuntimeArchive, placeRuntimeArchive, stageRuntimeArchive, verifyListedFiles, type PinnedRuntime, type RuntimeArchive, type RuntimeTarget,
  type ShippedRuntime, type ShippedRuntimeKind,
} from './wasdengine-runtime-archive.ts'

/**
 * The Blender runtime that the Desktop app ships, pinned at the version that `wasdengine/blender/build.sh` builds by default.
 */
export const BLENDER_RUNTIME: PinnedRuntime = {
  label: 'Blender', environmentPrefix: 'WASD_BLENDER', packageName: '@deepseek-ai/dsh-blender', folder: 'runtime', version: BLENDER_RUNTIME_PIN.version,
  manifestSha256: BLENDER_RUNTIME_PIN.manifestSha256,
  shippedOn: target => target.platform !== 'win32',
}

/** Manifest of the Blender runtime release that `wasdengine/blender/build.sh` builds by default. */
export const BLENDER_MANIFEST_URL = BLENDER_RUNTIME_PIN.manifestUrl

/** A format 1 Blender runtime manifest, as `wasdengine/blender/runtime.py` writes it. */
interface Manifest {
  readonly version: string
  readonly bpy: string
  readonly artifacts: Readonly<Record<string, RuntimeArchive>>
}

const BLENDER: ShippedRuntimeKind<RuntimeArchive, Manifest> = {
  ...BLENDER_RUNTIME,
  manifestUrl: BLENDER_MANIFEST_URL,
  remedy: 'Publish the runtime with .github/workflows/wasd-blender.yml, set WASD_BLENDER_DIR to a wasdengine/blender/build.sh --out folder, '
    + 'or set WASD_BLENDER_BUNDLE=0 to package without Blender.',
  parseManifest(value, source) {
    if (!isRecord(value) || value.format !== 1 || typeof value.version !== 'string' || typeof value.bpy !== 'string' || !isRecord(value.artifacts)) {
      throw new Error(`desktop runtime: the Blender manifest ${source} is not a format 1 runtime manifest`)
    }
    const artifacts: Record<string, RuntimeArchive> = {}
    for (const [key, entry] of Object.entries(value.artifacts)) {
      const artifact = parseRuntimeArchive(entry)
      if (artifact === undefined) throw new Error(`desktop runtime: the Blender manifest ${source} lists an invalid ${key} archive`)
      artifacts[key] = artifact
    }
    return { version: value.version, bpy: value.bpy, artifacts }
  },
  async verify(directory, manifest, _artifact, target) {
    let record: unknown
    try {
      record = JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))
    } catch (error) {
      throw new Error('desktop runtime: the Blender archive has no readable runtime.json', { cause: error })
    }
    const key = `${target.platform}-${target.arch}`
    if (!isRecord(record) || record.format !== 1 || record.version !== manifest.version || record.bpy !== manifest.bpy
      || record.platform !== target.platform || record.arch !== target.arch || !isRecord(record.sha256)
      || typeof record.python !== 'string' || typeof record.executable !== 'string') {
      throw new Error(`desktop runtime: the Blender archive's runtime.json does not describe ${manifest.version} for ${key}`)
    }
    const files = await verifyListedFiles(directory, record.sha256, 'Blender')
    if (!files.includes(record.executable)) {
      throw new Error(`desktop runtime: the Blender archive's runtime.json names ${record.executable}, which it does not hold`)
    }
    return [record.executable]
  },
  describe: manifest => `Blender runtime ${manifest.version} (bpy ${manifest.bpy})`,
  shipsArchive: target => target.platform === 'win32',
}

/**
 * Put the Blender runtime of the packaged platform into the prepared dsh tree's Blender plugin package. The Windows app
 * ships none, since its plugin downloads the runtime on first use.
 * @param dshRoot - Prepared dsh tree, before signing and the runtime descriptor.
 * @param target - Packaged platform and architecture.
 * @param env - Environment that selects the runtime source.
 * @returns The shipped runtime, or undefined for Windows, when `WASD_BLENDER_BUNDLE=0`, or when the manifest has no build
 * for the target, in which case the plugin downloads the runtime, installs the bpy module with uv, or uses a Blender
 * installed on the user's machine.
 * @throws When the manifest cannot be read, the tree has no Blender plugin package, or the archive or its files fail
 * verification.
 */
export async function stageBlenderRuntime(
  dshRoot: string, target: RuntimeTarget, env: NodeJS.ProcessEnv = process.env,
): Promise<ShippedRuntime | undefined> {
  if (BLENDER_RUNTIME.shippedOn?.(target) === false) {
    console.log(`desktop runtime: the ${target.platform} app ships no ${BLENDER_RUNTIME.label}; it downloads the runtime on first use`)
    return undefined
  }
  return await stageRuntimeArchive(BLENDER, dshRoot, target, env)
}

/**
 * Put the Blender runtime of a platform into a tree's Blender plugin package, also for a platform whose app downloads it,
 * for the end-to-end suites.
 * @param root - Tree whose `node_modules` holds the Blender plugin package.
 * @param target - Platform and architecture of the runtime.
 * @param env - Environment that selects the runtime source.
 * @returns The runtime in the package, or undefined when the manifest has no build for the target.
 * @throws When the manifest cannot be read, the tree has no Blender plugin package, or the archive or its files fail
 * verification.
 */
export async function placeBlenderRuntime(
  root: string, target: RuntimeTarget, env: NodeJS.ProcessEnv = process.env,
): Promise<ShippedRuntime | undefined> {
  return await placeRuntimeArchive(BLENDER, root, target, env)
}

/** The platforms whose app downloads the Blender runtime. */
const DOWNLOAD_TARGETS: readonly RuntimeTarget[] = [{ platform: 'win32', arch: 'x64' }]

/**
 * List what keeps the pinned Blender release from downloading on the platforms whose app downloads it: a release that is
 * missing or still a draft, a manifest with another SHA-256 than the pin, a platform without a build, and an archive or a
 * file in it that differs from what the manifest lists.
 * @param env - Environment that selects another runtime source than the pinned release, as for {@link placeBlenderRuntime}.
 * @returns Problems, empty when the runtime downloads and unpacks as pinned for every one of those platforms.
 */
export async function blenderReleaseProblems(env: NodeJS.ProcessEnv = {}): Promise<string[]> {
  const tree = await mkdtemp(join(tmpdir(), 'wasdengine-blender-release-'))
  const problems = new Set<string>()
  try {
    const plugin = join(tree, 'node_modules', ...BLENDER_RUNTIME.packageName.split('/'))
    await mkdir(plugin, { recursive: true })
    await writeFile(join(plugin, 'package.json'), '{}\n')
    for (const target of DOWNLOAD_TARGETS) {
      try {
        if (await placeBlenderRuntime(tree, target, env) === undefined) problems.add(`desktop runtime: the Blender release has no ${target.platform}-${target.arch} build`)
      } catch (error) {
        problems.add((error as Error).message)
      }
    }
  } finally {
    await rm(tree, { recursive: true, force: true })
  }
  return [...problems]
}
