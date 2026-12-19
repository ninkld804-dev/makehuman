/**
 * Ship the WASD Engine Git runtime with the Desktop app (fork-owned; `wasdengine/FORK.md` lists the fork changes).
 * `stageGitRuntime` puts the runtime of the packaged platform into `@deepseek-ai/dsh-git-runtime`'s
 * `runtime/<platform>-<arch>/` folder, where project history finds Git through that package, and `applyWasdengineGit`
 * in `wasdengine-builder-config.mjs` keeps that folder outside `app.asar`. On macOS, the `sign:dsh-native` step then
 * signs Git's programs with the other Mach-O files of the tree.
 *
 * The runtime comes from the release manifest that `.github/workflows/wasd-git.yml` publishes, or from a
 * `wasdengine/git/build.sh --out` folder. The archive must match the manifest's size and SHA-256, and its
 * `runtime.json` must name the manifest's runtime and Git versions and the packaged platform and architecture, name an
 * executable that the archive holds, and list every unpacked file, and only those, with its SHA-256.
 *
 * `prepare-dsh.ts` runs this staging, and `WASDENGINE_PINNED_RUNTIMES` lists {@link GIT_RUNTIME}, once the first release
 * is published and {@link GIT_RUNTIME} names the SHA-256 of its manifest (`wasdengine/git/BUILD.md`, Release).
 *
 * Environment: `WASD_GIT_DIR` names a local folder holding `manifest.json` and its archives; `WASD_GIT_MANIFEST_URL`
 * replaces the default manifest; `WASD_GIT_BUNDLE=0` packages without Git.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  isRecord, parseRuntimeArchive, stageRuntimeArchive, verifyListedFiles, type PinnedRuntime, type RuntimeArchive, type RuntimeTarget,
  type ShippedRuntime, type ShippedRuntimeKind,
} from './wasdengine-runtime-archive.ts'

/**
 * The Git runtime that the Desktop app ships, at the version that `wasdengine/git/build.sh` builds by default. Its
 * `manifestSha256` stays empty until `.github/workflows/wasd-git.yml` publishes that version's release, whose
 * `manifest.json` digest it then takes.
 */
export const GIT_RUNTIME: PinnedRuntime = {
  label: 'Git', environmentPrefix: 'WASD_GIT', packageName: '@deepseek-ai/dsh-git-runtime', folder: 'runtime', version: '2.56.1-wasd.1',
  manifestSha256: '',
}

/** Manifest of the Git runtime release that `wasdengine/git/build.sh` builds by default. */
export const GIT_MANIFEST_URL = `https://github.com/WASDEngine/WASD-Engine/releases/download/git-${GIT_RUNTIME.version}/manifest.json`

/** A format 1 Git runtime manifest, as `wasdengine/git/runtime.py` writes it. */
interface Manifest {
  readonly version: string
  readonly git: string
  readonly artifacts: Readonly<Record<string, RuntimeArchive>>
}

/** Folders of the macOS runtime whose files Git starts as programs: `git` and its transports, and its own programs. */
const PROGRAM_FILE = /^(?:bin|libexec\/git-core)\/[^/]+$/u

const GIT: ShippedRuntimeKind<RuntimeArchive, Manifest> = {
  ...GIT_RUNTIME,
  manifestUrl: GIT_MANIFEST_URL,
  remedy: 'Publish the runtime with .github/workflows/wasd-git.yml, set WASD_GIT_DIR to a wasdengine/git/build.sh --out folder, '
    + 'or set WASD_GIT_BUNDLE=0 to package without Git.',
  parseManifest(value, source) {
    if (!isRecord(value) || value.format !== 1 || typeof value.version !== 'string' || typeof value.git !== 'string' || !isRecord(value.artifacts)) {
      throw new Error(`desktop runtime: the Git manifest ${source} is not a format 1 runtime manifest`)
    }
    const artifacts: Record<string, RuntimeArchive> = {}
    for (const [key, entry] of Object.entries(value.artifacts)) {
      const artifact = parseRuntimeArchive(entry)
      if (artifact === undefined) throw new Error(`desktop runtime: the Git manifest ${source} lists an invalid ${key} archive`)
      artifacts[key] = artifact
    }
    return { version: value.version, git: value.git, artifacts }
  },
  async verify(directory, manifest, _artifact, target) {
    let record: unknown
    try {
      record = JSON.parse(await readFile(join(directory, 'runtime.json'), 'utf8'))
    } catch (error) {
      throw new Error('desktop runtime: the Git archive has no readable runtime.json', { cause: error })
    }
    const key = `${target.platform}-${target.arch}`
    if (!isRecord(record) || record.format !== 1 || record.version !== manifest.version || record.git !== manifest.git
      || record.platform !== target.platform || record.arch !== target.arch || !isRecord(record.sha256) || typeof record.executable !== 'string') {
      throw new Error(`desktop runtime: the Git archive's runtime.json does not describe ${manifest.version} for ${key}`)
    }
    const files = await verifyListedFiles(directory, record.sha256, 'Git')
    const executable = record.executable
    if (!files.includes(executable)) {
      throw new Error(`desktop runtime: the Git archive's runtime.json names ${executable}, which it does not hold`)
    }
    return files.filter(file => file === executable || PROGRAM_FILE.test(file))
  },
  describe: manifest => `Git runtime ${manifest.version} (Git ${manifest.git})`,
}

/**
 * Put the Git runtime of the packaged platform into the prepared dsh tree's `@deepseek-ai/dsh-git-runtime` package.
 * @param dshRoot - Prepared dsh tree, before signing and the runtime descriptor.
 * @param target - Packaged platform and architecture.
 * @param env - Environment that selects the runtime source.
 * @returns The shipped runtime, or undefined when `WASD_GIT_BUNDLE=0` or the manifest has no build for the target, in
 * which case project history uses a Git on the user's `PATH`.
 * @throws When the manifest cannot be read, the tree has no `@deepseek-ai/dsh-git-runtime` package, or the archive or
 * its files fail verification.
 */
export async function stageGitRuntime(
  dshRoot: string, target: RuntimeTarget, env: NodeJS.ProcessEnv = process.env,
): Promise<ShippedRuntime | undefined> {
  return await stageRuntimeArchive(GIT, dshRoot, target, env)
}
