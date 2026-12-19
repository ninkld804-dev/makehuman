/**
 * WASD Engine: the update provider of a feed on github.com, as the GitHub releases feed of
 * `WASDENGINE_DESKTOP_BRAND.releaseRepository` is. `DesktopUpdateProvider` sends a feed the app's version, update
 * channel, platform, and architecture and electron-updater's persistent `.updaterId` in headers of each feed request,
 * and electron-updater itself sends that id as `x-user-staging-id`. GitHub uses none of them, so
 * `installDesktopUpdateProvider` (`updates/electron-updater/provider.ts`) gives such a feed {@link GitHubFeedProvider},
 * whose feed requests carry neither.
 */
import type { OutgoingHttpHeaders } from 'node:http'
import type { AppUpdater } from 'electron-updater'
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider.js'
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider.js'

/** The header in which electron-updater sends its persistent `.updaterId` with each feed request. */
const STAGING_ID_HEADER = 'x-user-staging-id'

/**
 * Whether a generic feed is on github.com.
 * @param configuration - the feed's configuration from `app-update.yml`.
 * @returns true for an HTTPS feed URL whose host is github.com.
 */
export function isGitHubUpdateFeed(configuration: { readonly url: string }): boolean {
  if (!URL.canParse(configuration.url)) return false
  const url = new URL(configuration.url)
  return url.protocol === 'https:' && url.hostname === 'github.com'
}

/**
 * electron-updater's generic provider, without the `.updaterId` that electron-updater adds to each feed request, and
 * with the feed's `useMultipleRangeRequest`: `AppUpdater`'s runtime options always ask for multi-range requests
 * (electron-updater applies the feed's setting only in its own provider factory), and GitHub answers them with HTTP 501,
 * so every differential download would fall back to the whole installer.
 */
export class GitHubFeedProvider extends GenericProvider {
  constructor(
    configuration: ConstructorParameters<typeof GenericProvider>[0],
    updater: AppUpdater,
    runtimeOptions: ProviderRuntimeOptions,
  ) {
    super(configuration, updater, {
      ...runtimeOptions,
      isUseMultipleRangeRequest: configuration.useMultipleRangeRequest !== false,
    })
  }

  override setRequestHeaders(value: OutgoingHttpHeaders | null): void {
    super.setRequestHeaders(value === null
      ? null
      : Object.fromEntries(Object.entries(value).filter(([name]) => name.toLowerCase() !== STAGING_ID_HEADER)))
  }
}
