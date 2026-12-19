/**
 * The Desktop introduction's choice of game engines (`settings.account.onboarding.engines` of `ui-settings-account`): a
 * card for each engine, either or both of which the user picks. A picked engine installs at once, and its card shows
 * how that goes; Continue, offered once an engine is picked, does not wait for it. On a computer that runs none of the
 * engines, and while the engines cannot be read, Continue goes on without a pick, so the introduction never ends here.
 */
import { useCallback, type ReactNode } from 'react'
import { Button, IconCheckOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameEngineId, GameEngineView } from '../types.ts'
import godotLogo from './assets/godot.svg'
import unrealLogo from './assets/unreal-engine.png'
import { EngineStatus } from './EngineStatus.tsx'
import type { NS } from './locales.ts'
import { chosenEngines, type EnginesSnapshot } from './model.ts'
import css from './EnginesStep.module.css'

/** Registration-side dependencies of the introduction's step and of the Settings row. */
export interface EnginesInjected {
  readonly hooks: { readonly engines: HostObservable<EnginesSnapshot> }
  /** Turn an engine on or off. @param engine - the engine. */
  readonly toggle: (engine: GameEngineId) => void
  /** Try an engine's installation again. @param engine - the engine. */
  readonly install: (engine: GameEngineId) => void
  /** Accept an engine's license and install it. @param engine - the engine. @param version - the license's version. */
  readonly accept: (engine: GameEngineId, version: string) => void
}

/** Props of {@link EnginesStep}. */
export type EnginesStepProps = PropsRuntime<'settings.account.onboarding.engines'> & PropsLocale<typeof NS> & InjectFace<EnginesInjected>

/**
 * The engines' marks on the same light tile: the Godot logo, and Epic's Unreal Engine icon in black, the file of Epic's
 * Brand Hub (https://brand.epicgames.com, Unreal Engine logo › Icon) only scaled down, whose use Epic licenses under its
 * Unreal Engine Trademark License Agreement and allows only with Epic's trademark notice, which the step prints.
 */
const ENGINE_ICONS: Readonly<Record<GameEngineId, ReactNode>> = {
  godot: <img src={godotLogo} width={40} height={40} alt="" />,
  unreal: <span className={css.icon} aria-hidden="true"><img src={unrealLogo} width={24} height={24} alt="" /></span>,
}

/**
 * Render the introduction's choice of game engines.
 * @param props - the introduction's heading, state, way on, and classes, the engines, and localized copy.
 * @returns the step.
 */
export function EnginesStep({ heading, headingId, busy, next, classNames, useEngines, toggle, install, accept, t }: EnginesStepProps) {
  const snapshot = useEngines(value => value)
  const chosen = chosenEngines(snapshot)
  const pickable = snapshot.view?.engines.some(engine => engine.state !== 'unsupported') ?? !snapshot.unavailable
  const proceed = useCallback((): void => { if (!busy) next() }, [busy, next])
  return <>
    <div className={`${classNames.content} ${css.step}`}>
      <div className={classNames.copy}>
        <h1 id={headingId} ref={heading} tabIndex={-1}>{t('step.title')}</h1>
        <p className={classNames.subtitle}>{t('step.description')}</p>
      </div>
      <div className={classNames.cards}>
        {snapshot.view?.engines.map(engine => <EngineCard key={engine.id} engine={engine} chosen={chosen.includes(engine.id)}
          busy={busy} classNames={classNames} toggle={toggle} install={install} accept={accept} t={t} />)}
      </div>
      {snapshot.unavailable && <p className={css.failed} role="alert">{t('step.unavailable')}</p>}
      {snapshot.saveFailed && <p className={css.failed} role="alert">{t('save.failed')}</p>}
    </div>
    {(chosen.length > 0 || !pickable) && <div className={classNames.forward ?? classNames.primaryAction}>
      <Button className={classNames.action} variant="primary" aria-disabled={busy} onClick={proceed}>{t('step.continue')}</Button>
    </div>}
    {snapshot.view?.engines.some(engine => engine.id === 'unreal') && <p className={css.notice} lang="en">{t('unreal.notice')}</p>}
  </>
}

function EngineCard({ engine, chosen, busy, classNames, toggle, install, accept, t }: {
  readonly engine: GameEngineView
  readonly chosen: boolean
} & Pick<EnginesStepProps, 'busy' | 'classNames' | 'toggle' | 'install' | 'accept' | 't'>) {
  const unsupported = engine.state === 'unsupported'
  const flip = useCallback((): void => { if (!busy) toggle(engine.id) }, [busy, engine.id, toggle])
  return <div className={`${classNames.card} ${css.card} ${chosen ? classNames.selected : ''}`} data-engine={engine.id}
    data-unsupported={unsupported || undefined}>
    <div className={classNames.cardTop}>
      {ENGINE_ICONS[engine.id]}
      {!unsupported && <label className={classNames.cardCheckbox}>
        <input type="checkbox" aria-label={t(`${engine.id}.title`)} checked={chosen} onChange={flip} />
        <span className={classNames.indicator} aria-hidden="true"><IconCheckOutlineRegular /></span>
      </label>}
    </div>
    <span className={classNames.cardTitle}>{t(`${engine.id}.title`)}</span>
    <span className={classNames.cardDescription}>{t(`${engine.id}.description`)}</span>
    <div className={css.status}><EngineStatus engine={engine} chosen={chosen} install={install} accept={accept} t={t} /></div>
  </div>
}
