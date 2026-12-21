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

/** Version string that the pinned commit's `sculta --version` prints after `sculta `. */
export const SCULTA_UPSTREAM_VERSION = '0.4.8-dev'

/** Runtime version: the upstream version plus the revision of this fork's build; the release is tagged `sculta-<version>`. */
export const SCULTA_RUNTIME_VERSION = '0.4.8-dev-wasd.1'

/** Release manifest URL of {@link SCULTA_RUNTIME_VERSION} on this repository's GitHub releases. */
export const SCULTA_MANIFEST_URL = `https://github.com/ninkld804-dev/makehuman/releases/download/sculta-${SCULTA_RUNTIME_VERSION}/manifest.json`
