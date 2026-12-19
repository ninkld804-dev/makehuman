/** The game engines in Settings › General: a switch and the installation of each engine. */
import { useCallback } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameEngineView } from '../types.ts'
import type { EnginesInjected } from './EnginesStep.tsx'
import { EngineStatus } from './EngineStatus.tsx'
import type { NS } from './locales.ts'
import { chosenEngines } from './model.ts'
import css from './EnginesRow.module.css'

/** Props of {@link EnginesRow}. */
export type EnginesRowProps = PropsRuntime<'settings.general.item'> & PropsLocale<typeof NS> & InjectFace<EnginesInjected>

/**
 * Show the engines the user builds games with. The last one that is on stays on, and an engine that does not run on
 * this computer cannot be turned on.
 * @param props - the engines, their switches and retry, and localized copy.
 * @returns the row, or nothing before the Host's first view and while no plugin provides an engine.
 */
export function EnginesRow({ useEngines, toggle, install, accept, t }: EnginesRowProps) {
  const snapshot = useEngines(value => value)
  if (snapshot.view === null || snapshot.view.engines.length === 0) return null
  const chosen = chosenEngines(snapshot)
  return <div className={css.row}>
    <div className={css.title}>{t('settings.title')}</div>
    <div className={css.description}>{t('settings.description')}</div>
    {snapshot.view.engines.map(engine => <EngineSwitch key={engine.id} engine={engine} on={chosen.includes(engine.id)}
      last={chosen.length === 1} toggle={toggle} install={install} accept={accept} t={t} />)}
    {snapshot.saveFailed && <p className={css.failed} role="alert">{t('save.failed')}</p>}
  </div>
}

function EngineSwitch({ engine, on, last, toggle, install, accept, t }: {
  readonly engine: GameEngineView
  /** Whether the user builds games with it. */
  readonly on: boolean
  /** Whether the user builds games with one engine only, which then stays on. */
  readonly last: boolean
} & Pick<EnginesRowProps, 'toggle' | 'install' | 'accept' | 't'>) {
  const kept = on && last
  const title = t(`${engine.id}.title`)
  const flip = useCallback((): void => { toggle(engine.id) }, [engine.id, toggle])
  return <div className={css.engine} data-engine={engine.id}>
    <div className={css.name}>
      <span>{title}</span>
      <EngineStatus engine={engine} chosen={on} install={install} accept={accept} t={t} />
    </div>
    <Switch checked={on} label={t('settings.use', { engine: title })} title={kept ? t('settings.last') : undefined}
      disabled={kept || (!on && engine.state === 'unsupported')} onChange={flip} />
  </div>
}
