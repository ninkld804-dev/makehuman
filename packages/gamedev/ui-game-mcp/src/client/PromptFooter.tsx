/**
 * The footer of a game project's prompt dialogs, Start developing and Keep developing: the prompt as it stands, which
 * ends mid-sentence where the user goes on in their agent, the numbered steps that say to copy it, paste it into the
 * agent, and finish the sentence there, and the buttons that close the dialog and copy the prompt. A host that refuses
 * the clipboard write gets the prompt selected for a keyboard copy instead.
 */
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { Button, IconCheckOutlineRegular, IconCopyOutlineRegular, IconEditOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { promptText, type DevelopPrompt } from './develop-prompt.ts'
import type { NS } from './locales.ts'
import css from './PromptFooter.module.css'

/** The dialogs' copy. */
type Translate = PropsLocale<typeof NS>['t']

/** How long the copy button says that the prompt was copied, or how to copy it, in milliseconds. */
const COPIED_MS = 2500

/**
 * A marked run of the prompt's sentence; the spaces around the run stay outside the mark.
 * @param props.text - the run, as the sentence has it.
 * @param props.className - the mark's class.
 * @returns the run.
 */
function Marked({ text, className }: { readonly text: string; readonly className: string | undefined }) {
  const start = text.length - text.trimStart().length
  const end = text.trimEnd().length
  return <>{text.slice(0, start)}<span className={className}>{text.slice(start, end)}</span>{text.slice(end)}</>
}

/**
 * The prompt as it stands: the line for the agent, at most two lines of it shown and all of it in its tooltip, then the
 * sentence, with the game's name and any chosen basics marked, and after it the mark that says the user finishes it in
 * the agent, which a keyboard copy leaves out.
 * @param props.prompt - the prompt.
 * @param props.agent - the agent's name, or the copy's stand-in for it.
 * @param props.toolsRef - the line for the agent, where a keyboard copy's selection starts.
 * @param props.sentenceRef - the sentence, where that selection ends.
 * @param props.t - copy.
 * @returns the preview.
 */
function PromptPreview({ prompt, agent, toolsRef, sentenceRef, t }: {
  readonly prompt: DevelopPrompt
  readonly agent: string
  readonly toolsRef: RefObject<HTMLParagraphElement | null>
  readonly sentenceRef: RefObject<HTMLSpanElement | null>
  readonly t: Translate
}) {
  const id = useId()
  return <section className={css.preview} aria-labelledby={`${id}-label`}>
    <p id={`${id}-label`} className={css.previewLabel}>{t('develop.promptLabel')}</p>
    <div className={css.previewBox}>
      <p ref={toolsRef} className={css.tools} title={prompt.tools}>{prompt.tools}</p>
      <p className={css.sentenceLine}>
        <span ref={sentenceRef}>
          {prompt.sentence.map((part, index) => part.kind === 'text'
            ? <span key={index}>{part.text}</span>
            : <Marked key={index} text={part.text} className={part.kind === 'name' ? css.name : css.chosen} />)}
        </span>
        <span className={css.blank}>
          <span className={css.caret} aria-hidden="true" />
          <IconEditOutlineRegular size={12} />
          {t('develop.blank', { agent })}
        </span>
      </p>
    </div>
  </section>
}

/** Props of {@link PromptFooter}. */
export interface PromptFooterProps {
  /** The prompt as it stands. */
  readonly prompt: DevelopPrompt
  /** The name of the agent the user pastes into, or the copy's stand-in for it. */
  readonly agent: string
  /**
   * Put text on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
  /** Close the dialog. */
  readonly onClose: () => void
  readonly t: Translate
}

/**
 * Render a prompt dialog's footer. The first step shows as done, and the copy button says so, for a moment after the
 * host accepted the copy; the button says how to copy when the host refused it.
 * @param props - the prompt, the agent's name, the clipboard, the dialog's close, and copy.
 * @returns the prompt, the steps, and the buttons.
 */
export function PromptFooter({ prompt, agent, copyText, onClose, t }: PromptFooterProps) {
  const [copied, setCopied] = useState<'develop.copied' | 'develop.copyFailed'>()
  const toolsRef = useRef<HTMLParagraphElement>(null)
  const sentenceRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (copied === undefined) return
    const timer = setTimeout(() => { setCopied(undefined) }, COPIED_MS)
    return () => { clearTimeout(timer) }
  }, [copied])
  const copy = useCallback((): void => {
    void copyText(promptText(prompt)).then((accepted) => {
      setCopied(accepted ? 'develop.copied' : 'develop.copyFailed')
      const tools = toolsRef.current
      const sentence = sentenceRef.current
      const selection = window.getSelection()
      if (accepted || tools === null || sentence === null || selection === null) return
      // A host that refuses clipboard writes, such as an embedded browser, still copies a keyboard selection.
      const range = document.createRange()
      range.setStartBefore(tools)
      range.setEndAfter(sentence)
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }, [copyText, prompt])
  return <div className={css.footer}>
    <PromptPreview prompt={prompt} agent={agent} toolsRef={toolsRef} sentenceRef={sentenceRef} t={t} />
    <div className={css.footerRow}>
      <ol className={css.steps} aria-label={t('develop.steps')}>
        <li data-done={copied === 'develop.copied' ? '' : undefined}>{t('develop.step.copy')}</li>
        <li>{t('develop.step.paste', { agent })}</li>
        <li>{t('develop.step.finish')}</li>
      </ol>
      <div className={css.buttons}>
        <Button variant="ghost" onClick={onClose}>{t('develop.close')}</Button>
        <Button variant="primary" onClick={copy}
          icon={copied === 'develop.copied' ? <IconCheckOutlineRegular size={16} /> : <IconCopyOutlineRegular size={16} />}>
          {t(copied ?? 'develop.copy', { agent })}
        </Button>
      </div>
    </div>
  </div>
}
