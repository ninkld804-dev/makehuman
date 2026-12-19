/**
 * WASD Engine's workflow step of the Desktop introduction (fork-owned; `wasdengine/FORK.md` lists the fork changes): it
 * asks whether the user builds games with WASD Engine on its own or with another agent connected to WASD Engine's MCP
 * server. `WasdengineDesktopOnboardingEntry` hands `DesktopOnboarding` the `renderWorkflow` that draws it while a plugin
 * occupies the introduction's setup of another agent; the introduction then shows it after the welcome.
 * WASD Engine on its own continues with the purpose and detail level, and With another agent with that setup. The
 * choice stays in the introduction's progress as `workflow`, which Settings › Other agents changes later. The With
 * another agent card shows the agents' logos, which the same plugin contributes, in place of its icon.
 */
import { useCallback, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { Button, IconLinkOutlineMedium, IconNewChatOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OnboardingWorkflow } from '../onboarding-settings.ts'
import type { AccountKey } from './locales.ts'
import type { WasdengineAccountKey } from './wasdengine-copy.ts'
import css from './DesktopOnboarding.module.css'
import fork from './wasdengine-onboarding.module.css'

/** What the introduction passes to its workflow step. */
export interface OnboardingWorkflowOwner {
  /** The heading's ref; the introduction focuses the heading when the step appears. */
  readonly heading: Ref<HTMLHeadingElement>
  /** Whether the introduction is saving or changing steps; the step's controls wait until it is not. */
  readonly busy: boolean
  /** The saved choice, null until the user makes one. */
  readonly workflow: OnboardingWorkflow | null
  /** Save a choice. @param value - the chosen workflow. */
  readonly onSelect: (value: OnboardingWorkflow) => void
  /** Go on to the steps of the saved choice; absent, the step shows no Continue, which the introduction then shows under the page. */
  readonly onContinue?: (() => void) | undefined
}

/** The choices in display order, with their copy and icons. */
const options: readonly {
  readonly value: OnboardingWorkflow
  readonly titleKey: 'onboardingWorkflowStandalone' | 'onboardingWorkflowAgent'
  readonly descriptionKey: 'onboardingWorkflowStandaloneDescription' | 'onboardingWorkflowAgentDescription'
  readonly icon: ReactNode
}[] = [
  { value: 'standalone', titleKey: 'onboardingWorkflowStandalone', descriptionKey: 'onboardingWorkflowStandaloneDescription', icon: <IconNewChatOutlineMedium size={28} /> },
  { value: 'agent', titleKey: 'onboardingWorkflowAgent', descriptionKey: 'onboardingWorkflowAgentDescription', icon: <IconLinkOutlineMedium size={28} /> },
]

/**
 * The workflow step: two radio cards and, with `onContinue`, Continue, shown once one is chosen.
 * @param props - the introduction's heading, state, and callbacks, the agents' logos, and the account namespace's copy.
 * @returns the step's page content.
 */
export function OnboardingWorkflowStep({ t, heading, busy, workflow, onSelect, onContinue, agentLogos }: OnboardingWorkflowOwner & {
  /** Draw the agents' logos, which the With another agent card shows in place of its icon; absent, it shows the icon. */
  readonly agentLogos?: (() => ReactNode) | undefined
  readonly t: (key: AccountKey | WasdengineAccountKey) => string
}) {
  const onKeyDown = (event: KeyboardEvent, value: OnboardingWorkflow) => {
    if (busy) return
    const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (direction === 0) return
    event.preventDefault()
    const next = options[(options.findIndex(option => option.value === value) + direction + options.length) % options.length]
    if (next === undefined) return
    onSelect(next.value)
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-workflow="${next.value}"]`)?.focus()
  }
  const continueClick = useCallback((): void => { if (!busy) onContinue?.() }, [busy, onContinue])
  return <div className={`${css.content} ${css.purpose}`}>
    <div className={css.copy}>
      <h1 id="desktop-onboarding-title" ref={heading} tabIndex={-1}>{t('onboardingWorkflow')}</h1>
      <p className={css.subtitle}>{t('onboardingWorkflowDescription')}</p>
    </div>
    <div className={css.purposeCards} role="radiogroup" aria-labelledby="desktop-onboarding-title">
      {options.map(option => <button type="button" role="radio" key={option.value}
        data-workflow={option.value} aria-checked={workflow === option.value}
        tabIndex={workflow === option.value || (workflow === null && option.value === 'standalone') ? 0 : -1}
        className={`${css.card} ${workflow === option.value ? css.selected : ''}`}
        aria-disabled={busy} onClick={() => { if (!busy) onSelect(option.value) }}
        onKeyDown={(event) => { onKeyDown(event, option.value) }}>
        {option.value === 'agent' && agentLogos !== undefined
          ? <span className={fork.agentLogos} aria-hidden="true">{agentLogos()}</span>
          : <span className={css.processIcon} aria-hidden="true">{option.icon}</span>}
        <span className={css.cardTitle}>{t(option.titleKey)}</span>
        <span className={css.cardDescription}>{t(option.descriptionKey)}</span>
      </button>)}
    </div>
    {onContinue !== undefined && <div className={css.primaryAction}>{workflow !== null && <Button className={css.action} variant="primary" aria-disabled={busy} onClick={continueClick}>{t('onboardingContinue')}</Button>}</div>}
  </div>
}
