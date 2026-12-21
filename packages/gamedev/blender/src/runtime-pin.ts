/**
 * The pinned Blender runtime release and the rules for the sources that the runtime downloads from. This module imports
 * nothing, so `apps/desktop/scripts/wasdengine-blender.ts`, which `.github/workflows/wasd-desktop-windows.yml` loads with
 * plain Node, and the plugin's `Config` defaults read the same constants.
 * @module @deepseek-ai/dsh-blender/src/runtime-pin
 */

/** Version, manifest, and manifest SHA-256 of the runtime release that `wasdengine/blender/build.sh` builds by default. */
export const BLENDER_RUNTIME_PIN = {
  version: '5.3.1-wasd.1',
  manifestUrl: 'https://github.com/WASDEngine/WASD-Engine/releases/download/blender-5.3.1-wasd.1/manifest.json',
  manifestSha256: '217e91216fe01908fda4f6b359b7a3f5c48ce73b412f6e60cb1b300137bc37b7',
} as const

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

/**
 * Why a URL is no download source: it is not an absolute https URL, or an http URL of this computer, or it carries a user
 * name or password. The check reads the parsed host, so `http://127.0.0.1:80@evil.test/` is refused.
 * @param url - the URL.
 * @returns the reason, or undefined for a source.
 */
export function downloadSourceProblem(url: string): string | undefined {
  if (!URL.canParse(url)) return `${url} is not an absolute URL`
  const parsed = new URL(url)
  if (parsed.username !== '' || parsed.password !== '') return `${url} carries a user name or password`
  if (parsed.protocol === 'https:') return undefined
  if (parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)) return undefined
  return `${url} is not an https URL, or an http URL of this computer`
}

/**
 * Why a manifest URL and its pin cannot be used: the URL is no download source, the SHA-256 is not 64 lowercase hex
 * digits, or it is empty for a URL that is not on this computer, since an unpinned manifest would let its server choose
 * the archive.
 * @param url - the manifest URL.
 * @param sha256 - the pinned SHA-256, empty for none.
 * @returns the reason, or undefined when both are usable.
 */
export function manifestSourceProblem(url: string, sha256: string): string | undefined {
  const problem = downloadSourceProblem(url)
  if (problem !== undefined) return problem
  if (sha256 !== '' && !/^[0-9a-f]{64}$/u.test(sha256)) return 'the manifest SHA-256 must be 64 lowercase hexadecimal digits'
  if (sha256 === '' && new URL(url).protocol !== 'http:') return 'the manifest SHA-256 must be set for a manifest that is not on this computer'
  return undefined
}
