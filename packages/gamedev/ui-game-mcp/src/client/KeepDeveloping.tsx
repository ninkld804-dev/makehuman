/**
 * Keep developing's dialog, which a game project's tile opens once the project's folder holds a game
 * (`ProjectButtons.tsx`): the start of a prompt for the user's agent that continues the game. It has the agent look at
 * what the game has so far and keep to its style, and ends mid-sentence, where the user says what to make next in the
 * agent after pasting it; the dialog says so beside the prompt and in its steps (`PromptFooter.tsx`).
 */
import { useMemo } from 'react'
import { Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { keepPrompt, type DevelopProject } from './develop-prompt.ts'
import { PromptFooter, type PromptFooterProps } from './PromptFooter.tsx'
import css from './KeepDeveloping.module.css'

/** Props of {@link KeepDialog}. */
export interface KeepDialogProps extends Pick<PromptFooterProps, 'agent' | 'copyText' | 'onClose' | 't'> {
  /** Whether the dialog shows. */
  readonly open: boolean
  /** The project whose game the prompt continues. */
  readonly project: DevelopProject
}

/**
 * Render Keep developing's dialog.
 * @param props - whether it shows, its close, the project, the agent's name, the clipboard, and copy.
 * @returns the dialog while it shows, else nothing.
 */
export function KeepDialog({ open, onClose, project, agent, copyText, t }: KeepDialogProps) {
  const prompt = useMemo(() => keepPrompt(t, project), [t, project])
  return <Modal open={open} onClose={onClose} className={css.dialog ?? ''}
    title={t('keep.title', { title: project.title })} closeLabel={t('develop.close')}
    description={t('keep.description', { agent })}
    footer={<PromptFooter prompt={prompt} agent={agent} copyText={copyText} onClose={onClose} t={t} />}
  />
}
