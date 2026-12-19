/**
 * WASD Engine's AI usage row at the sidebar foot (fork-owned; `wasdengine/FORK.md` lists the fork changes): while the
 * account service reports the allowance, the last footer row, right above the account row, shows how much of the
 * plan's monthly AI usage is left, in Settings › Account's words: a gauge of the exact share left, the whole percent
 * left, and the day the usage refreshes, or that a Free account's credits do not, or on the Unlimited tier an infinity
 * sign, Unlimited, and that the account has no monthly limit. It names no dollar amount. The row links the website's
 * account page, which shows the same usage with the plan; the Desktop app's window-open handler opens it in the default
 * browser, and the Web UI in a new tab. In the collapsed rail the row is the visual alone, with the words in its
 * tooltip.
 */
import { IconSparkleMedium, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
// Type-only: the sidebar's slot declarations, `sidebar.footer.action` among them.
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { AccountAllowance } from '@deepseek-ai/dsh-deepseek-account/types'
import type { AccountSnapshot } from './AccountSection.tsx'
import { allowancePercent, refreshLabel } from './wasdengine-allowance.tsx'
import css from './wasdengine-usage-row.module.css'

/** The account stream the row reads, from the account settings plugin's own snapshot. */
export interface WasdengineUsageRowInjected {
  hooks: { account: HostObservable<AccountSnapshot> }
}

/** Props of {@link WasdengineUsageRow}: the sidebar foot's column state, the account stream, and the account copy. */
export type WasdengineUsageRowProps =
  PropsRuntime<'sidebar.footer.action'> & PropsLocale<'settings.account'> & InjectFace<WasdengineUsageRowInjected>

/**
 * The allowance the row shows: the last balance read's, while an account is signed in; absent while signed out, while
 * the balance loads, after a failed read, and when the service reports no allowance. The reference stays the same until
 * another read lands.
 * @param snapshot - the account stream's snapshot.
 * @returns the allowance, or undefined.
 */
function signedInAllowance(snapshot: AccountSnapshot): AccountAllowance | undefined {
  const balance = snapshot.details?.balance
  return snapshot.view?.status === 'credential-stored' && balance?.status === 'ready' ? balance.allowance : undefined
}

/**
 * The website's account page, which shows the plan and its AI usage: `/account` on the account service's origin, which
 * the Host derives its usage link from.
 * @param usageUrl - the Host's usage link.
 * @returns the account page's address.
 */
export function accountPageUrl(usageUrl: string): string {
  return new URL('/account', usageUrl).href
}

/** Edge of the row's visual in pixels, in the wide column and the rail: the account row's avatar's. */
const VISUAL_SIZE = 24

/** Width of the gauge's ring in pixels. */
const RING_WIDTH = 2

/** Edge of the sparkle inside the gauge in pixels. */
const SPARKLE_SIZE = 12

/** The infinity sign of the Unlimited tier's badge, 13px wide and 6px tall about the badge's center. */
const INFINITY_PATH = 'M12 12C10.8 10 9.6 9 8.3 9 6.6 9 5.5 10.3 5.5 12s1.1 3 2.8 3c1.3 0 2.5-1 3.7-3 1.2-2 2.4-3 3.7-3 1.7 0 '
  + '2.8 1.3 2.8 3s-1.1 3-2.8 3c-1.3 0-2.5-1-3.7-3Z'

/**
 * The row's visual: a disc in the account row's avatar's 24px circle, so the two rows share an axis, tinted with the
 * brand mark's purple. On a metered plan it is a gauge of the share of the AI usage left, a ring around the AI sparkle
 * that starts at the top and runs clockwise over a neutral track; once nothing is left, the disc, the track, and the
 * sparkle turn amber. On the Unlimited tier it is an infinity sign with no ring, since a full gauge would suggest a
 * limit.
 * @param props.allowance - what the account service reported.
 * @returns the decorative visual.
 */
function UsageVisual({ allowance }: { readonly allowance: AccountAllowance }) {
  const center = VISUAL_SIZE / 2
  const unlimited = allowance.unlimited === true
  const share = allowance.remainingShare
  const radius = center - RING_WIDTH / 2
  return (
    <span className={css.visual} aria-hidden="true" data-unlimited={unlimited ? '' : undefined}
      data-empty={!unlimited && share === 0 ? '' : undefined}>
      <svg width={VISUAL_SIZE} height={VISUAL_SIZE} viewBox={`0 0 ${VISUAL_SIZE} ${VISUAL_SIZE}`}>
        <circle className={css.disc} cx={center} cy={center} r={unlimited ? center : radius - RING_WIDTH / 2} />
        {unlimited
          ? <path className={css.infinity} d={INFINITY_PATH} />
          : <>
            <circle className={css.track} cx={center} cy={center} r={radius} />
            {share > 0 && <circle className={css.arc} cx={center} cy={center} r={radius} pathLength={100}
              strokeDasharray={`${share * 100} 100`} transform={`rotate(-90 ${center} ${center})`} />}
          </>}
      </svg>
      {!unlimited && <IconSparkleMedium size={SPARKLE_SIZE} />}
    </span>
  )
}

/**
 * Render the AI usage row: in the wide sidebar the gauge, "AI usage left" with the percent, and the refresh day under
 * them, or on the Unlimited tier the infinity sign, Unlimited, and that there is no monthly limit; in the rail the
 * visual alone. Nothing renders until a balance read reports the allowance.
 * @param props - composed slot props.
 * @returns the link to the account page, or null.
 */
export function WasdengineUsageRow({ wide, useAccount, t }: WasdengineUsageRowProps) {
  const allowance = useAccount(signedInAllowance)
  const usageUrl = useAccount(snapshot => snapshot.view?.links.usageUrl)
  if (allowance === undefined || usageUrl === undefined) return null
  const unlimited = allowance.unlimited === true
  const percent = allowancePercent(allowance, t)
  const refresh = unlimited ? t('allowanceNoLimit') : refreshLabel(allowance.refreshesAt, t)
  const summary = t('usageRowSummary', { percent, refresh })
  return (
    <Tooltip label={wide ? t('usageRowOpen') : summary} delayMs={500}>
      <a className={css.link} data-collapsed={!wide} href={accountPageUrl(usageUrl)} target="_blank"
        rel="noopener noreferrer" aria-label={summary}>
        <UsageVisual allowance={allowance} />
        {wide && (
          <span className={css.text}>
            <span className={css.header}>
              <span className={css.label}>{unlimited ? percent : t('balance')}</span>
              {!unlimited && <span className={css.value}>{percent}</span>}
            </span>
            <span className={css.refresh}>{refresh}</span>
          </span>
        )}
      </a>
    </Tooltip>
  )
}
