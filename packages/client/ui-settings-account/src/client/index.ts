/** Account settings registration and reconnecting Remote subscription. */
import type {} from '@deepseek-ai/dsh-client-product-analytics/client'
import type { TranscriptViewMode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { AccountAutoRechargeChange, AccountUpdate, AccountDetails } from '@deepseek-ai/dsh-deepseek-account/types'
import type { OnboardingChange } from './onboarding-contract.ts'
import type { PlatformBridge } from './PlatformOverlay.tsx'
import { ContactConfig, CONTACT_CONFIG_GLOBAL } from '../contact-config.ts'
import { contactUrl } from './contact-url.ts'
import { authorizeUrlWithTheme } from './authorize-url.ts'
import { BrowserLogin } from './browser-login.ts'
import { AccountOnboarding } from './AccountOnboarding.tsx'
import { AccountPlatformHost, type AccountPlatformHostInjected } from './AccountPlatformHost.tsx'
import { AccountMenu } from './AccountMenu.tsx'
import { AccountNotices } from './AccountNotices.tsx'
import { createPlatformPages, type PlatformPages } from './platform-pages.ts'
import { AccountSection, type AccountSnapshot, type AccountSectionInjected } from './AccountSection.tsx'
import { accountClientMetadata } from './client-metadata.ts'
import { en, ja, es, fr, de, ru, pt, zh, type AccountKey } from './locales.ts'
import { brandAccountDictionaries, type WasdengineAccountKey } from './wasdengine-copy.ts'
import {
  AGENT_LOGOS_SLOT, AGENTS_STEP_SLOT, WasdengineDesktopOnboardingEntry, type WasdengineDesktopOnboardingInjected,
} from './wasdengine-onboarding-agents.tsx'
import { AREAS_STEP_SLOT } from './wasdengine-onboarding-areas.ts'
import { ENGINES_STEP_SLOT } from './wasdengine-onboarding-engines.ts'
import {
  usageUsedUp, WasdengineQuotaHandoff, WasdengineUsageStatus, WasdengineUsageTile,
  type WasdengineQuotaHandoffInjected, type WasdengineUsageTileInjected,
} from './wasdengine-usage-tile.tsx'
import { wasdengineSidebarProOffer, wasdengineSidebarUsage, wasdengineUsageReads } from './wasdengine-sidebar-usage.ts'
import { wasdengineFirstRunOffer } from './wasdengine-first-run-offer.tsx'
import { proOfferLabel, proOfferTerms } from './wasdengine-pro-offer-copy.ts'
import { DESKTOP_ONBOARDING_NAMESPACE, type OnboardingSettings } from '../onboarding-settings.ts'
import { DesktopOnboardingController } from './onboarding-state.ts'
import { readOnboardingApiKeyPresence } from './onboarding-credentials.ts'
import { refreshAfterReturn } from './account-refresh.ts'
import { AccountAvatarLoader } from './account-avatar.ts'
export type { AccountSectionInjected, AccountSectionProps } from './AccountSection.tsx'
export type { AccountMenuProps } from './AccountMenu.tsx'
export type { AccountSnapshot } from './AccountSection.tsx'
export type { AccountKey } from './locales.ts'
export type { OnboardingAgentsClassNames, OnboardingAgentsOwner } from './wasdengine-onboarding-agents.tsx'
export type { OnboardingAreasClassNames, OnboardingAreasOwner } from './wasdengine-onboarding-areas.ts'
export type { OnboardingEnginesClassNames, OnboardingEnginesOwner } from './wasdengine-onboarding-engines.ts'
export type { OnboardingWelcomeArtOwner } from './wasdengine-onboarding-welcome-art.tsx'
// WASD Engine: other plugins read and change the introduction's workflow choice through the form of this plugin's Loader
// entry, `ui-settings-account`.
export type { OnboardingSettings, OnboardingWorkflow } from '../onboarding-settings.ts'
export type { AccountUi, AccountUiState, AccountNotificationsOwnerProps } from './account-ui.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { 'settings.account': AccountKey | WasdengineAccountKey }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Cross-plugin entry to the account sign-in dialog; present while this Peer may watch the account. */
    accountSignIn: {
      /** Show the sign-in dialog and start a browser attempt; call it from the user's click so the tab can preopen. */
      open(): void
    }
  }
}

/** Services required by account settings; `uiResponsive` owns the desktop introduction's `useMediaQuery` prop. */
export const inject = [
  'slots', 'locale', 'remote', 'remote.account', 'remote.models', 'theme', 'configForms', 'remoteAccess', 'uiResponsive',
]
/** Register account UI in Desktop and plain Web clients. @param ctx - client plugin context. */
export function apply(ctx: Context): void {
  const desktop = 'dshDesktop' in globalThis
  ctx.effect(() => ctx.locale.register('settings.account', brandAccountDictionaries({ en, zh, ja, es, fr, de, ru, pt })), 'account: dictionaries')
  const t = ctx.locale.bind('settings.account')
  const page = globalThis as Partial<Record<typeof CONTACT_CONFIG_GLOBAL, unknown>>
  const config = ContactConfig(page[CONTACT_CONFIG_GLOBAL] ?? {})
  let snapshot: AccountSnapshot = {
    view: undefined, details: undefined, avatar: undefined, failed: false, loginVisible: false, desktopOnboardingVisible: desktop,
  }
  // Desktop main opens the authorization page natively; a plain browser opens it in a tab it owns.
  const browser = new BrowserLogin(url => authorizeUrlWithTheme(url, ctx.theme.getTheme().active.colorScheme))
  ctx.effect(() => () => { browser.dispose() }, 'account: pending browser window')
  const listeners = new Set<() => void>()
  const publish = (value: AccountSnapshot) => { snapshot = value; for (const listener of listeners) listener() }
  const avatar = new AccountAvatarLoader((value) => { publish({ ...snapshot, avatar: value }) })
  ctx.effect(() => () => { avatar.dispose() }, 'account: profile picture lifetime')
  /** @param locale - requested language. @returns client metadata with the current timezone. */
  const client = (locale: string) => accountClientMetadata(locale, process.env.DSH_CLIENT_VERSION)
  ctx.provide('accountUi', {
    getSnapshot: () => snapshot, clientMetadata: client,
    // WASD Engine: other plugins hold back what needs AI usage while the account has none left and buys no more.
    usedUp: {
      getSnapshot: () => usageUsedUp(snapshot),
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
  })
  let revision = 0
  let refreshing: Promise<void> | undefined
  const refresh = (): Promise<void> => {
    if (snapshot.view?.status !== 'credential-stored') return Promise.resolve()
    if (refreshing !== undefined) return refreshing
    const generation = revision
    const read = async <K extends keyof AccountDetails>(field: K,
      query: () => Promise<AccountDetails[K] | null>) => {
      let value: AccountDetails[K] | null
      try { value = await query() }
      catch { value = { status: 'failed' } }
      if (value?.status === 'failed') console.error('[deepseek-account] account read failed', { field })
      if (generation === revision && value !== null) publish({ ...snapshot, details: { ...snapshot.details, [field]: value } })
    }
    const request = Promise.all([
      read('profile', async () => {
        const result = await ctx.remote.account.getProfile(client(ctx.locale.getSnapshot().active))
        if (!result.ok) throw new Error('account profile failed')
        if (generation === revision && result.value?.status === 'ready') avatar.setUrl(result.value.value.avatarUrl)
        return result.value
      }),
      read('balance', async () => {
        const result = await ctx.remote.account.getBalance(client(ctx.locale.getSnapshot().active))
        if (!result.ok) throw new Error('account balance failed')
        return result.value
      }),
    ]).then(() => undefined)
    refreshing = request
    void request.finally(() => { if (refreshing === request) refreshing = undefined })
    return request
  }
  ctx.effect(() => () => { revision++ }, 'account: details request lifetime')
  // The account stream, and the reads it starts, follow access to this host's account state.
  ctx.remoteAccess.whenAccess('account/watch', function* () {
    const stream = ctx.remote.$stream<AccountUpdate>({
      name: 'account', open: signal => ctx.remote.account.watch(signal), ended: () => new Error('account stream ended'),
      carrierFailed: () => {
        publish({ ...snapshot, failed: true })
        ctx.emit('account-ui/change', snapshot, true)
      },
    })
    let accountGeneration = 0
    // Read across closures: the disposer ends this grant while the frame loop awaits.
    const grant = { ended: false }
    // Revocation clears shared account state before another access grant can start.
    yield () => {
      grant.ended = true
      revision++
      refreshing = undefined
      avatar.reset()
      browser.dispose()
      const { loginFailed: _loginFailed, ...current } = snapshot
      publish({ ...current, view: undefined, details: undefined, avatar: undefined, failed: false, loginVisible: false })
      ctx.emit('account-ui/change', snapshot, true)
      return stream.dispose()
    }
    void (async () => {
      for await (const frame of stream) {
        // A frame the stream delivered before the revocation is not this grant's to apply.
        if (grant.ended) return
        const credentialsChanged = frame.value.type === 'credentials-changed'
        const view = frame.value.state
        const generationChanged = frame.generation !== accountGeneration
        const reset = credentialsChanged || generationChanged || snapshot.view?.status !== view.status || snapshot.failed
        accountGeneration = frame.generation
        revision++
        refreshing = undefined
        avatar.reset()
        const initialize = view.status === 'credential-stored' && view.attempt?.phase === 'succeeded'
          && snapshot.view?.attempt?.phase !== 'succeeded'
        publish({ ...snapshot, view, details: undefined, avatar: undefined, failed: false })
        browser.update(view)
        frame.accept()
        ctx.emit('account-ui/change', snapshot, reset)
        if (initialize) void (async () => {
          try {
            const initialized = await ctx.remote.models.initializeDefaultModel()
            if (!initialized.ok) console.error('[deepseek-account] default model initialization failed', { reason: 'refused' })
          } catch (_error) {
            console.error('[deepseek-account] default model initialization failed', { reason: 'disconnected' })
          }
        })()
        void refresh()
      }
    })().catch(() => {
      if (!grant.ended) {
        publish({ ...snapshot, failed: true })
        ctx.emit('account-ui/change', snapshot, true)
      }
    })
  })
  const nativePlatform = (globalThis as typeof globalThis & { dshPlatform?: PlatformBridge }).dshPlatform
  // One request channel for the single native Platform view. It always exists
  // so every entry can observe whether a page is showing; only a native bridge
  // lets an entry request one.
  const platformPages = createPlatformPages()
  ctx.effect(() => () => { platformPages.dispose() }, 'account: platform page request')
  // Extensions share explicit refreshes; profile and wallet reads remain coalesced.
  const refreshAccount = async (): Promise<void> => {
    avatar.retry()
    await Promise.all([refresh(), ctx.parallel('account-ui/refresh')])
  }
  /**
   * Narrow the shared channel to one surface's post-return read: only a viewer
   * returning from top-up re-reads, so a superseded page or a plugin teardown
   * never triggers account work.
   * @param reRead - that surface's read after a returned top-up page.
   * @returns the opener that surface injects.
   */
  const platformPageOpener = (reRead: () => Promise<void>): PlatformPages['open'] =>
    (page, onClose) => platformPages.open(page, (reason) => {
      onClose(reason)
      if (reason === 'returned' && page === 'top-up') void refreshAfterReturn(refreshing, reRead)
    })
  // WASD Engine: the auto recharge switch of the AI usage row and of the out-of-usage tile; the balance read then reports
  // the new state.
  const setAutoRecharge = async (enabled: boolean): Promise<AccountAutoRechargeChange | null> => {
    const result = await ctx.remote.account.setAutoRecharge(enabled, client(ctx.locale.getSnapshot().active))
    if (!result.ok) throw new Error('account auto recharge failed')
    if (result.value !== null) await refreshAfterReturn(refreshing, refresh)
    return result.value
  }
  const operations: AccountSectionInjected = {
    avatarFailed: (value) => { avatar.failed(value) },
    apiKeyEntry: config.apiKeyEntry,
    signInRequired: config.signInRequired,
    usageLink: config.usageLink,
    subscribeSessionExpired: listener => ctx.remote.$on('deepseek-account/session-expired', listener),
    subscribeModelSignInRequired: listener => ctx.remote.$on('deepseek-account/model-sign-in-required', listener),
    ...nativePlatform === undefined ? {} : { openPlatformPage: platformPageOpener(refreshAccount) },
    refreshAccount,
    contactUs() {
      // Sample the account, build and environment before awaiting native information, so
      // a profile the read outlasts cannot replace the UID this click reported.
      const profile = snapshot.details?.profile
      const context = {
        uid: profile?.status === 'ready' ? profile.value.id : null,
        version: process.env.DSH_CLIENT_VERSION,
        width: window.screen.width, height: window.screen.height, pixelRatio: window.devicePixelRatio,
      }
      const openForm = (deviceInfo: string): void => {
        window.open(contactUrl(config, { ...context, deviceInfo }), '_blank', 'noopener,noreferrer')
      }
      const readDeviceInfo = (globalThis as typeof globalThis & {
        dshDesktop?: { deviceInfo?: () => Promise<string> }
      }).dshDesktop?.deviceInfo
      if (readDeviceInfo === undefined) {
        // A plain browser, or a Desktop bridge without the optional reader, reports the renderer user agent.
        openForm(navigator.userAgent)
        return
      }
      void (async () => {
        let deviceInfo = ''
        try { deviceInfo = await readDeviceInfo() }
        catch (_error) {
          // Native information is optional; the questionnaire opens without it.
        }
        openForm(deviceInfo)
      })()
    },
    showLogin(visible) { publish({ ...snapshot, loginVisible: visible }) },
    setOnboarding(active) { publish({ ...snapshot, onboarding: active }) },
    hooks: {
      account: {
        getSnapshot: () => snapshot,
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      },
    },
    async start() {
      publish({ ...snapshot, loginVisible: true, loginFailed: false })
      const transport = (globalThis as typeof globalThis & {
        __DSH_TRANSPORT__?: { streamBaseUrl?: string }
      }).__DSH_TRANSPORT__
      const request = async () => {
        const result = await ctx.remote.account.startSignIn(client(ctx.locale.getSnapshot().active),
          desktop && transport?.streamBaseUrl !== undefined ? new URL(transport.streamBaseUrl).origin : window.location.origin,
          desktop ? 'desktop' : 'web')
        if (!result.ok) throw new Error('account start failed')
        return result.value
      }
      try {
        if (desktop) await request()
        else await browser.start(request, () => snapshot.view)
      } catch (error) {
        publish({ ...snapshot, loginFailed: true })
        throw error
      }
    },
    setAutoRecharge,
    async cancel(id) { const result = await ctx.remote.account.cancelSignIn(id); if (!result.ok) throw new Error('account cancel failed') },
    async hasRunningAccountTasks() {
      const result = await ctx.remote.account.hasRunningAccountTasks()
      if (!result.ok) throw new Error('account task query failed')
      return result.value
    },
    async signOut() {
      const result = await ctx.remote.account.signOut(client(ctx.locale.getSnapshot().active))
      if (result.ok) return
      throw result.error
    },
  }
  if (desktop) {
    const controller = new DesktopOnboardingController(
      ctx.configForms.get<OnboardingSettings>(DESKTOP_ONBOARDING_NAMESPACE),
      ctx.configForms.get<{ transcriptView?: TranscriptViewMode | null; performanceUsage: 'compact' | 'detailed' }>('ui-chat'),
      enabled => ctx.configForms.developerTools.setEnabled(enabled),
      operations.hooks.account,
      readOnboardingApiKeyPresence,
      ctx.configForms.describe(),
    )
    ctx.effect(() => () => { controller.dispose() }, 'account: desktop onboarding lifetime')
    ctx.effect(() => {
      const refreshCredentials = () => { controller.invalidateCredentials() }
      const disposers = [
        ctx.remote.$on('credentials/reference-updated', refreshCredentials),
        ctx.remote.$on('llm/adapters-updated', refreshCredentials),
        ctx.configForms.describe().subscribe(refreshCredentials),
      ]
      return () => { for (const dispose of disposers) dispose() }
    }, 'account: desktop credential readiness')
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'desktop-onboarding', locale: 'settings.account',
      // WASD Engine: another plugin's setup of another agent, which the flow shows while one occupies the slot, the
      // agents' logos on the With another agent card, the welcome step's art, and the pages on each part of a game and
      // the choice of game engines after the welcome; a signed-out user signs in at the end of the introduction.
      children: {
        'settings.account.onboarding.agents': { kind: 'single', scope: 'root' },
        'settings.account.onboarding.agent-logos': { kind: 'single', scope: 'root' },
        'settings.account.onboarding.welcome-art': { kind: 'single', scope: 'root' },
        'settings.account.onboarding.areas': { kind: 'single', scope: 'root' },
        'settings.account.onboarding.engines': { kind: 'single', scope: 'root' },
      },
      inject: (): WasdengineDesktopOnboardingInjected => ({
        hooks: { account: operations.hooks.account, onboarding: controller.state },
        agentsStep: () => ctx.slots.entries(AGENTS_STEP_SLOT).length > 0,
        agentLogos: () => ctx.slots.entries(AGENT_LOGOS_SLOT).length > 0,
        areasStep: () => ctx.slots.entries(AREAS_STEP_SLOT).length > 0,
        enginesStep: () => ctx.slots.entries(ENGINES_STEP_SLOT).length > 0,
        start: operations.start, cancel: operations.cancel, showLogin: operations.showLogin,
        setVisible: (visible: boolean) => {
          if (snapshot.desktopOnboardingVisible !== visible) publish({ ...snapshot, desktopOnboardingVisible: visible })
        },
        // Onboarding's recharge return re-reads profile and balance only.
        ...nativePlatform === undefined ? {} : { openPlatformPage: platformPageOpener(refresh) },
        update: (change: OnboardingChange) => controller.update(change),
        complete: (reason: 'completed' | 'skipped') => controller.complete(reason),
        retry: () => controller.retry(),
        track: (name, attributes) => ctx.get('productAnalytics')?.track(name, attributes),
      }),
    }, WasdengineDesktopOnboardingEntry))
  }
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('settings.models.sign-in', () => ctx.slots.register({
    name: 'settings.models.sign-in', locale: 'settings.account', inject: () => operations,
  }, AccountOnboarding)))
  // WASD Engine: the out-of-usage tile speaks for the quota notice of an account whose service reports its allowance;
  // the handoff falls back to upstream's AccountQuotaNotice otherwise.
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('shell.quota-notice', () => ctx.slots.register({
    name: 'shell.quota-notice', locale: 'settings.account',
    select: owner => owner.code === 'ACCOUNT_QUOTA' ? owner : null,
    inject: (): WasdengineQuotaHandoffInjected => ({
      hooks: { account: operations.hooks.account, platformPage: platformPages },
      ...nativePlatform === undefined ? {} : { openPlatformPage: platformPageOpener(refreshAccount) },
      refreshAccount,
    }),
  }, WasdengineQuotaHandoff)))
  // WASD Engine: a turn the gateway refused because the account's AI usage is used up ends in the transcript with the
  // out-of-usage tile, in place of Chat's failure row and Failed status. A Free account's Pro offer has the sidebar's
  // words; the tile's auto recharge button switches it as Settings' switch does.
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('conversation.chat.turn-failure.row', () => ctx.slots.register({
    name: 'conversation.chat.turn-failure.row', locale: 'settings.account',
    select: owner => owner.code === 'ACCOUNT_QUOTA' ? owner : null,
    inject: (): WasdengineUsageTileInjected => ({
      hooks: { account: operations.hooks.account },
      ...nativePlatform === undefined ? {} : { openPlatformPage: platformPageOpener(refreshAccount) },
      refreshAccount,
      setAutoRecharge,
      offerOf: ({ proOffer }, t) => proOffer === undefined ? undefined : {
        label: proOfferLabel(proOffer, t), terms: proOfferTerms(proOffer, t), url: proOffer.url,
      },
    }),
  }, WasdengineUsageTile)))
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('conversation.chat.turn-failure.status', () => ctx.slots.register({
    name: 'conversation.chat.turn-failure.status', locale: 'settings.account',
    select: owner => owner.code === 'ACCOUNT_QUOTA' ? owner : null,
  }, WasdengineUsageStatus)))
  if (nativePlatform !== undefined) {
    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay', id: 'account.platform-page', locale: 'settings.account',
      inject: (): AccountPlatformHostInjected => ({
        platform: nativePlatform, hooks: { page: platformPages },
        closePage: platformPages.close,
      }),
    }, AccountPlatformHost))
  }
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('settings.launcher', () => ctx.slots.register({
    name: 'settings.launcher', locale: 'settings.account', inject: () => operations,
  }, AccountMenu)))
  // WASD Engine: the Pro offer and the AI usage row above the account launcher, and the balance reads that keep them current.
  ctx.remoteAccess.whenAccess('account/watch', () => wasdengineSidebarUsage(ctx, operations.hooks.account))
  ctx.remoteAccess.whenAccess('account/watch', () => wasdengineSidebarProOffer(ctx, operations.hooks.account))
  ctx.remoteAccess.whenAccess('account/watch', () => wasdengineUsageReads(ctx, refresh))
  // WASD Engine: the Pro offer of a Free account the first time its game runs.
  ctx.remoteAccess.whenAccess('account/watch', () => wasdengineFirstRunOffer(ctx, operations.hooks.account))
  ctx.remoteAccess.whenAccess('account/watch', () => {
    const withdraw = ctx.reflect.provide('accountSignIn', { open: () => { void operations.start().catch((_shownInDialog: unknown) => {
      // start() already published loginFailed, which the sign-in dialog renders for this attempt.
    }) } })
    return () => { void withdraw() }
  })
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('settings.notice', () => ctx.slots.register({
    name: 'settings.notice', inject: () => operations,
    children: { 'settings.launcher.notifications': { kind: 'single', scope: 'root' } },
  }, AccountNotices)))
  ctx.remoteAccess.whenAccess('account/watch', () => ctx.slots.inject('settings.section', () => {
    let unregister: (() => void) | undefined
    const update = () => {
      if (snapshot.view?.status === 'credential-stored') {
        unregister ??= ctx.slots.register({
          name: 'settings.section', id: 'account', order: -10, label: () => t('nav'),
          locale: 'settings.account', inject: () => operations,
        }, AccountSection)
      } else {
        unregister?.()
        unregister = undefined
      }
    }
    listeners.add(update)
    update()
    return () => { listeners.delete(update); unregister?.() }
  }))
}
