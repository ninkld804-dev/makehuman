/**
 * The switch between WASD Engine's built-in agent and the user's own agent at the top right of the Build page: in the
 * conversation header's trailing seats while the user builds games in WASD Engine's Sessions, and in the projects view's
 * top strip while they build them with another agent. It saves the same `workflow` choice as Settings › Other agents,
 * and the main column follows the saved choice.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { IconLinkOutlineRegular, IconNewChatOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings, OnboardingWorkflow } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './WorkflowToggle.module.css'

/** How long a refused save says so beside the switch, in milliseconds. */
const FAILED_MS = 5000

/** Registration-side dependencies of the switch: the introduction's progress, which holds the choice, and its save. */
export interface WorkflowToggleInjected {
  /** The introduction's progress; the renderer binds `useOnboarding`. */
  readonly hooks: { readonly onboarding: HostObservable<ConfigFormSnapshot<OnboardingSettings>> }
  /**
   * Save how the user builds games.
   * @param workflow - the choice.
   * @returns whether the Host accepted it; a transport failure rejects.
   */
  readonly setWorkflow: (workflow: OnboardingWorkflow) => Promise<boolean>
  /**
   * Keyboard focus across the main column's swap: a saved keyboard choice replaces the view that holds the switch, so the
   * switch of the next view takes the focus.
   */
  readonly focusHandoff: {
    /** Ask the next switch to mount to take the focus, or withdraw the request. @param pending - whether it should. */
    readonly request: (pending: boolean) => void
    /** @returns whether this switch takes the focus; the request ends. */
    readonly take: () => boolean
  }
}

/** What the switch reads: the progress hook, the save, and copy. */
export type WorkflowToggleFace = Pick<WorkflowToggleProps, 'useOnboarding' | 'setWorkflow' | 'focusHandoff' | 't'>

/**
 * Props of {@link WorkflowToggle} in the conversation header's trailing seats: `conversation.header.trailing` and
 * `conversation.session.header.trailing` share their owner props and root scope.
 */
export type WorkflowToggleProps = PropsRuntime<'conversation.header.trailing'> & PropsLocale<typeof NS>
  & InjectFace<WorkflowToggleInjected>

/** The two choices in display order, with their copy keys and icons. */
const OPTIONS = [
  { value: 'standalone', label: 'workflow.switch.builtIn', tooltip: 'workflow.switch.builtInTooltip', icon: IconNewChatOutlineRegular },
  { value: 'agent', label: 'workflow.switch.agent', tooltip: 'workflow.switch.agentTooltip', icon: IconLinkOutlineRegular },
] as const satisfies readonly {
  readonly value: OnboardingWorkflow
  readonly label: string
  readonly tooltip: string
  readonly icon: unknown
}[]

/**
 * Render the switch: two radio buttons, the built-in agent the default while the user has not chosen. A choice shows at
 * once and stays while it saves; a refused or failed save shows the saved choice again and says so for a few seconds.
 * While the Host does not serve the progress the switch renders nothing, and while it loads or takes no writes the
 * switch shows the saved choice and takes none. A choice made from the keyboard hands the focus to the switch of the
 * view that replaces this one.
 * @param props - the progress hook, the save, and copy.
 * @returns the switch, or null.
 */
export function WorkflowToggle({ useOnboarding, setWorkflow, focusHandoff, t }: WorkflowToggleFace) {
  const onboarding = useOnboarding(value => value)
  const [saving, setSaving] = useState<OnboardingWorkflow | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const group = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (focusHandoff.take()) group.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
  }, [focusHandoff])
  useEffect(() => {
    if (!failed) return
    const timer = setTimeout(() => { setFailed(false) }, FAILED_MS)
    return () => { clearTimeout(timer) }
  }, [failed])
  if (onboarding.status === 'unavailable') return null
  const disabled = onboarding.status !== 'ready' || !onboarding.writable
  const shown = saving ?? onboarding.value?.workflow ?? 'standalone'
  const choose = (value: OnboardingWorkflow, keyboard: boolean): void => {
    if (disabled || value === shown) return
    const attempt = ++latest.current
    setSaving(value)
    setFailed(false)
    focusHandoff.request(keyboard)
    const settled = (accepted: boolean): void => {
      if (attempt !== latest.current) return
      setSaving(null)
      setFailed(!accepted)
      if (!accepted) focusHandoff.request(false)
    }
    void setWorkflow(value).then(settled, () => { settled(false) })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = OPTIONS[(index + step + OPTIONS.length) % OPTIONS.length]
    if (next === undefined) return
    choose(next.value, true)
    group.current?.querySelector<HTMLButtonElement>(`[data-workflow="${next.value}"]`)?.focus()
  }
  return <div className={css.root}>
    <div ref={group} className={css.switch} role="radiogroup" aria-label={t('workflow.label')}
      aria-disabled={disabled || undefined}>
      {OPTIONS.map(({ value, label, tooltip, icon: Icon }, index) => {
        const checked = shown === value
        return <Tooltip key={value} label={t(tooltip)} delayMs={500} side="bottom">
          <button type="button" role="radio" aria-checked={checked} aria-label={t(label)} data-workflow={value}
            tabIndex={checked ? 0 : -1} aria-disabled={disabled || undefined}
            className={checked ? `${css.option} ${css.checked}` : css.option}
            onClick={(event) => { choose(value, event.detail === 0) }} onKeyDown={(event) => { onKeyDown(event, index) }}>
            <Icon size={14} className={css.icon} />
            <span className={css.label}>{t(label)}</span>
          </button>
        </Tooltip>
      })}
    </div>
    {failed && <p className={css.failed} role="alert">{t('workflow.failed')}</p>}
  </div>
}
