// @vitest-environment jsdom
/**
 * WASDEngine fork guard for the left sidebar's panels: Automation tasks, Code review, and IM bots show neither as rows,
 * with Code review's count, nor in the More menu, also when they register after the sidebar, while Plugins, other panels,
 * and every main panel stay; the hidden ids are the ones `ui-schedule`, the forge panel, and the IM connector register.
 * `wasdengine/FORK.md` (repository root) runs this spec after every upstream merge.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, within } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { ILayout, MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { apply, inject } from '../src/client/index.ts'
import { WASDENGINE_HIDDEN_PANELS } from '../src/client/wasdengine-hidden-panels.ts'

const runtimes = new Set<SlotTestRuntime>()

afterEach(async () => {
  try {
    for (const runtime of runtimes) await runtime.dispose()
  } finally {
    runtimes.clear()
    cleanup()
  }
})

// The jsdom environment replaces the URL global, so file paths resolve from this file's path string.
const read = (path: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), path), 'utf8')

/** Boot the sidebar beside a main column whose selected panel follows the layout's panel info. */
async function bench() {
  const runtime = await SlotTestRuntime.create()
  runtimes.add(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('en')
  const layout = {
    panelInfo: runtime.panelInfo,
    beginNavigation: vi.fn(() => new AbortController().signal),
    toggleSidebar: vi.fn(),
    selectPanel: vi.fn((activePanelId: MainPanelId | null) => { runtime.panelInfo.set({ activePanelId }) }),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
  } satisfies ILayout
  await runtime.mount({
    inject: ['slots'],
    apply(ctx: Context) {
      ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
      ctx.provide('layout', layout)
      ctx.provide('uiWorkspace', { startSession: vi.fn() } as never)
      ctx.provide('locale', locale)
      ctx.effect(() => locale.register('common', { zh: commonZh, en: commonEn }), 'hidden panels test: common locale')
      ctx.slots.installLocale(locale)
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'conversation' }, () => (
        <p>Conversation content</p>
      )))
    },
  })
  function Frame({ usePanelInfo, renderSlot }: PropsRuntime<'root'> & PropsRenderSlots<'sidebar' | 'main'>) {
    const activePanelId = usePanelInfo(info => info.activePanelId)
    return (
      <>
        <aside>{renderSlot('sidebar', { collapsed: false, width: 300, drawer: false, animating: false })}</aside>
        <main>{renderSlot('main', {}, { entryKey: activePanelId ?? 'conversation' })}</main>
      </>
    )
  }
  await runtime.root.declare({
    sidebar: { kind: 'single', scope: 'root' },
    main: { kind: 'keyed', scope: 'root' },
  }, Frame)
  await runtime.mount({ inject: [...inject], apply })
  return { runtime, layout, view: runtime.renderRoot() }
}

/** A More menu occupant that lists each entry it receives as one row. */
function ProbeActions({ entries, onOpen }: PropsRuntime<'sidebar.panellist.actions'>) {
  return entries.map(entry => (
    <button key={entry.id} type="button" role="menuitem" onClick={() => { onOpen(entry.id) }}>Open {entry.label}</button>
  ))
}

/** Register a panel's page, its row, and a count after the sidebar, as a plugin that loads later does. */
async function mountPanel(runtime: SlotTestRuntime, id: string, label: string, order: number) {
  const key = id as MainPanelId
  return runtime.mount({
    inject: ['slots'],
    apply(ctx: Context) {
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key }, () => <h1>{label} content</h1>))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        { name: 'sidebar.panellist', id: key, order, label }, () => <span aria-hidden="true" />,
      ))
      ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register(
        { name: 'sidebar.panellist.trailing', id: key }, () => <span data-panel-count={id} aria-hidden="true">2</span>,
      ))
    },
  })
}

describe('hidden sidebar panels', () => {
  it('leaves Automation tasks, Code review, and IM bots out of the rows and the More menu and keeps their main panels', async () => {
    const { runtime, layout, view } = await bench()
    await runtime.mount({
      inject: ['slots'],
      apply(ctx: Context) {
        ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register(
          { name: 'sidebar.panellist.actions', id: 'probe' }, ProbeActions,
        ))
      },
    })
    await mountPanel(runtime, 'plugins', 'Plugins', 0)
    await mountPanel(runtime, 'schedules', 'Automation tasks', 10)
    await mountPanel(runtime, 'forge-review', 'Code review', 20)
    await mountPanel(runtime, 'im-bots', 'IM bots', 25)
    await mountPanel(runtime, 'alpha', 'Alpha panel', 30)
    const navigation = await view.findByRole('navigation', { name: 'Global panels' })
    await within(navigation).findByRole('button', { name: 'Alpha panel' })
    expect(within(navigation).getByRole('button', { name: 'Plugins' })).toBeTruthy()
    expect(within(navigation).queryByRole('button', { name: 'Automation tasks' })).toBeNull()
    expect(within(navigation).queryByRole('button', { name: 'Code review' })).toBeNull()
    expect(within(navigation).queryByRole('button', { name: 'IM bots' })).toBeNull()
    expect(navigation.textContent).not.toContain('Automation tasks')
    expect(navigation.textContent).not.toContain('Code review')
    expect(navigation.textContent).not.toContain('IM bots')
    expect(view.container.querySelector('[data-panel-count="forge-review"]')).toBeNull()
    expect(view.container.querySelector('[data-panel-count="alpha"]')).not.toBeNull()

    fireEvent.click(within(navigation).getByRole('button', { name: 'More' }))
    const menu = within(view.getByRole('menu'))
    expect(menu.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Open Alpha panel'])

    expect(runtime.slots.entries('main').map(entry => entry.options.key))
      .toEqual(['conversation', 'plugins', 'schedules', 'forge-review', 'im-bots', 'alpha'])
    expect(layout.selectPanel).not.toHaveBeenCalled()
  })

  it('names the panels that ui-schedule, the forge panel, and the IM connector register', () => {
    const schedule = read('../../ui-schedule/src/client/index.ts')
    const forge = read('../../../experimental/client-ui-forge/src/client/review-page/review-mount.ts')
    const im = read('../../../experimental/client-ui-im-connector/src/client/mount.ts')
    expect(schedule).toMatch(/name: 'sidebar\.panellist',\s+id: PANEL_ID,/u)
    expect(forge).toMatch(/name: 'sidebar\.panellist', id: REVIEW_PANEL,/u)
    expect(im).toMatch(/name: 'sidebar\.panellist', id: PANEL_ID,/u)
    expect([
      /const PANEL_ID = '([\w-]+)' as MainPanelId/u.exec(schedule)?.[1],
      /export const REVIEW_PANEL = '([\w-]+)' as MainPanelId/u.exec(forge)?.[1],
      /export const PANEL_ID = '([\w-]+)' as MainPanelId/u.exec(im)?.[1],
    ]).toEqual(WASDENGINE_HIDDEN_PANELS)
  })
})
