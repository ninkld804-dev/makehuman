/**
 * A game project's tile buttons for the specs: the project, its folder's state at each read, a Play button in place of
 * the Playtest plugin's, and the clipboard; and the prompt as a dialog shows it.
 */
import { act, render, within } from '@testing-library/react'
import { vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GameProjectState } from '@deepseek-ai/dsh-game-mcp/types'
import { en } from '../src/client/locales.ts'
import { ProjectButtons } from '../src/client/ProjectButtons.tsx'
import type { AgentProjectOwner } from '../src/client/projects.ts'

/** The English copy. */
export const t = makeTranslate(en)

/** The tile's project. */
export const project: AgentProjectOwner = {
  workspaceId: brandString<WorkspaceId>('workspace-dungeon'),
  projectDir: '/Users/me/Games/Dungeon Crawler Demo',
  title: 'Dungeon Crawler Demo',
}

/** The line of the project's prompts that points the agent at its folder. */
export const TOOLS = 'Use WASD Engine’s MCP tools on the game project in /Users/me/Games/Dungeon Crawler Demo, and pass that folder as '
  + 'project to each tool that takes one.'

/**
 * Render the project's tile buttons.
 * @param states - the folder's state at each read, the last one repeating.
 * @param accepted - whether the host accepts clipboard writes.
 * @returns the folder read and the clipboard write.
 */
export function mountButtons(states: readonly GameProjectState[], accepted = true) {
  let read = 0
  const projectState = vi.fn(async (_projectDir: string) => states[Math.min(read++, states.length - 1)] ?? 'unreadable')
  const copyText = vi.fn(async (_text: string) => accepted)
  render(<ProjectButtons project={project} agent="Claude Code" projectState={projectState} copyText={copyText} t={t}
    play={<button type="button">Play {project.title}</button>} />)
  return { projectState, copyText }
}

/** Let the folder's reads and the clipboard write settle. */
export async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0) }) })
}

/**
 * The prompt's sentence as a dialog shows it, with the mark where the user goes on.
 * @param dialog - the dialog.
 * @returns the sentence's text.
 */
export function shown(dialog: HTMLElement): string {
  const label = within(dialog).getByText(en['develop.promptLabel'])
  return label.parentElement?.querySelector('p:last-child')?.textContent ?? ''
}
