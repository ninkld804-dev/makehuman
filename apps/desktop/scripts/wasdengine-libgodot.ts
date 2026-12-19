/**
 * The LibGodot release that the Godot plugin downloads (fork-owned; `wasdengine/FORK.md` lists the fork changes). The
 * Desktop app ships no game engine (`wasdengine-game-engines.ts`): after the user picks Godot, the plugin installs the
 * release that its `runtimeVersion`, `runtimeManifestUrl`, and `runtimeManifestSha256` defaults pin, and
 * {@link LIBGODOT_RUNTIME} names the same one. `stageLibGodotRuntime` puts it into a source checkout's
 * `packages/gamedev/godot/libgodot/<platform>-<arch>/` folder for the end-to-end suites (`wasdengine-e2e-runtimes.ts`),
 * and `libGodotReleaseProblems` checks before a Desktop release that it installs.
 *
 * The runtime comes from a release manifest that `.github/workflows/wasd-libgodot.yml` publishes, by default the one
 * the Godot plugin's `runtimeManifestUrl` names, or from a `wasdengine/libgodot/build.sh --out` folder. The archive
 * must match the manifest's size and SHA-256, and its `runtime.json` must name the manifest's version and Godot
 * release, the target's platform and architecture, and the SHA-256 of the runner and the library.
 *
 * Environment: `WASD_LIBGODOT_DIR` names a local folder holding `manifest.json` and its archives;
 * `WASD_LIBGODOT_MANIFEST_URL` replaces the default manifest.
 *
 * `.github/workflows/wasd-desktop-windows.yml` imports this module with plain Node before it installs dependencies, so
 * the module and those it imports use only Node's built-in modules.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fileSha256, isRecord, parseRuntimeArchive, placeRuntimeArchive, type PinnedRuntime, type RuntimeArchive, type RuntimeTarget,
  type ShippedRuntime, type ShippedRuntimeKind,
} from './wasdengine-runtime-archive.ts'

/** The LibGodot runtime that the app downloads; `wasdengine-libgodot.spec.ts` keeps it equal to the Godot plugin's defaults. */
export const LIBGODOT_RUNTIME: PinnedRuntime = {
  label: 'LibGodot', environmentPrefix: 'WASD_LIBGODOT', packageName: '@deepseek-ai/dsh-godot', folder: 'libgodot', version: '4.8-wasd.2',
  manifestSha256: 'd4517493703db6a7a36382a384118ab8ee5a140bb057982f2bb09b63c86f00d8',
}

/** The Godot plugin's default `runtimeManifestUrl`; `wasdengine-libgodot.spec.ts` keeps the two equal. */
export const LIBGODOT_MANIFEST_URL = `https://github.com/WASDEngine/WASD-Engine/releases/download/libgodot-${LIBGODOT_RUNTIME.version}/manifest.json`

/** One platform's archive in a LibGodot runtime manifest. */
interface Artifact extends RuntimeArchive {
  readonly runner: string
  readonly library: string
}

/** A format 1 LibGodot runtime manifest, as `wasdengine/libgodot/build.sh` writes it. */
interface Manifest {
  readonly version: string
  readonly godot: string
  readonly artifacts: Readonly<Record<string, Artifact>>
}

/** The platforms that the Desktop app is released for, whose users download the runtime. */
const RELEASE_TARGETS: readonly RuntimeTarget[] = [{ platform: 'darwin', arch: 'arm64' }, { platform: 'win32', arch: 'x64' }]

function isFileName(value: unknown): value is string {
  return typeof value === 'string' && /^[^/\\]+$/u.test(value) && value !== '.' && value !== '..'
}

function parseArtifact(value: unknown): Artifact | undefined {
  const archive = parseRuntimeArchive(value)
  if (archive === undefined || !isRecord(value)) return undefined
  const { runner, library } = value
  return isFileName(runner) && isFileName(library) ? { ...archive, runner, library } : undefined
}

const LIBGODOT: ShippedRuntimeKind<Artifact, Manifest> = {
  ...LIBGODOT_RUNTIME,
  manifestUrl: LIBGODOT_MANIFEST_URL,
  remedy: 'Publish the runtime with .github/workflows/wasd-libgodot.yml, or set WASD_LIBGODOT_DIR to a '
    + 'wasdengine/libgodot/build.sh --out folder.',
  parseManifest(value, source) {
    if (!isRecord(value) || value.format !== 1 || typeof value.version !== 'string' || typeof value.godot !== 'string'
      || !isRecord(value.artifacts)) {
      throw new Error(`desktop runtime: the LibGodot manifest ${source} is not a format 1 runtime manifest`)
    }
    const artifacts: Record<string, Artifact> = {}
    for (const [key, entry] of Object.entries(value.artifacts)) {
      const artifact = parseArtifact(entry)
      if (artifact === undefined) throw new Error(`desktop runtime: the LibGodot manifest ${source} lists an invalid ${key} archive`)
      artifacts[key] = artifact
    }
    return { version: value.version, godot: value.godot, artifacts }
  },
  async verify(directory, manifest, artifact, target) {
    let record: unknown
    try {
      record = JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))
    } catch (error) {
      throw new Error('desktop runtime: the LibGodot archive has no readable runtime.json', { cause: error })
    }
    if (!isRecord(record) || record.format !== 1 || record.version !== manifest.version || record.godot !== manifest.godot
      || record.platform !== target.platform || record.arch !== target.arch
      || record.runner !== artifact.runner || record.library !== artifact.library || !isRecord(record.sha256)) {
      throw new Error(`desktop runtime: the LibGodot archive's runtime.json does not describe ${manifest.version} for ${target.platform}-${target.arch}`)
    }
    for (const name of [artifact.runner, artifact.library]) {
      if (record.sha256[name] !== await fileSha256(join(directory, name))) {
        throw new Error(`desktop runtime: LibGodot ${name} does not match the SHA-256 its runtime.json lists`)
      }
    }
    return [artifact.runner]
  },
  describe: manifest => `LibGodot ${manifest.version} (Godot ${manifest.godot})`,
}

/**
 * Put the LibGodot runtime of a platform into a tree's Godot plugin package.
 * @param root - Tree whose `node_modules` holds the Godot plugin package.
 * @param target - Platform and architecture of the runtime.
 * @param env - Environment that selects the runtime source.
 * @returns The runtime in the package, or undefined when the manifest has no build for the target.
 * @throws When the manifest cannot be read, the tree has no Godot plugin package, or the archive or its files fail
 * verification.
 */
export async function stageLibGodotRuntime(
  root: string, target: RuntimeTarget, env: NodeJS.ProcessEnv = process.env,
): Promise<ShippedRuntime | undefined> {
  return await placeRuntimeArchive(LIBGODOT, root, target, env)
}

/**
 * List what keeps the pinned LibGodot release from installing on the platforms that the Desktop app is released for: a
 * release that is missing or still a draft, a manifest with another SHA-256 than the pin, a platform without a build, and
 * an archive or a file in it that differs from what the manifest lists.
 * @param env - Environment that selects another runtime source than the pinned release, as for {@link stageLibGodotRuntime}.
 * @returns Problems, empty when the runtime downloads and unpacks as pinned for every one of those platforms.
 */
export async function libGodotReleaseProblems(env: NodeJS.ProcessEnv = {}): Promise<string[]> {
  const tree = await mkdtemp(join(tmpdir(), 'wasdengine-libgodot-release-'))
  const problems = new Set<string>()
  try {
    const plugin = join(tree, 'node_modules', ...LIBGODOT_RUNTIME.packageName.split('/'))
    await mkdir(plugin, { recursive: true })
    await writeFile(join(plugin, 'package.json'), '{}\n')
    for (const target of RELEASE_TARGETS) {
      try {
        const staged = await stageLibGodotRuntime(tree, target, env)
        if (staged === undefined) problems.add(`desktop runtime: the LibGodot release has no ${target.platform}-${target.arch} build`)
      } catch (error) {
        problems.add((error as Error).message)
      }
    }
  } finally {
    await rm(tree, { recursive: true, force: true })
  }
  return [...problems]
}
