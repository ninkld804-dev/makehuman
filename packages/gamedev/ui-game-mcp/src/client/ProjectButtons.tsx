/**
 * The buttons in the middle of a game project's tile in the projects view, which follow whether the project's folder
 * holds a game yet: the folder is read when the tile mounts, again whenever the window regains focus or becomes visible,
 * and, while it holds no game or cannot be read, 5 seconds after each read while the window shows, so that the tile
 * follows the user's agent as it begins the game. While the folder holds no game, the tile shows Start developing
 * alone, which opens Start developing's dialog (`StartDeveloping.tsx`); once it holds one, the Play button that another
 * plugin puts in `game-mcp.projects.play`, then Keep developing, which opens Keep developing's dialog
 * (`KeepDeveloping.tsx`). While the folder cannot be read the tile shows the Play button alone, and until the first read
 * settles it shows neither. A dialog stays open while the folder changes, and closes only when the user closes it.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { IconEditOutlineRegular, IconSparkleRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { GameProjectState } from '@deepseek-ai/dsh-game-mcp/types'
import { KeepDialog } from './KeepDeveloping.tsx'
import type { NS } from './locales.ts'
import type { AgentProjectOwner } from './projects.ts'
import { StartDialog } from './StartDeveloping.tsx'
import css from './ProjectButtons.module.css'

/** Registration-side operations of {@link ProjectButtons}. */
export interface ProjectButtonsInjected {
  /**
   * Read whether a game project's folder holds a game yet.
   * @param projectDir - absolute project folder.
   * @returns the folder's state; `unreadable` also stands for a read that failed.
   */
  readonly projectState: (projectDir: string) => Promise<GameProjectState>
  /**
   * Put text on the clipboard.
   * @param text - the prompt.
   * @returns whether the host accepted the write.
   */
  readonly copyText: (text: string) => Promise<boolean>
}

/** How long after a read that found no game, or no folder it could read, the tile reads again while the window shows. */
const REREAD_MS = 5000

/**
 * Follow whether a project's folder holds a game yet: read when the tile mounts, again whenever the window regains
 * focus or becomes visible, and, while the folder holds no game or cannot be read, {@link REREAD_MS} after each read
 * while the window shows. Only the latest read applies. A read that the registration could not complete, the Host's or
 * the connection's, resolves as `unreadable` and replaces the state like any other; only a read that rejects keeps the
 * state already read.
 * @param projectDir - absolute project folder.
 * @param read - the read.
 * @returns the folder's state, or undefined until the first read settles.
 */
function useProjectState(projectDir: string, read: ProjectButtonsInjected['projectState']): GameProjectState | undefined {
  const [state, setState] = useState<GameProjectState>()
  useEffect(() => {
    let current = true
    let reading = 0
    let again: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      clearTimeout(again)
      const turn = ++reading
      void read(projectDir).then((value) => {
        if (!current || turn !== reading) return
        setState(value)
        if (value !== 'started') again = setTimeout(visible, REREAD_MS)
      }, () => { /* A read that rejected leaves the buttons as they are until the window regains focus or becomes visible. */ })
    }
    const visible = (): void => { if (document.visibilityState === 'visible') load() }
    load()
    window.addEventListener('focus', load)
    document.addEventListener('visibilitychange', visible)
    return () => {
      current = false
      clearTimeout(again)
      window.removeEventListener('focus', load)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [projectDir, read])
  return state
}

/** Props of {@link ProjectButtons}. */
export interface ProjectButtonsProps extends ProjectButtonsInjected {
  /** The tile's project. */
  readonly project: AgentProjectOwner
  /** The name of the agent the user pastes into, or the copy's stand-in for it. */
  readonly agent: string
  /** The Play button, which shows once the project's folder holds a game or cannot be read. */
  readonly play: ReactNode
  readonly t: PropsLocale<typeof NS>['t']
}

/**
 * Render the buttons in the middle of one project's tile, and the dialogs they open.
 * @param props - the project, the agent's name, the Play button, the folder's read, the clipboard, and copy.
 * @returns the buttons that the folder's state calls for, and the dialog that the user opened.
 */
export function ProjectButtons({ project, agent, play, projectState, copyText, t }: ProjectButtonsProps) {
  const state = useProjectState(project.projectDir, projectState)
  const [dialog, setDialog] = useState<'start' | 'keep'>()
  const close = useCallback((): void => { setDialog(undefined) }, [])
  return <>
    {state === 'empty' && <button type="button" className={css.develop} aria-label={t('start.label', { title: project.title })}
      onClick={() => { setDialog('start') }}>
      <IconSparkleRegular size={16} />
      {t('start.button')}
    </button>}
    {(state === 'started' || state === 'unreadable') && play}
    {state === 'started' && <button type="button" className={css.develop} aria-label={t('keep.label', { title: project.title })}
      onClick={() => { setDialog('keep') }}>
      <IconEditOutlineRegular size={16} />
      {t('keep.button')}
    </button>}
    <StartDialog open={dialog === 'start'} onClose={close} project={project} agent={agent} copyText={copyText} t={t} />
    <KeepDialog open={dialog === 'keep'} onClose={close} project={project} agent={agent} copyText={copyText} t={t} />
  </>
}
