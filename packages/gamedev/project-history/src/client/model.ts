/**
 * What the History UI shows of the Remote's views: a version's title, versions grouped by day, dates and times in the
 * user's language, the dot of a backup state, and the message of a failed request.
 */
import type { StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SyncView, VersionView } from '../types.ts'
import type { NS } from './locales.ts'

/** Translate one key of project history's copy. */
export type Translate = PropsLocale<typeof NS>['t']

/** What a request through the `projectHistory` Remote answered: its value, or the code and message of its failure. */
export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly paths?: readonly string[] }

/** One day of versions, newest first. */
export interface VersionDay {
  /** The day's local date, `YYYY-MM-DD`. */
  readonly key: string
  /** Today, Yesterday, or the date. */
  readonly title: string
  readonly versions: readonly VersionView[]
}

/** Milliseconds in a day. */
const DAY_MS = 86_400_000

/**
 * The local date of an instant, `YYYY-MM-DD`.
 * @param at - milliseconds since the epoch.
 * @returns the date in the computer's time zone.
 */
function dayKey(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/**
 * Group versions, newest first, by their local day.
 * @param versions - the versions, newest first.
 * @param now - the current time, which names Today and Yesterday.
 * @param t - project history's copy, whose `format.locale` writes the other dates.
 * @returns the days, newest first.
 */
export function versionDays(versions: readonly VersionView[], now: number, t: Translate): VersionDay[] {
  const today = dayKey(now)
  const yesterday = dayKey(now - DAY_MS)
  const days: { key: string; title: string; versions: VersionView[] }[] = []
  for (const version of versions) {
    const key = dayKey(version.createdAt)
    let day = days.at(-1)
    if (day?.key !== key) {
      let title = dateText(version.createdAt, t)
      if (key === today) title = t('day.today')
      else if (key === yesterday) title = t('day.yesterday')
      day = { key, title, versions: [] }
      days.push(day)
    }
    day.versions.push(version)
  }
  return days
}

/**
 * A version's title: the turn's prompt, or what saved it.
 * @param version - the version.
 * @param t - project history's copy.
 * @returns the title.
 */
export function versionTitle(version: Pick<VersionView, 'kind' | 'label'>, t: Translate): string {
  const label = version.label.trim()
  switch (version.kind) {
    case 'turn': return label === '' ? t('version.turn') : label
    case 'turn-start': return t('version.turnStart')
    case 'timer': return t('version.timer')
    case 'restore': return label === '' ? t('version.restoreUnnamed') : t('version.restore', { label })
    case 'undo': return label === '' ? t('version.undoUnnamed') : t('version.undo', { label })
    case 'sync': return label === '' ? t('version.syncUnnamed') : t('version.sync', { label })
    // A kind that a newer Host adds reads as an automatic save.
    default: return t('version.timer')
  }
}

/**
 * How many files a version changed, in words.
 * @param count - the files.
 * @param t - project history's copy.
 * @returns the text.
 */
export function filesText(count: number, t: Translate): string {
  if (count === 0) return t('version.files.none')
  return count === 1 ? t('version.files.one') : t('version.files.other', { count })
}

/**
 * The text that says what a restore or an undo changed.
 * @param kind - `restored` or `undone`.
 * @param count - the files it changed.
 * @param t - project history's copy.
 * @param kept - the folder that received files no version held that were in the way, or null when none were.
 * @returns the text.
 */
export function doneText(kind: 'restored' | 'undone', count: number, t: Translate, kept: string | null = null): string {
  let done: string
  if (count === 0) done = t(`done.${kind}.none`)
  else if (count === 1) done = t(`done.${kind}.one`)
  else done = t(`done.${kind}.other`, { count })
  return kept === null ? done : `${done} ${t('done.kept', { folder: kept })}`
}

/**
 * The time of day of an instant, as the user's language writes it.
 * @param at - milliseconds since the epoch.
 * @param t - project history's copy, whose `format.locale` is the language.
 * @returns the time.
 */
export function timeText(at: number, t: Translate): string {
  return new Intl.DateTimeFormat(t('format.locale'), { hour: 'numeric', minute: '2-digit' }).format(at)
}

/**
 * The date of an instant, as the user's language writes it.
 * @param at - milliseconds since the epoch.
 * @param t - project history's copy, whose `format.locale` is the language.
 * @returns the date.
 */
export function dateText(at: number, t: Translate): string {
  return new Intl.DateTimeFormat(t('format.locale'), { dateStyle: 'medium' }).format(at)
}

/**
 * The date and time of an instant, as the user's language writes them.
 * @param at - milliseconds since the epoch.
 * @param t - project history's copy, whose `format.locale` is the language.
 * @returns the date and time.
 */
export function dateTimeText(at: number, t: Translate): string {
  return new Intl.DateTimeFormat(t('format.locale'), { dateStyle: 'medium', timeStyle: 'short' }).format(at)
}

/**
 * How long ago an instant was, as the user's language writes it: "5 minutes ago", "yesterday".
 * @param at - milliseconds since the epoch.
 * @param now - the current time.
 * @param t - project history's copy, whose `format.locale` is the language.
 * @returns the text.
 */
export function agoText(at: number, now: number, t: Translate): string {
  const format = new Intl.RelativeTimeFormat(t('format.locale'), { numeric: 'auto' })
  const seconds = Math.round((at - now) / 1000)
  if (Math.abs(seconds) < 60) return format.format(0, 'second')
  const minutes = Math.round(seconds / 60)
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 24) return format.format(hours, 'hour')
  const days = Math.round(hours / 24)
  if (Math.abs(days) < 30) return format.format(days, 'day')
  return dateText(at, t)
}

/**
 * The dot that shows a backup state: done once backed up, ongoing while it moves, warning when the user should choose
 * or act, error when it failed, and none while no account is signed in or the folder keeps no versions.
 * @param sync - the project's backup state.
 * @returns the dot's state, or undefined for none.
 */
export function syncDot(sync: SyncView): StateDotState | undefined {
  switch (sync.state) {
    case 'up-to-date': return 'done'
    case 'checking':
    case 'uploading':
    case 'newer': return 'ongoing'
    case 'diverged':
    case 'held-elsewhere':
    case 'other-account':
    case 'deleted': return 'warning'
    case 'error': return 'error'
    case 'off':
    case 'signed-out': return undefined
    // A state that a newer Host adds shows no dot.
    default: return undefined
  }
}

/**
 * The message of a failed request, in the user's language where the failure has its own.
 * @param failure - the failure's code, message, and conflicting files.
 * @param t - project history's copy.
 * @param combining - whether the request combined two versions, whose conflict has its own message.
 * @returns the message.
 */
export function failureText(
  failure: { readonly code: string; readonly message: string; readonly paths?: readonly string[] }, t: Translate, combining = false,
): string {
  switch (failure.code) {
    case 'projectHistory/busy': return t('error.busy')
    case 'projectHistory/git-missing': return t('project.gitMissing')
    case 'projectHistory/not-a-project': return t('project.notAProject')
    case 'projectHistory/conflict': {
      const files = (failure.paths ?? []).join(', ')
      return t(combining ? 'error.combineConflict' : 'error.conflict', { files })
    }
    case 'projectHistory/unknown-version': return t('error.unknownVersion')
    case 'projectHistory/signed-out': return t('error.signedOut')
    case 'projectHistory/not-found': return t('error.notFound')
    case 'projectHistory/no-base': return t('error.noBase')
    case 'projectHistory/no-space': return t('continue.noSpace')
    case 'projectHistory/exists': return t('continue.exists')
    // The Continue a game and copy dialogs' own failure: the Host names no folder for new games.
    case 'projectHistory/no-folder': return t('continue.noFolder')
    default: return t('error.failed', { message: failure.message })
  }
}

/**
 * The name of a file, for titles.
 * @param path - the path with `/` separators.
 * @returns its last segment.
 */
export function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}
