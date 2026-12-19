// @vitest-environment jsdom
/**
 * The Play pill in the middle of a project's tile in the projects view: it names its project, waits while its
 * Playtest runs, and says why the game did not start, until the next Playtest.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-api-workspace-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameFailure } from '../src/client/actions.ts'
import { en } from '../src/client/locales.ts'
import { PlaytestAction, type PlaytestActionProps } from '../src/client/PlaytestAction.tsx'

afterEach(cleanup)

const t = makeTranslate(en)
const PROJECT = brandString<WorkspaceId>('workspace-asteroids')

/** A Playtest the test settles by hand. */
function deferred() {
  let settle: { resolve: (failure: GameFailure | undefined) => void; reject: (error: unknown) => void } | undefined
  const playtest = vi.fn((_workspaceId: WorkspaceId) => new Promise<GameFailure | undefined>((resolve, reject) => {
    settle = { resolve, reject }
  }))
  return {
    playtest,
    resolve: async (failure?: GameFailure) => { await act(async () => { settle?.resolve(failure) }) },
    reject: async (error: unknown) => { await act(async () => { settle?.reject(error) }) },
  }
}

function view(playtest: PlaytestActionProps['playtest']) {
  const props = {
    ...({} as GlobalStandardProps), workspaceId: PROJECT, projectDir: '/Users/me/Games/Asteroids', title: 'Asteroids', playtest, t,
  } as PlaytestActionProps
  render(<PlaytestAction {...props} />)
  return screen.getByRole('button', { name: 'Play Asteroids' })
}

it('plays the project once at a time and waits while its Playtest runs', async () => {
  const run = deferred()
  const button = view(run.playtest)
  expect(button.textContent).toBe(en['playtest.action'])
  expect(button.getAttribute('aria-busy')).toBe('false')
  fireEvent.click(button)
  expect(run.playtest).toHaveBeenCalledExactlyOnceWith(PROJECT)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(button.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(button)
  expect(run.playtest).toHaveBeenCalledOnce()
  await run.resolve()
  expect(button.getAttribute('aria-busy')).toBe('false')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('says why the game did not start, until the next Playtest', async () => {
  const run = deferred()
  const button = view(run.playtest)
  fireEvent.click(button)
  await run.resolve({ issue: 'noProject', message: 'no project.godot' })
  expect(screen.getByRole('alert').textContent).toBe(en['issue.noProject'])
  fireEvent.click(button)
  expect(screen.queryByRole('alert')).toBeNull()
  await run.reject(new Error('the Host refused the Session'))
  expect(screen.getByRole('alert').textContent).toBe('The action failed: the Host refused the Session')
  expect(button.getAttribute('aria-busy')).toBe('false')
})
