/**
 * What the plugin pins about the Sculta runtime that it downloads on first use. The executables are built from the
 * pinned upstream commit by `.github/workflows/wasd-sculta-runtime.yml` and published, with their SHA-256, in the
 * release manifest of the runtime version.
 * @module @deepseek-ai/dsh-sculta/src/pin
 */

/**
 * Upstream commit of https://github.com/wrong-nebula/sculta (GPL-3.0-or-later) that the runtime is built from: the
 * first commit after tag v0.4.7 that has `sculta convert` and its 20 formats, which the export tools need. The release
 * manifest must name this commit, or the install fails.
 */
export const SCULTA_UPSTREAM_COMMIT = '729f70ed2d481e4f271a4d2ef160ddcc878a7669'

/** Version that `sculta --version` prints after `sculta ` for the pinned commit; the manifest must name it. */
export const SCULTA_UPSTREAM_VERSION = '0.4.8-dev'

/** Runtime version: the upstream version plus the revision of this fork's build; the release is tagged `sculta-<version>`. */
export const SCULTA_RUNTIME_VERSION = '0.4.8-dev-wasd.1'

/** Release manifest URL of {@link SCULTA_RUNTIME_VERSION} on this repository's GitHub releases. */
export const SCULTA_MANIFEST_URL = `https://github.com/ninkld804-dev/makehuman/releases/download/sculta-${SCULTA_RUNTIME_VERSION}/manifest.json`

/**
 * SHA-256 of the executable of each `<platform>-<arch>`, which the runtime compares with the downloaded file and with the
 * installed file before every run. A manifest supplies only the URL and size of a file with this digest, so a manifest
 * from another server cannot change what runs. `null` marks a platform whose build has not been published yet: the
 * tools fail with `SCULTA_PLATFORM_UNAVAILABLE` there, and nothing unpinned runs. Fill each digest from the workflow
 * run's job summary and `manifest.json` when the runtime release is published.
 */
export const SCULTA_BINARY_SHA256: Readonly<Record<string, string | null>> = {
  'linux-x64': 'df742c3bf8257d358d416ca03651fe1e31830fb5899a7485c3dd62e0192e68fb',
  'darwin-arm64': null,
  'win32-x64': null,
}
