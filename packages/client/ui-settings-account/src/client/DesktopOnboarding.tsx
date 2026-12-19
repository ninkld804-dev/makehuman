/** Coordinates onboarding navigation, transitions and the shared native recharge page. */
import type { ProductEventMap } from '@deepseek-ai/dsh-client-product-analytics/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { OnboardingProcess, OnboardingPurpose } from '../onboarding-settings.ts'
import { hasOnboardingCredit } from './onboarding-balance.ts'
import { OnboardingSurface } from './OnboardingSurface.tsx'
import type { DesktopOnboardingProps } from './onboarding-contract.ts'
import { OnboardingWelcomeStep } from './OnboardingWelcomeStep.tsx'
import { OnboardingCreditStep } from './OnboardingCreditStep.tsx'
import { OnboardingPurposeStep } from './OnboardingPurposeStep.tsx'
import { OnboardingProcessStep } from './OnboardingProcessStep.tsx'
import { OnboardingConfirmation, type OnboardingConfirmationKind } from './OnboardingConfirmation.tsx'
import backIcon from './assets/onboarding-back.svg'
import css from './DesktopOnboarding.module.css'
import fork from './wasdengine-onboarding.module.css'

const onboardingPages = {
  welcome: 'onboarding_welcome',
  // WASD Engine: the pages on each part of a game, which another plugin draws, report no page.
  areas: undefined,
  // WASD Engine: the choice of game engines, which another plugin draws, reports no page.
  engines: undefined,
  credit: 'onboarding_recharge',
  // WASD Engine: the workflow step reports no page.
  workflow: undefined,
  purpose: 'onboarding_use_case',
  process: 'onboarding_process',
  // WASD Engine: the setup of another agent, which another plugin draws, and the sign-in report no page.
  agents: undefined,
  signin: undefined,
  done: undefined,
} as const

/**
 * @param props - durable choices, account state, localized copy and the shared recharge page channel.
 * @returns the active first-run page.
 */
export function DesktopOnboarding({
  state, account, openPlatformPage, renderAgents, renderAreas, renderEngines, renderWorkflow, renderSignIn, renderWelcomeArt,
  update, complete, retry, t, locale, colorScheme, track, exiting = false, reducedMotion, forwardInNavigation = false,
}: DesktopOnboardingProps) {
  const [dialog, setDialog] = useState<OnboardingConfirmationKind | null>(null)
  // WASD Engine: the number of the page that the pages on each part of a game show, kept while the introduction shows.
  const [areaPage, setAreaPage] = useState(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const page = useRef<HTMLElement>(null)
  // The one shared native host owns the recharge page; this flow holds only its
  // own request, released when the flow unmounts.
  const releaseRecharge = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => { releaseRecharge.current?.(); releaseRecharge.current = undefined }, [])
  const progress = state.progress
  const targetStep = progress.step
  const [step, setStep] = useState(targetStep)
  const busy = state.status === 'loading' || state.status === 'saving' || exiting || step !== targetStep
  useEffect(() => {
    if (step === targetStep) return
    const element = page.current
    if (!state.visible || element?.animate === undefined || reducedMotion) {
      setStep(targetStep)
      return
    }
    const animation = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 40, fill: 'forwards', easing: 'ease-out' })
    void animation.finished.then(() => { setStep(targetStep) }, (_error: unknown) => {
      // A newer step or unmount cancels this visual transition.
    })
    return () => { animation.cancel() }
  }, [targetStep, step, state.visible])
  useEffect(() => { heading.current?.focus() }, [step])
  const pageName = onboardingPages[step]
  const shownPage = useRef<string | null>(null)
  useEffect(() => {
    if (!state.visible || pageName === undefined || exiting) {
      shownPage.current = null
      return
    }
    if (state.status === 'loading') return
    if (shownPage.current === pageName) return
    shownPage.current = pageName
    track?.('onboarding_page_view', { page_name: pageName })
  }, [state.visible, state.status, step, pageName, exiting, track])
  const shownPopup = useRef<string | null>(null)
  useEffect(() => {
    if (dialog === null || !state.visible || state.status === 'loading' || step === 'done') { shownPopup.current = null; return }
    if (shownPopup.current === dialog) return
    shownPopup.current = dialog
    track?.('onboarding_popup_view', { popup_name: dialog === 'skip' ? 'skip_setting' : 'skip_charge' })
  }, [dialog, track, state.visible, state.status, step])
  // Handlers are memoized above the early returns their hooks must precede, so each one
  // re-checks the state an early return would have narrowed.
  // WASD Engine: a signed-out user signs in after the choices, so the last choice leads to the sign-in, and signing in
  // ends the introduction with the outcome chosen before it.
  const signedIn = account.view?.status === 'credential-stored'
  const finish = useCallback((): void => { void (signedIn ? complete('completed') : update({ step: 'signin' })) }, [complete, signedIn, update])
  const signInDone = state.visible && state.status === 'ready' && targetStep === 'signin' && signedIn
  const signInOutcome = progress.completion === 'skipped' ? 'skipped' : 'completed'
  useEffect(() => { if (signInDone) void complete(signInOutcome) }, [signInDone, signInOutcome, complete])
  // WASD Engine: the workflow step, while drawn, comes before the purpose; With another agent leads to the setup of
  // another agent instead of the purpose and detail level.
  const choices = renderWorkflow !== undefined ? 'workflow' : 'purpose'
  // WASD Engine: the choice of game engines, while drawn, comes right before the choices.
  const first = renderEngines !== undefined ? 'engines' : choices
  // WASD Engine: a saved setup of another agent whose plugin is gone finishes the introduction, and a saved workflow step
  // without its renderer moves on to the purpose without the choice made there, so finishing applies the purpose and
  // detail level; saved pages on each part of a game without their renderer move on to the game engines or the choices,
  // and a saved choice of game engines without its renderer to the choices.
  const agentsGone = state.visible && state.status === 'ready' && step === 'agents' && renderAgents === undefined
  useEffect(() => { if (agentsGone) void (signedIn ? complete('completed') : update({ step: 'signin' })) }, [agentsGone, signedIn, complete, update])
  const workflowGone = state.visible && state.status === 'ready' && targetStep === 'workflow' && renderWorkflow === undefined
  useEffect(() => { if (workflowGone) void update({ step: 'purpose', workflow: null }) }, [workflowGone, update])
  const areasGone = state.visible && state.status === 'ready' && targetStep === 'areas' && renderAreas === undefined
  useEffect(() => { if (areasGone) void update({ step: first }) }, [areasGone, first, update])
  const enginesGone = state.visible && state.status === 'ready' && targetStep === 'engines' && renderEngines === undefined
  useEffect(() => { if (enginesGone) void update({ step: choices }) }, [enginesGone, choices, update])
  const go = useCallback((next: 'welcome' | 'areas' | 'engines' | 'credit' | 'workflow' | 'purpose' | 'process' | 'agents'): void => {
    void update({ step: next })
  }, [update])
  const canRecharge = openPlatformPage !== undefined
  const recharge = useCallback((): void => {
    setDialog(null)
    releaseRecharge.current?.()
    // Every control that reaches this is disabled without the callback.
    releaseRecharge.current = openPlatformPage?.('top-up', () => { releaseRecharge.current = undefined })
  }, [openPlatformPage])
  const popupClick = useCallback((button_name: ProductEventMap['onboarding_popup_click']['button_name']) => {
    track?.('onboarding_popup_click', { popup_name: dialog === 'skip' ? 'skip_setting' : 'skip_charge', button_name })
  }, [dialog, track])
  const onPurposeSelect = useCallback((purpose: OnboardingPurpose | null): void => { void update({ purpose }) }, [update])
  const onProcessSelect = useCallback((process: OnboardingProcess): void => { void update({ process }) }, [update])
  const onRetry = useCallback((): void => { void retry() }, [retry])
  const popupClose = useCallback((): void => { popupClick('close'); setDialog(null) }, [popupClick])
  const popupContinueSetup = useCallback((): void => { popupClick('setting'); setDialog(null) }, [popupClick])
  const popupContinue = useCallback((): void => {
    popupClick('know')
    setDialog(null)
    go(first)
  }, [first, go, popupClick])
  const popupRecharge = useCallback((): void => { popupClick('charge'); recharge() }, [popupClick, recharge])
  const popupSkip = useCallback((): void => {
    popupClick(dialog === 'skip' ? 'enter' : 'know')
    // WASD Engine: a signed-out user's Skip waits for the sign-in.
    void (signedIn ? complete('skipped') : update({ step: 'signin', completion: 'skipped' })).then(() => { setDialog(null) })
  }, [complete, dialog, popupClick, signedIn, update])
  const click = useCallback((button_name: ProductEventMap['onboarding_page_click']['button_name']): void => {
    if (pageName === undefined) return
    const selected_content = step === 'purpose' && progress.purpose !== null ? ({ office: 'office', development: 'code', both: 'code_office' } as const)[progress.purpose]
      : step === 'process' && progress.process !== null ? ({ compact: 'focus_result', standard: 'key_detail', detailed: 'full_process' } as const)[progress.process] : undefined
    track?.('onboarding_page_click', { page_name: pageName, button_name, ...selected_content === undefined ? {} : { selected_content } })
  }, [pageName, progress.process, progress.purpose, step, track])
  const later = useCallback((): void => {
    const balance = account.details?.balance
    if (balance?.status === 'ready' && !hasOnboardingCredit(balance)) setDialog('credit')
    else go(first)
  }, [account.details?.balance, first, go])
  // WASD Engine: the pages on each part of a game and then the game engines, while drawn, come between the welcome and
  // the choices. Back turns the pages back one page, and Back from the step after them shows their last page.
  const back = useCallback((): void => {
    if (step === 'areas' && areaPage > 0) setAreaPage(areaPage - 1)
    else if (step === 'areas' || step === 'credit') go('welcome')
    else if (step === choices && first !== choices) go(first)
    else if (step === first) {
      setAreaPage(Number.POSITIVE_INFINITY)
      go(renderAreas !== undefined ? 'areas' : 'welcome')
    } else go(step === 'purpose' || step === 'agents' ? 'workflow' : 'purpose')
  }, [areaPage, choices, first, go, renderAreas, step])
  const workflowNext = useCallback((): void => {
    if (progress.workflow !== 'agent') go('purpose')
    else if (renderAgents !== undefined) go('agents')
    else finish()
  }, [finish, go, progress.workflow, renderAgents])
  const purposeNext = useCallback((): void => {
    if (progress.purpose === 'office') finish()
    else go('process')
  }, [finish, go, progress.purpose])
  const purposeContinue = useCallback((): void => { click('next'); purposeNext() }, [click, purposeNext])
  const processEnter = useCallback((): void => { click('next'); finish() }, [click, finish])
  const startOnboarding = useCallback((): void => { click('next'); go(renderAreas !== undefined ? 'areas' : first) }, [click, first, go, renderAreas])
  const continueFromCredit = useCallback((): void => { click('continue'); go(first) }, [click, first, go])
  const rechargeCredit = useCallback((): void => { click('charge'); recharge() }, [click, recharge])
  const laterCredit = useCallback((): void => { click('later'); later() }, [click, later])
  // WASD Engine: with `forwardInNavigation`, the steps show no action of their own, and the row under the page shows the
  // step's action at its right, in place of Skip, once the step has its choice.
  const forward = !forwardInNavigation ? null
    : step === 'workflow' && renderWorkflow !== undefined && progress.workflow !== null ? { label: t('onboardingContinue'), run: workflowNext }
      : step === 'purpose' && progress.purpose !== null ? { label: t('onboardingContinue'), run: purposeContinue }
        : step === 'process' && progress.process !== null ? { label: t('onboardingEnter'), run: processEnter }
          : step === 'agents' && renderAgents !== undefined ? { label: t('onboardingContinue'), run: finish } : null
  const runForward = forward?.run
  const forwardClick = useCallback((): void => { if (!busy) runForward?.() }, [busy, runForward])
  if (state.visible && state.status === 'loading') return <OnboardingSurface>
    <div className={css.loading} role="status">{t('onboardingLoading')}</div>
  </OnboardingSurface>
  if (!state.visible || step === 'done') return null
  return <>
    <OnboardingSurface exiting={exiting}>
      <section key={step} ref={page} className={`${css.page} ${dialog !== null ? css.blurred : ''}`} data-desktop-onboarding={step} lang={locale} aria-labelledby="desktop-onboarding-title" aria-busy={busy}>
        {step === 'welcome' && <OnboardingWelcomeStep t={t} locale={locale} colorScheme={colorScheme} heading={heading} busy={busy} onStart={startOnboarding}
          renderWelcomeArt={renderWelcomeArt} reducedMotion={reducedMotion} />}
        {step === 'areas' && renderAreas?.({
          heading, headingId: 'desktop-onboarding-title', busy, page: areaPage, setPage: setAreaPage, next: () => { go(first) },
          classNames: {
            copy: css.copy as string, subtitle: css.subtitle as string, action: css.action as string,
            forward: forwardInNavigation ? fork.forward : undefined,
          },
        })}
        {step === 'engines' && renderEngines?.({
          heading, headingId: 'desktop-onboarding-title', busy, next: () => { go(choices) },
          classNames: {
            content: `${css.content} ${css.purpose}`, copy: css.copy as string, subtitle: css.subtitle as string,
            cards: css.purposeCards as string, card: css.card as string, selected: css.selected as string,
            cardTop: css.cardTop as string, cardCheckbox: css.cardCheckbox as string, indicator: css.indicator as string,
            cardTitle: css.cardTitle as string, cardDescription: css.cardDescription as string,
            primaryAction: css.primaryAction as string, action: css.action as string,
            forward: forwardInNavigation ? fork.forward : undefined,
          },
        })}
        {step === 'credit' && <OnboardingCreditStep t={t} locale={locale} colorScheme={colorScheme} heading={heading} busy={busy}
          funded={state.creditFunded} canRecharge={canRecharge} onContinue={continueFromCredit}
          onRecharge={rechargeCredit} onLater={laterCredit} />}
        {step === 'workflow' && renderWorkflow?.({
          heading, busy, workflow: progress.workflow, onSelect: (workflow) => { void update({ workflow }) },
          onContinue: forwardInNavigation ? undefined : workflowNext,
        })}
        {step === 'purpose' && <OnboardingPurposeStep t={t} heading={heading} busy={busy} purpose={progress.purpose}
          onSelect={onPurposeSelect} onContinue={forwardInNavigation ? undefined : purposeContinue} />}
        {step === 'process' && <OnboardingProcessStep t={t} heading={heading} busy={busy} process={progress.process}
          onSelect={onProcessSelect} onComplete={forwardInNavigation ? undefined : processEnter} />}
        {step === 'agents' && renderAgents?.({
          heading, headingId: 'desktop-onboarding-title', busy, next: forwardInNavigation ? undefined : finish,
          classNames: {
            content: `${css.content} ${css.process} ${fork.agents}`, copy: css.copy as string, subtitle: css.subtitle as string,
            primaryAction: css.primaryAction as string, action: css.action as string,
          },
        })}
        {step === 'signin' && renderSignIn?.()}
        {state.error !== null && <div className={css.status} role="alert">{t('onboardingSaveFailed')}<Button disabled={busy} onClick={onRetry}>{t('onboardingRetry')}</Button></div>}
        {/* WASD Engine: the sign-in dialog covers the page, and its Close goes back. */}
        {step !== 'welcome' && step !== 'signin' && <footer className={css.navigation}>
          <button type="button" disabled={busy} onClick={() => { click('back'); back() }}><span className={css.backIcon} style={{ maskImage: `url(${backIcon})` }} aria-hidden="true" />{t('onboardingBack')}</button>
          {/* WASD Engine: the setup's own action ends the choices, so it offers no Skip; with `forwardInNavigation`, no step does. */}
          {step !== 'agents' && !forwardInNavigation && <button type="button" disabled={busy} onClick={() => { click('skip'); setDialog(step === 'credit' ? 'credit-skip' : 'skip') }}>{t('onboardingSkip')}</button>}
        </footer>}
        {forward !== null && <div className={fork.forward}>
          <Button className={css.action} variant="primary" aria-disabled={busy} onClick={forwardClick}>{forward.label}</Button>
        </div>}
      </section>
    </OnboardingSurface>
    {dialog !== null && <OnboardingConfirmation kind={dialog} t={t} busy={busy} canRecharge={canRecharge}
      onClose={popupClose} onContinueSetup={popupContinueSetup} onContinue={popupContinue} onRecharge={popupRecharge}
      onSkip={popupSkip} />}
  </>
}
