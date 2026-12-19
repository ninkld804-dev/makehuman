/**
 * Start developing's dialog, which a game project's tile opens while the project's folder holds no game yet
 * (`ProjectButtons.tsx`): it writes the start of a prompt for the user's agent. Quick start offers the game's basics as
 * pictures, a dimension, then the cameras and art styles that the dimension suits, and Advanced leaves all of the game
 * to the user. The prompt shows under the choices as they change and ends mid-sentence, where the user goes on in the
 * agent after pasting it; the dialog says so beside the prompt and in its steps (`PromptFooter.tsx`).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { IconCheckOutlineRegular, Modal, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  cameraOption, camerasOf, chooseDimension, START_DIMENSIONS, startPrompt, stylesOf,
  type DevelopProject, type StartCamera, type StartChoice, type StartDimension, type StartStyle,
} from './develop-prompt.ts'
import type { NS } from './locales.ts'
import { PromptFooter, type PromptFooterProps } from './PromptFooter.tsx'
import { CAMERA_ART, DIMENSION_ART, START_PICTURES, STYLE_ART } from './start-art.ts'
import css from './StartDeveloping.module.css'

/** The dialog's copy. */
type Translate = PropsLocale<typeof NS>['t']

/** One picture card of a choice. */
interface ChoiceCard<Value extends string> {
  readonly value: Value
  readonly label: string
  readonly hint: string
  readonly picture: string
}

/**
 * A choice as a row of picture cards, which are radio buttons.
 * @param props.legend - the choice's name.
 * @param props.cards - the options, in order.
 * @param props.value - the chosen option, if any.
 * @param props.onChange - picks an option.
 * @returns the fieldset.
 */
function ChoiceCards<Value extends string>({ legend, cards, value, onChange }: {
  readonly legend: string
  readonly cards: readonly ChoiceCard<Value>[]
  readonly value: Value | undefined
  readonly onChange: (value: Value) => void
}) {
  const name = useId()
  return <fieldset className={css.choice}>
    <legend className={css.legend}>{legend}</legend>
    <div className={css.cards}>
      {cards.map((card) => {
        // The option's name is its label alone, and its hint describes it.
        const id = `${name}-${card.value}`
        return <label key={card.value} className={css.card} data-selected={card.value === value ? '' : undefined}>
          <input type="radio" className={css.radio} name={name} value={card.value} checked={card.value === value}
            aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} onChange={() => { onChange(card.value) }} />
          <span className={css.picture}>
            <img src={card.picture} alt="" draggable={false} />
            <span className={css.check} aria-hidden="true"><IconCheckOutlineRegular size={12} /></span>
          </span>
          <span id={`${id}-label`} className={css.cardLabel}>{card.label}</span>
          <span id={`${id}-hint`} className={css.cardHint}>{card.hint}</span>
        </label>
      })}
    </div>
  </fieldset>
}

/**
 * Quick start's choices: the dimension, then the cameras and art styles of the chosen dimension.
 * @param props.choice - the choice so far.
 * @param props.setChoice - replaces the choice.
 * @param props.t - copy.
 * @returns the choices.
 */
function QuickStart({ choice, setChoice, t }: {
  readonly choice: StartChoice
  readonly setChoice: (choice: StartChoice) => void
  readonly t: Translate
}) {
  const dimension = choice.dimension
  const pickDimension = useCallback((value: StartDimension): void => { setChoice(chooseDimension(choice, value)) }, [choice, setChoice])
  const pickCamera = useCallback((camera: StartCamera): void => { setChoice({ ...choice, camera }) }, [choice, setChoice])
  const pickStyle = useCallback((style: StartStyle): void => { setChoice({ ...choice, style }) }, [choice, setChoice])
  return <div className={css.choices}>
    <ChoiceCards legend={t('start.dimension')} value={dimension} onChange={pickDimension}
      cards={START_DIMENSIONS.map(value => ({
        value, label: t(`start.dimension.${value}`), hint: t(`start.dimension.${value}.hint`), picture: DIMENSION_ART[value],
      }))} />
    {dimension === undefined
      ? <p className={css.waiting}>{t('start.pickDimension')}</p>
      // A new dimension is a new set of cards, which come in afresh.
      : <div key={dimension} className={css.follow}>
        <ChoiceCards<StartCamera> legend={t('start.camera')} value={choice.camera}
          onChange={pickCamera}
          cards={camerasOf(dimension).flatMap((camera) => {
            const option = cameraOption(dimension, camera)
            return option === undefined
              ? []
              : [{ value: camera, label: t(`start.camera.${option}`), hint: t(`start.camera.${option}.hint`), picture: CAMERA_ART[option] }]
          })} />
        <ChoiceCards<StartStyle> legend={t('start.style')} value={choice.style}
          onChange={pickStyle}
          cards={stylesOf(dimension).map(style => ({
            value: style, label: t(`start.style.${style}`), hint: t(`start.style.${style}.hint`), picture: STYLE_ART[style],
          }))} />
      </div>}
  </div>
}

/** Props of {@link StartDialog}. */
export interface StartDialogProps extends Pick<PromptFooterProps, 'agent' | 'copyText' | 'onClose' | 't'> {
  /** Whether the dialog shows. */
  readonly open: boolean
  /** The project whose game the prompt starts. */
  readonly project: DevelopProject
}

/**
 * Render Start developing's dialog. Its choices last while the tile shows, so a dialog opened again keeps them.
 * @param props - whether it shows, its close, the project, the agent's name, the clipboard, and copy.
 * @returns the dialog while it shows, else nothing.
 */
export function StartDialog({ open, onClose, project, agent, copyText, t }: StartDialogProps) {
  const [mode, setMode] = useState<'quick' | 'advanced'>('quick')
  const [choice, setChoice] = useState<StartChoice>({})
  const pictures = useRef<readonly HTMLImageElement[]>([])
  const id = useId()
  // Every choice's picture loads as the dialog opens, so the cards of a newly chosen dimension show theirs at once. The
  // dialog holds the pictures while it is open, since the browser may drop a loaded picture that nothing holds.
  useEffect(() => {
    if (!open) return
    pictures.current = START_PICTURES.map((picture) => {
      const image = new Image()
      image.src = picture
      return image
    })
    return () => { pictures.current = [] }
  }, [open])
  const prompt = startPrompt(t, project, mode === 'advanced' ? 'advanced' : choice)
  const tabs = [
    { value: 'quick', label: t('start.quick'), id: `${id}-quick`, panelId: `${id}-quick-panel` },
    { value: 'advanced', label: t('start.advanced'), id: `${id}-advanced`, panelId: `${id}-advanced-panel` },
  ] as const
  return <Modal open={open} onClose={onClose} className={css.dialog ?? ''} contentClassName={css.content ?? ''}
    title={t('start.title', { title: project.title })} closeLabel={t('develop.close')}
    description={t('start.description', { agent })}
    footer={<PromptFooter prompt={prompt} agent={agent} copyText={copyText} onClose={onClose} t={t} />}
  >
    <SegmentedTabs items={tabs} value={mode} onChange={setMode} label={t('start.tabs')} size="sm" className={css.tabs} />
    {mode === 'quick'
      ? <div role="tabpanel" id={tabs[0].panelId} aria-labelledby={tabs[0].id} className={css.panel}>
        <QuickStart choice={choice} setChoice={setChoice} t={t} />
      </div>
      : <div role="tabpanel" id={tabs[1].panelId} aria-labelledby={tabs[1].id} className={css.panel}>
        <p className={css.advanced}>{t('start.advancedDescription', { agent })}</p>
      </div>}
  </Modal>
}
