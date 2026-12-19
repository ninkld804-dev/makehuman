/**
 * The Your games section on each part of a game (`game-mcp.projects.areas` of `ui-game-mcp`), which the projects view
 * shows under the games while the user builds games with another agent: the heading and sentence of the WASD Engine
 * site's section, a button for each slide of areas.ts' `SHOWCASE_AREAS`, which puts playing together online and
 * sharing before the parts of a game, and every slide in a row that runs to the view's edges and scrolls sideways. A
 * slide shows its frame, then its name and pitch and what does its work, add-ons, tools, or ways; prompts that ask the
 * user's agent for that part take their place at once while the pointer is anywhere on the slide, unless a key moved
 * the focus into what they replace, or while a key moved the focus to a prompt, and show above them on a screen without
 * hover, so the user sees what the agent can do with WASD Engine and how to ask for it. A slide's button scrolls the
 * row to it, and the button of the slide in view shows as current; a prompt's button puts the prompt on the clipboard.
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { IconCheckOutlineRegular, IconCopyOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-game-mcp/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AreaCatalogState } from './area-catalog.ts'
import { AreaFrame, AreaWork, type AreaTranslate } from './AreaPage.tsx'
import { AREA_ADDON_COUNT, AREA_PROMPTS, SHOWCASE_AREAS, type ShowcaseArea } from './areas.ts'
import type { NS } from './locales.ts'
import type { AreaPagesInjected } from './OnboardingAreas.tsx'
import css from './AreaShowcase.module.css'

/** How long a prompt's button says that the prompt was copied, in milliseconds. */
const COPIED_MS = 2000

/** Registration-side dependencies of the section: the catalog that names the add-ons, and the clipboard. */
export interface AreaShowcaseInjected extends AreaPagesInjected {
  /**
   * Put text on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
}

/** Props of {@link AreaShowcase}. */
export type AreaShowcaseProps = PropsRuntime<'game-mcp.projects.areas'> & PropsLocale<typeof NS> & InjectFace<AreaShowcaseInjected>

/** A slide that a part's button asked for, and the scroll offset where the row shows it. */
interface AskedSlide {
  readonly index: number
  readonly left: number
}

/**
 * Follow the slide that the row shows, and scroll the row to a slide. The slide in view is the one that a part's button
 * scrolled the row to while the row rests where that scroll ends, since the row's end can show several slides whole;
 * otherwise it is the one with the most of its width in view, the first of equals.
 * @param row - the row of slides, which scrolls sideways.
 * @param slides - the slides, in order.
 * @returns the index of the slide in view, and the operation that scrolls the row to the slide of an index.
 */
function useSlideInView(
  row: RefObject<HTMLUListElement | null>, slides: RefObject<(HTMLLIElement | null)[]>,
): readonly [number, (index: number) => void] {
  const [current, setCurrent] = useState(0)
  const asked = useRef<AskedSlide | undefined>(undefined)
  const update = useCallback((): void => {
    const scroller = row.current
    if (scroller === null) return
    const wanted = asked.current
    if (wanted !== undefined && Math.abs(scroller.scrollLeft - wanted.left) <= 1) {
      setCurrent(wanted.index)
      return
    }
    const view = scroller.getBoundingClientRect()
    let best = 0
    let widest = 0
    for (const [index, slide] of slides.current.entries()) {
      if (slide === null) continue
      const box = slide.getBoundingClientRect()
      const shown = Math.min(box.right, view.right) - Math.max(box.left, view.left)
      // A pixel's slack keeps the first of two slides that both show whole.
      if (shown > widest + 1) {
        best = index
        widest = shown
      }
    }
    setCurrent(best)
  }, [row, slides])
  useEffect(() => {
    const scroller = row.current
    if (scroller === null) return
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [row, update])
  // The row's scroll-behavior decides whether the scroll animates, which reduced motion turns off.
  const show = useCallback((index: number): void => {
    const scroller = row.current
    const slide = slides.current[index]
    const first = slides.current[0]
    if (scroller === null || slide === null || slide === undefined || first === null || first === undefined) return
    // The row is the slides' offset parent, and its start padding equals its scroll padding, so a slide stops at the
    // row's start at its offset less the first slide's; the row's end stops the last slides sooner.
    const left = Math.min(slide.offsetLeft - first.offsetLeft, scroller.scrollWidth - scroller.clientWidth)
    asked.current = { index, left }
    scroller.scrollTo({ left })
    update()
  }, [row, slides, update])
  return [current, show]
}

/**
 * One prompt for the user's agent, as a button that copies it; the button says Copied for a moment after the host
 * accepted the write, and selects the prompt for a keyboard copy when the host refused it.
 * @param props.prompt - the prompt.
 * @param props.copyText - the clipboard write.
 * @param props.t - copy.
 * @returns the prompt's list item.
 */
function AreaPrompt({ prompt, copyText, t }: {
  readonly prompt: string
  readonly copyText: AreaShowcaseInjected['copyText']
  readonly t: AreaTranslate
}) {
  const [copied, setCopied] = useState(false)
  const text = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => { setCopied(false) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [copied])
  const copy = (): void => {
    void copyText(prompt).then((accepted) => {
      setCopied(accepted)
      if (!accepted && text.current !== null) window.getSelection()?.selectAllChildren(text.current)
    })
  }
  return <li className={css.promptItem}>
    <button type="button" className={css.prompt} aria-label={t('areas.copyExample', { prompt })}
      data-copied={copied ? '' : undefined} onClick={copy}>
      <span ref={text} className={css.promptText}>{prompt}</span>
      <span className={css.promptCopy} aria-hidden="true">
        {copied ? <><IconCheckOutlineRegular size={14} />{t('areas.copied')}</> : <IconCopyOutlineRegular size={14} />}
      </span>
    </button>
    <span className={css.status} role="status">{copied ? t('areas.copied') : ''}</span>
  </li>
}

/**
 * One slide: its frame, then its prompts and, in the same place under the frame, its name, pitch, and what does its
 * work.
 * @param props.area - the part, or a slide before the parts.
 * @param props.catalog - the add-on catalog.
 * @param props.copyText - the clipboard write.
 * @param props.t - copy.
 * @returns the slide's content.
 */
function AreaSlide({ area, catalog, copyText, t }: {
  readonly area: ShowcaseArea
  readonly catalog: AreaCatalogState
  readonly copyText: AreaShowcaseInjected['copyText']
  readonly t: AreaTranslate
}) {
  const id = useId()
  const title = t(`areas.${area.key}.title`)
  return <article className={css.slideBody} aria-labelledby={`${id}-name`}>
    <div className={css.media}>
      <AreaFrame area={area} catalog={catalog} t={t} />
    </div>
    <div className={css.below}>
      <div className={css.prompts}>
        <p className={css.promptsLabel}>{t('areas.examples')}</p>
        <ul className={css.promptList} aria-label={t('areas.examplesList', { title })}>
          {AREA_PROMPTS.map(key => <AreaPrompt key={key} prompt={t(`areas.${area.key}.${key}`)} copyText={copyText} t={t} />)}
        </ul>
      </div>
      <div className={css.about}>
        <div>
          <h3 id={`${id}-name`} className={css.name}>{title}</h3>
          <p className={css.pitch}>{t(`areas.${area.key}.pitch`)}</p>
        </div>
        <AreaWork area={area} catalog={catalog} ways="column" t={t} />
      </div>
    </div>
  </article>
}

/**
 * Render the section.
 * @param props - the catalog, the clipboard write, and copy.
 * @returns the section, which fills the projects view's column.
 */
export function AreaShowcase({ useCatalog, copyText, t }: AreaShowcaseProps) {
  const id = useId()
  const row = useRef<HTMLUListElement>(null)
  const slides = useRef<(HTMLLIElement | null)[]>([])
  const catalog = useCatalog(value => value)
  const [current, show] = useSlideInView(row, slides)
  return <section className={css.section} aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`} className={css.title}>{t('areas.heading')}</h2>
    <p className={css.description}>{t('areas.description', { count: AREA_ADDON_COUNT })}</p>
    <nav aria-label={t('areas.list')}>
      <ul className={css.parts}>
        {SHOWCASE_AREAS.map((each, index) => <li key={each.key}>
          <button type="button" className={css.part} aria-controls={`${id}-slide-${each.key}`}
            aria-current={index === current ? 'true' : undefined} onClick={() => { show(index) }}>
            {t(`areas.${each.key}.title`)}
          </button>
        </li>)}
      </ul>
    </nav>
    <ul ref={row} className={css.slides} aria-label={t('areas.slides')}>
      {SHOWCASE_AREAS.map((each, index) => <li key={each.key} id={`${id}-slide-${each.key}`}
        ref={(element) => { slides.current[index] = element }} className={css.slide}>
        <AreaSlide area={each} catalog={catalog} copyText={copyText} t={t} />
      </li>)}
    </ul>
  </section>
}
