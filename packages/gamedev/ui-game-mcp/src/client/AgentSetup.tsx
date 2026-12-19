/**
 * Setting WASD Engine up with another agent: the logos of the AI agents that can connect, the prompt to paste into one,
 * its copy button, and whether an agent connected. The Desktop introduction shows it as the step after its With
 * another agent choice ({@link AgentSetupStep}), whose card shows the logos ({@link AgentLogoRow}), and Settings shows it
 * as the Other agents section ({@link AgentSetupSection}), with the choice of how the user builds games, which the
 * introduction asks first.
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import {
  Button, IconCheckOutlineRegular, IconLinkOutlineMedium, IconLoadingOutlineRegular, IconWarningTriangleOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OnboardingSettings, OnboardingWorkflow } from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import chatgpt from './assets/ai-chatgpt.svg'
import claude from './assets/ai-claude.svg'
import deepseek from './assets/ai-deepseek.svg'
import gemini from './assets/ai-gemini.svg'
import glm from './assets/ai-glm.svg'
import grok from './assets/ai-grok.svg'
import kimi from './assets/ai-kimi.svg'
import minimax from './assets/ai-minimax.svg'
import type { NS } from './locales.ts'
import { agentName, type ServerSnapshot } from './source.ts'
import css from './AgentSetup.module.css'

/** How long the copy button says Copied, in milliseconds. */
const COPIED_MS = 2000

/**
 * The AI products whose agents connect to WASD Engine over MCP, in the website's order, as (name, key, logo). Each
 * logo file names its trademark owner and source; ChatGPT's carries its clear space, so its tile draws it larger.
 */
export const AGENT_LOGOS: readonly (readonly [name: string, key: string, src: string])[] = [
  ['ChatGPT', 'chatgpt', chatgpt], ['Claude', 'claude', claude], ['Gemini', 'gemini', gemini], ['Grok', 'grok', grok],
  ['MiniMax', 'minimax', minimax], ['DeepSeek', 'deepseek', deepseek], ['Kimi', 'kimi', kimi], ['GLM', 'glm', glm],
]

/** Registration-side dependencies of the setup's two places. */
export interface AgentSetupInjected {
  /** The followed server; the renderer binds it as `useServer`. */
  readonly hooks: { readonly server: HostObservable<ServerSnapshot> }
  /**
   * Put text on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
}

/** Registration-side dependencies of the Other agents section: the setup's, and the choice of how the user builds games. */
export interface AgentSetupSectionInjected extends AgentSetupInjected {
  /** The followed server and the introduction's progress, which holds the choice; the renderer binds `useOnboarding`. */
  readonly hooks: AgentSetupInjected['hooks'] & { readonly onboarding: HostObservable<ConfigFormSnapshot<OnboardingSettings>> }
  /**
   * Save how the user builds games.
   * @param workflow - the choice.
   * @returns whether the Host accepted it; a transport failure rejects.
   */
  readonly setWorkflow: (workflow: OnboardingWorkflow) => Promise<boolean>
}

/** Props of {@link AgentSetupStep}. */
export type AgentSetupStepProps = PropsRuntime<'settings.account.onboarding.agents'> & PropsLocale<typeof NS>
  & InjectFace<AgentSetupInjected>

/** Props of {@link AgentSetupSection}. */
export type AgentSetupSectionProps = PropsRuntime<'settings.section'> & PropsLocale<typeof NS>
  & InjectFace<AgentSetupSectionInjected>

/** The setup's copy. */
type Translate = PropsLocale<typeof NS>['t']

/** The choices of how the user builds games, in display order, with their title and description keys. */
const WORKFLOWS: readonly (readonly [value: OnboardingWorkflow, title: 'workflow.standalone' | 'workflow.agent',
  description: 'workflow.standaloneDescription' | 'workflow.agentDescription'])[] = [
  ['standalone', 'workflow.standalone', 'workflow.standaloneDescription'],
  ['agent', 'workflow.agent', 'workflow.agentDescription'],
]

/**
 * Draw the agents' logos on white tiles, as the website does, so the dark logos stay readable on dark themes.
 * @param props.label - the list's accessible name.
 * @returns the decorative list; each logo's alt text and tile title name its product.
 */
export function AgentLogos({ label }: { readonly label: string }) {
  return <ul className={css.logos} aria-label={label}>
    {AGENT_LOGOS.map(([name, key, src]) => <li key={key} className={css.logo} title={name}>
      <img src={src} alt={name} data-agent={key} draggable={false} />
    </li>)}
  </ul>
}

/**
 * Draw the agents' logos on smaller white tiles in one row, for the Desktop introduction's With another agent card,
 * which names the choice; the row sits inside the card's button, so it uses no list markup and no alt text.
 * @returns the decorative row; each tile's title names its product.
 */
export function AgentLogoRow() {
  return <span className={css.logoRow}>
    {AGENT_LOGOS.map(([name, key, src]) => <span key={key} className={css.logo} title={name}>
      <img src={src} alt="" data-agent={key} draggable={false} />
    </span>)}
  </span>
}

/**
 * The server's state: starting, waiting for an agent, the agent that connected, an agent that sent an earlier token,
 * another WASD Engine that serves the agents while this one stands by, why the server does not run, or a lost
 * connection to the Host.
 * @param props.snapshot - the followed server.
 * @param props.t - copy.
 * @returns the status line.
 */
export function Status({ snapshot, t }: { readonly snapshot: ServerSnapshot; readonly t: Translate }) {
  const view = snapshot.view
  if (snapshot.disconnected) return <p className={css.status} role="status">{t('status.disconnected')}</p>
  if (view === null || view.state === 'starting') {
    return <p className={css.status} role="status"><IconLoadingOutlineRegular className={css.spinner} size={14} />{t('status.starting')}</p>
  }
  if (view.state === 'failed') return <p className={css.status} data-failed="" role="status">{t('status.failed', { message: view.message ?? '' })}</p>
  const outdated = view.outdated[0]
  if (outdated !== undefined) {
    const name = agentName(outdated)
    const line = name === null ? t('status.outdatedAgent') : t('status.outdated', { name })
    return <p className={css.status} data-failed="" role="status"><IconWarningTriangleOutlineRegular size={14} />{line}</p>
  }
  if (view.state === 'standby') {
    return <p className={css.status} data-connected="" role="status"><IconCheckOutlineRegular size={14} />{t('status.standby')}</p>
  }
  const client = view.clients[0]
  if (client !== undefined) {
    const name = agentName(client)
    const line = name === null ? t('status.connectedAgent') : t('status.connected', { name })
    return <p className={css.status} data-connected="" role="status"><IconCheckOutlineRegular size={14} />{line}</p>
  }
  return <p className={css.status} role="status"><IconLoadingOutlineRegular className={css.spinner} size={14} />{t('status.waiting')}</p>
}

/**
 * The read-only prompt with its copy button and the server's status.
 * @param props.snapshot - the followed server.
 * @param props.copyText - the clipboard write.
 * @param props.fill - whether the box grows to the height that its flex column leaves, the prompt taking what the
 * footer does not.
 * @param props.t - copy.
 * @returns the prompt box.
 */
export function PromptBox({ snapshot, copyText, fill = false, t }: {
  readonly snapshot: ServerSnapshot
  readonly copyText: AgentSetupInjected['copyText']
  readonly fill?: boolean
  readonly t: Translate
}) {
  const [copied, setCopied] = useState<'copied' | 'copyFailed' | null>(null)
  const promptArea: RefObject<HTMLTextAreaElement | null> = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => { setCopied(null) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [copied])
  const prompt = snapshot.view?.prompt
  const copy = useCallback((): void => {
    if (prompt === undefined) return
    void copyText(prompt).then((accepted) => {
      setCopied(accepted ? 'copied' : 'copyFailed')
      if (accepted) return
      // A host that refuses clipboard writes, such as an embedded browser, still copies a keyboard selection.
      promptArea.current?.focus()
      promptArea.current?.select()
    })
  }, [copyText, prompt])
  return <div className={css.box} data-fill={fill ? '' : undefined}>
    <textarea ref={promptArea} className={css.prompt} readOnly rows={5} value={prompt ?? ''} aria-label={t('prompt.label')}
      onFocus={(event) => { event.currentTarget.select() }} />
    <div className={css.boxFooter}>
      <Status snapshot={snapshot} t={t} />
      <Button variant="outline" size="sm" className={css.copy} disabled={prompt === undefined} onClick={copy}>{t(copied ?? 'copy')}</Button>
    </div>
  </div>
}

/**
 * The Desktop introduction's step after its With another agent choice: the heading, the agents' logos, the prompt, and,
 * given the introduction's `next`, Continue, which goes on whether or not an agent connected, to the sign-in of a
 * signed-out user or out of the introduction. Without `next`, the introduction shows that Continue under the page.
 * @param props - the introduction's heading, state, finish action, and classes, the followed server, and copy.
 * @returns the step's page.
 */
export function AgentSetupStep({ heading, headingId, busy, next, classNames, useServer, copyText, t }: AgentSetupStepProps) {
  const snapshot = useServer(value => value)
  // Continue, which calls this, shows only with `next`.
  const proceed = useCallback((): void => { if (!busy) next?.() }, [busy, next])
  return <div className={classNames.content}>
    <div className={classNames.copy}>
      <h1 id={headingId} ref={heading} tabIndex={-1}>{t('title')}</h1>
      <p className={classNames.subtitle}>{t('description')}</p>
    </div>
    <div className={css.step}>
      <AgentLogos label={t('logos.label')} />
      <PromptBox snapshot={snapshot} copyText={copyText} t={t} />
    </div>
    {next !== undefined && <div className={classNames.primaryAction}>
      <Button className={classNames.action} variant="primary" aria-disabled={busy} onClick={proceed}>
        {t('continue')}
      </Button>
    </div>}
  </div>
}

/**
 * The choice of how the user builds games, as radio buttons: WASD Engine on its own, the default while the user has not
 * chosen, or with another agent, whose projects the window then shows in place of the conversation. A choice shows at
 * once and stays while it saves; a refused or failed save says so, and the Host's value shows again.
 * @param props.workflow - the saved choice, null while the user has not chosen.
 * @param props.disabled - whether the Host takes no choice now, while the progress loads or when it accepts no writes.
 * @param props.setWorkflow - the save.
 * @param props.t - copy.
 * @returns the radio group.
 */
function WorkflowChoice({ workflow, disabled, setWorkflow, t }: {
  readonly workflow: OnboardingWorkflow | null
  readonly disabled: boolean
  readonly setWorkflow: AgentSetupSectionInjected['setWorkflow']
  readonly t: Translate
}) {
  const name = useId()
  const [saving, setSaving] = useState<OnboardingWorkflow | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const choose = (value: OnboardingWorkflow): void => {
    const attempt = ++latest.current
    setSaving(value)
    setFailed(false)
    const settled = (accepted: boolean): void => {
      if (attempt !== latest.current) return
      setSaving(null)
      setFailed(!accepted)
    }
    void setWorkflow(value).then(settled, () => { settled(false) })
  }
  const shown = saving ?? workflow ?? 'standalone'
  return <fieldset className={css.workflow} disabled={disabled}>
    <legend className={css.workflowLegend}>{t('workflow.label')}</legend>
    {WORKFLOWS.map(([value, title, description]) => <label key={value} className={css.workflowOption}>
      <input type="radio" name={name} value={value} checked={shown === value} onChange={() => { choose(value) }} />
      <span className={css.workflowText}>
        <span className={css.workflowTitle}>{t(title)}</span>
        <span className={css.workflowDescription}>{t(description)}</span>
      </span>
    </label>)}
    {failed && <p className={css.workflowFailed} role="alert">{t('workflow.failed')}</p>}
  </fieldset>
}

/**
 * The Other agents section of Settings: the same setup, for agents to connect later, and the choice of how the user
 * builds games while the Host serves the introduction's progress.
 * @param props - the followed server, the introduction's progress and its save, and copy.
 * @returns the section.
 */
export function AgentSetupSection({ useServer, useOnboarding, copyText, setWorkflow, t }: AgentSetupSectionProps) {
  const snapshot = useServer(value => value)
  const onboarding = useOnboarding(value => value)
  return <section className={css.section} aria-labelledby="game-mcp-agent-setup-title">
    <h2 id="game-mcp-agent-setup-title" className={css.heading}>{t('title')}</h2>
    <p className={css.intro}>{t('description')}</p>
    <AgentLogos label={t('logos.label')} />
    <PromptBox snapshot={snapshot} copyText={copyText} t={t} />
    {onboarding.status !== 'unavailable' && <WorkflowChoice workflow={onboarding.value?.workflow ?? null}
      disabled={onboarding.status !== 'ready' || !onboarding.writable} setWorkflow={setWorkflow} t={t} />}
  </section>
}

/**
 * The Other agents section's icon in the Settings navigation: a link, for the agents that connect.
 * @param props.size - the navigation's icon size.
 * @returns the icon.
 */
export function AgentSetupIcon({ size }: PropsRuntime<'settings.section.icon'>) {
  return <IconLinkOutlineMedium size={size} />
}
