/**
 * WASD Engine: a panel selected with `supersede: false`, as the Desktop app's Play page is when a window starts, leaves
 * the pending navigation running; the user's own selections still supersede it.
 */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { describe, expect, it, vi } from 'vitest'
import { LayoutController } from '../src/client/service.ts'
import type { MainPanelId, PanelActions } from '../src/client/service.ts'

function fakePanels(): PanelActions {
  return {
    selectPanel: vi.fn(),
    retainMainPanels: vi.fn(),
    setSidebar: vi.fn(),
    toggleSidebar: vi.fn(),
    setViewportWidth: vi.fn(),
    setRightbar: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
  }
}

describe('LayoutController.selectPanel with supersede: false', () => {
  it('selects the panel and leaves the pending navigation running until a later selection supersedes it', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => true, createSnapshotStore({ activePanelId: null }))
    const restoration = service.beginNavigation()
    service.selectPanel('wasd-play' as MainPanelId, { supersede: false })
    expect(panels.selectPanel).toHaveBeenCalledExactlyOnceWith('wasd-play')
    expect(restoration.aborted).toBe(false)
    service.selectPanel(null, { supersede: true })
    expect(restoration.aborted).toBe(true)
    const next = service.beginNavigation()
    service.selectPanel('wasd-play' as MainPanelId)
    expect(next.aborted).toBe(true)
  })

  it('rejects an absent main entry without changing the selection', () => {
    const panels = fakePanels()
    const service = new LayoutController(panels, () => false, createSnapshotStore({ activePanelId: null }))
    const pending = service.beginNavigation()
    expect(() => { service.selectPanel('wasd-play' as MainPanelId, { supersede: false }) })
      .toThrow('main panel "wasd-play" is not registered')
    expect(panels.selectPanel).not.toHaveBeenCalled()
    expect(pending.aborted).toBe(false)
  })
})
