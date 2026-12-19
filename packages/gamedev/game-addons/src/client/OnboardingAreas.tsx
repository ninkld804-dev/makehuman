/**
 * The Desktop introduction's pages on each part of a game, after its welcome (`settings.account.onboarding.areas` of
 * `ui-settings-account`): a page for each part of areas.ts, in their order, then one on playing together online and one
 * on exporting and sharing (`INTRODUCTION_AREAS`), each with its name as the page's heading, its pitch, its frame, and
 * the add-ons, tools, or ways that do its work, the ways side by side. Continue turns to the next page and, on the last
 * one, leaves the pages; it shows in the introduction's `forward` row, at the right opposite Back, while the
 * introduction gives that row, and in the middle of the row under the page otherwise. The introduction's Back turns
 * back. The page the introduction shows comes from the introduction, so coming back from its next step shows the last
 * page again.
 */
import { useCallback, useEffect } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-account/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type { AreaCatalogState } from './area-catalog.ts'
import { AreaFrame, AreaWork } from './AreaPage.tsx'
import { INTRODUCTION_AREAS, areaPictures, type ShowcaseArea } from './areas.ts'
import type { NS } from './locales.ts'
import css from './OnboardingAreas.module.css'

/** Registration-side dependencies of the pages on each part of a game: the catalog that names their add-ons. */
export interface AreaPagesInjected {
  readonly hooks: { readonly catalog: HostObservable<AreaCatalogState> }
}

/** Props of {@link OnboardingAreas}. */
export type OnboardingAreasProps = PropsRuntime<'settings.account.onboarding.areas'> & PropsLocale<typeof NS> & InjectFace<AreaPagesInjected>

/**
 * What a page lists under its frame, which sets the room that the frame leaves for it.
 * @param area - the page's part, or what WASD Engine itself does.
 * @returns add-ons, tools, or ways.
 */
function workOf(area: ShowcaseArea): 'addons' | 'tools' | 'ways' {
  switch (area.kind) {
    case 'compare':
    case 'callouts':
    case 'listen': return area.tools.length > 0 ? 'tools' : 'addons'
    case 'players':
    case 'voice':
    case 'share': return 'ways'
    default: return assertNever(area, 'ShowcaseArea.kind')
  }
}

/**
 * Render one page of the introduction's pages on the parts of a game.
 * @param props - the introduction's heading, state, page, page turn, way out, and classes, the catalog, and copy.
 * @returns the page.
 */
export function OnboardingAreas({ heading, headingId, busy, page, setPage, next, classNames, useCatalog, t }: OnboardingAreasProps) {
  const index = Math.min(Math.max(page, 0), INTRODUCTION_AREAS.length - 1)
  const area = INTRODUCTION_AREAS[index] ?? INTRODUCTION_AREAS[0]
  const catalog = useCatalog(value => value)
  const last = index === INTRODUCTION_AREAS.length - 1
  // Back from the choices passes a page past the last; the introduction then keeps the page shown, which Back turns from.
  useEffect(() => { if (page !== index) setPage(index) }, [page, index, setPage])
  // The introduction focuses the heading when its step changes; a turned page is a new page too.
  useEffect(() => { heading.current?.focus() }, [heading, index])
  // The next page's pictures load while this one shows, so that turning to it shows them at once.
  useEffect(() => {
    const following = INTRODUCTION_AREAS[index + 1]
    if (following === undefined) return
    for (const picture of areaPictures(following)) {
      const image = new Image()
      image.decoding = 'async'
      image.src = picture
    }
  }, [index])
  const proceed = useCallback((): void => {
    if (busy) return
    if (last) next()
    else setPage(index + 1)
  }, [busy, index, last, next, setPage])
  return <>
    <div className={css.page}>
      <div className={`${classNames.copy} ${css.copy}`}>
        <p className={css.kicker}>
          {t('areas.heading')}
          <span className={css.progress}>{t('areas.progress', { index: index + 1, count: INTRODUCTION_AREAS.length })}</span>
        </p>
        <h1 id={headingId} ref={heading} tabIndex={-1}>{t(`areas.${area.key}.title`)}</h1>
        <p className={classNames.subtitle}>{t(`areas.${area.key}.pitch`)}</p>
      </div>
      {/* A turned page is a new stage: it starts at its top, with its own frame and add-ons. */}
      <div key={area.key} className={css.stage}>
        <div className={css.column} data-work={workOf(area)}>
          <AreaFrame area={area} catalog={catalog} t={t} />
          <AreaWork area={area} catalog={catalog} ways="row" t={t} />
        </div>
      </div>
    </div>
    <div className={classNames.forward ?? css.action}>
      <Button className={classNames.action} variant="primary" aria-disabled={busy} onClick={proceed}>{t('areas.continue')}</Button>
    </div>
  </>
}
