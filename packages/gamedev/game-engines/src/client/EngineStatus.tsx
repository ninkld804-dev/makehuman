/**
 * One engine's installation, as the introduction's cards and the Settings row show it: a line of text and what the user
 * can do. An engine that WASD Engine installs under a license, {@link GameEngineView.terms}, links the license and offers
 * to accept it, and says while it is installed that it is WASD Engine's own build.
 */
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { GameEngineId, GameEngineInstallProgress, GameEngineNeed, GameEngineView } from '../types.ts'
import type { GameEnginesUiKey, NS } from './locales.ts'
import css from './EngineStatus.module.css'

/** What only the user can install: the page that offers it, the text that asks for it, and the link's. */
export const NEEDS: Readonly<Record<Exclude<GameEngineNeed, 'agreement'>, { readonly url: string; readonly text: GameEnginesUiKey; readonly action: GameEnginesUiKey }>> = {
  // Epic Games asks for an account and for agreement to its license.
  engine: { url: 'https://www.unrealengine.com/download', text: 'status.needsEngine', action: 'action.getEngine' },
  xcode: { url: 'https://apps.apple.com/app/xcode/id497799835', text: 'status.needsXcode', action: 'action.getXcode' },
  visualStudio: { url: 'https://visualstudio.microsoft.com/downloads/', text: 'status.needsVisualStudio', action: 'action.getVisualStudio' },
}

/** Bytes in the gigabyte that the copy names sizes in. */
const GIGABYTE = 1e9

type Translate = TranslateNS<typeof NS>

/**
 * How much of a download has arrived.
 * @param progress - the installation's progress.
 * @returns the percentage, or undefined outside a download and before its size is known.
 */
function downloadPercent(progress: GameEngineInstallProgress | undefined): number | undefined {
  if (progress?.phase !== 'downloading' || progress.totalBytes === undefined || progress.totalBytes === 0) return undefined
  return Math.min(100, Math.floor((progress.receivedBytes ?? 0) / progress.totalBytes * 100))
}

function installingText(progress: GameEngineInstallProgress | undefined, t: Translate): string {
  if (progress === undefined) return t('status.installing')
  switch (progress.phase) {
    case 'downloading': {
      const percent = downloadPercent(progress)
      return percent === undefined ? t('status.installing') : t('status.downloading', { percent })
    }
    case 'verifying': return t('status.verifying')
    case 'extracting': return t('status.extracting')
    case 'external': return t('status.external')
    case 'preparing': return t('status.preparing')
    /* v8 ignore next -- closed GameEngineInstallPhase union exhaustiveness guard */
    default: return assertNever(progress.phase, 'GameEngineInstallProgress.phase')
  }
}

/**
 * The text of an engine's state.
 * @param engine - the engine.
 * @param t - localized copy.
 * @returns the text.
 */
export function engineStatusText(engine: GameEngineView, t: Translate): string {
  switch (engine.state) {
    case 'unsupported': return t('status.unsupported')
    case 'installing': return installingText(engine.progress, t)
    case 'ready':
      if (engine.version === undefined) return t('status.ready')
      return t(engine.terms === undefined ? 'status.readyVersion' : 'status.readyOwnBuild', { version: engine.version })
    case 'failed': return t('status.failed', { message: engine.message ?? '' })
    case 'missing': return missingText(engine, t)
    /* v8 ignore next -- closed GameEngineState union exhaustiveness guard */
    default: return assertNever(engine.state, 'GameEngineView.state')
  }
}

function missingText({ needs, version, downloadBytes }: GameEngineView, t: Translate): string {
  if (needs === undefined) return t('status.notInstalled')
  if (needs !== 'agreement') return t(NEEDS[needs].text, { version: version ?? '' })
  // Whole gigabytes, which read alike in every language.
  return downloadBytes === undefined ? t('status.needsAgreement') : t('status.needsAgreementSize', { size: Math.ceil(downloadBytes / GIGABYTE) })
}

/** Props of {@link EngineStatus}. */
export interface EngineStatusProps {
  /** The engine. */
  readonly engine: GameEngineView
  /** Whether the user builds games with it; the actions show only then. */
  readonly chosen: boolean
  /** Try its installation again. @param engine - the engine. */
  readonly install: (engine: GameEngineId) => void
  /** Accept the engine's license and install it. @param engine - the engine. @param version - the license's version. */
  readonly accept: (engine: GameEngineId, version: string) => void
  readonly t: Translate
}

/**
 * Show how far an engine is installed and, while the user wants it, the next step that only the user can take. A long
 * failure shows its first lines, and all of it as hover text.
 * @param props - the engine, whether it is chosen, the retry, and localized copy.
 * @returns the status line.
 */
export function EngineStatus({ engine, chosen, install, accept, t }: EngineStatusProps) {
  const failed = engine.state === 'failed'
  const needs = engine.state === 'missing' ? engine.needs : undefined
  const needed = needs === undefined || needs === 'agreement' ? undefined : NEEDS[needs]
  const { terms } = engine
  const percent = engine.state === 'installing' ? downloadPercent(engine.progress) : undefined
  return <div className={css.status} data-state={engine.state}>
    <span className={css.text} role={failed ? 'alert' : 'status'} title={failed ? engine.message : undefined}>{engineStatusText(engine, t)}</span>
    {chosen && failed && (
      <button type="button" className={css.action} onClick={() => { install(engine.id) }}>{t('action.retry')}</button>
    )}
    {chosen && needed !== undefined && (
      <a className={css.action} href={needed.url} target="_blank" rel="noreferrer noopener">{t(needed.action)}</a>
    )}
    {terms !== undefined && <a className={css.action} href={terms.url} target="_blank" rel="noreferrer noopener">{t('action.readTerms')}</a>}
    {chosen && needs === 'agreement' && terms !== undefined && (
      <button type="button" className={css.action} onClick={() => { accept(engine.id, terms.version) }}>{t('action.accept')}</button>
    )}
    {percent !== undefined && <span className={css.bar} aria-hidden="true"><span style={{ width: `${percent}%` }} /></span>}
  </div>
}
