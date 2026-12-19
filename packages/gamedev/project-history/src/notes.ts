/**
 * The notes that tell an agent its project's files changed outside its conversation: after the user restored a
 * version or files of one, undid a turn, or after the files were updated to another computer's newer version. Each is
 * injected into the live agents of the project's Sessions as a `project-history` notice, which reaches the next model
 * request and the Session log together. The first conversation in a project downloaded from the account gets a
 * hand-off note instead, with the latest prompts that changed the project on other computers.
 */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { UserMessage } from '@deepseek-ai/dsh-session'
import type { ChangedFileView, KeptFilesView } from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'project-history': { kind: 'project-history' } & ContextFormed
  }
}

/** What changed the files. */
export type NoteCause =
  | { readonly kind: 'restore'; readonly savedAt: number; readonly label: string; readonly files: boolean }
  | { readonly kind: 'undo'; readonly label: string }
  | { readonly kind: 'sync'; readonly savedAt: number; readonly label: string; readonly deviceName: string }

const CHANGE_WORDS: Readonly<Record<ChangedFileView['change'], string>> = { added: 'added', modified: 'changed', deleted: 'deleted' }

/**
 * The note's text.
 * @param cause - what changed the files.
 * @param changed - the files that changed.
 * @param maxFiles - the most files each list of the note names; the rest are counted.
 * @param kept - the files the project's history did not keep that were in the way and were moved, if any.
 * @returns the text.
 */
export function noteText(cause: NoteCause, changed: readonly ChangedFileView[], maxFiles: number, kept?: KeptFilesView): string {
  const lines = [`${opening(cause)} These files changed outside this conversation, so read a file again before you change it:`]
  for (const file of changed.slice(0, maxFiles)) lines.push(`- ${file.path} (${CHANGE_WORDS[file.change]})`)
  const rest = changed.length - maxFiles
  if (rest > 0) lines.push(`- and ${String(rest)} more ${rest === 1 ? 'file' : 'files'}`)
  if (kept !== undefined) {
    lines.push(`These files, which the project's history did not keep, were in the way and were moved into ${kept.folder}:`)
    for (const path of kept.paths.slice(0, maxFiles)) lines.push(`- ${path}`)
    const more = kept.paths.length - maxFiles
    if (more > 0) lines.push(`- and ${String(more)} more`)
  }
  return lines.join('\n')
}

/**
 * The notice injected into an agent.
 * @param cause - what changed the files.
 * @param changed - the files that changed.
 * @param maxFiles - the most files each list of the note names.
 * @param kept - the files the project's history did not keep that were in the way and were moved, if any.
 * @returns the message.
 */
export function noteMessage(cause: NoteCause, changed: readonly ChangedFileView[], maxFiles: number, kept?: KeptFilesView): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: noteText(cause, changed, maxFiles, kept) }],
    source: { kind: 'project-history', form: 'notice', summary: summary(cause) },
  })
}

/** One of the latest prompts that changed a downloaded project. */
export interface HandoffEntry {
  /** The first line of the prompt. */
  readonly label: string
  /** When the version that ended its turn was saved, in milliseconds since the epoch. */
  readonly savedAt: number
  /** Name of the computer that saved it. */
  readonly deviceName: string
}

/**
 * The hand-off note's text.
 * @param entries - the latest prompts that changed the project, newest first.
 * @param maxEntries - the most prompts the note names.
 * @returns the text.
 */
export function handoffText(entries: readonly HandoffEntry[], maxEntries: number): string {
  const lines = ['This game project was downloaded to this computer from the user\'s account. '
    + 'Earlier work on it happened on other computers, in conversations that are not on this computer.']
  const shown = entries.slice(0, maxEntries)
  if (shown.length > 0) {
    lines.push('The latest requests that changed it, newest first:')
    for (const entry of shown) lines.push(`- ${timeText(entry.savedAt)} on "${entry.deviceName}": ${entry.label}`)
  }
  return lines.join('\n')
}

/**
 * The hand-off notice injected into the first agent of a downloaded project.
 * @param entries - the latest prompts that changed the project, newest first.
 * @param maxEntries - the most prompts the note names.
 * @returns the message.
 */
export function handoffMessage(entries: readonly HandoffEntry[], maxEntries: number): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: handoffText(entries, maxEntries) }],
    source: { kind: 'project-history', form: 'notice', summary: 'Game continued from another computer' },
  })
}

function opening(cause: NoteCause): string {
  switch (cause.kind) {
    case 'restore':
      return cause.files
        ? `The user restored files of this project from the version saved at ${timeText(cause.savedAt)}${quoted(cause.label)}.`
        : `The user restored this project to the version saved at ${timeText(cause.savedAt)}${quoted(cause.label)}.`
    case 'undo':
      return `The user undid the changes of the turn${quoted(cause.label)} in this project.`
    case 'sync':
      return `This project was updated to the newer version that the computer "${cause.deviceName}" saved at ${timeText(cause.savedAt)}${quoted(cause.label)}.`
  }
}

function summary(cause: NoteCause): string {
  switch (cause.kind) {
    case 'restore':
      return cause.files ? 'Files restored from an earlier version' : 'Project restored to an earlier version'
    case 'undo':
      return 'Turn undone'
    case 'sync':
      return 'Project updated from another computer'
  }
}

/** A time as `2026-12-11 14:02 UTC`. */
function timeText(time: number): string {
  return `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

function quoted(label: string): string {
  return label === '' ? '' : ` ("${label}")`
}
