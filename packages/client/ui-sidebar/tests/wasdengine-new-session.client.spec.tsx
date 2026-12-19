// @vitest-environment jsdom
/**
 * WASDEngine fork guard for New Session in the left sidebar: while the introduction's saved workflow choice is `agent`,
 * the brand, the New Session bar, and the window-chrome seat offer no New Session and the shell's New Session action
 * starts none, and all of them come back once the choice changes. `wasdengine/FORK.md` (repository root) runs this spec
 * after every upstream merge.
 */
import type { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SlotTestRuntime } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { en as commonEn } from '@deepseek-ai/dsh-client-locale/src/locales/en.ts'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { ILayout } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { apply, inject } from '../src/client/index.ts'
import type { SidebarRootInjected } from '../src/client/contract/slots.ts'

const runtimes = new Set<SlotTestRuntime>()

afterEach(async () => {
  try {
    for (const runtime of runtimes) await runtime.dispose()
  } finally {
    runtimes.clear()
    cleanup()
    document.documentElement.removeAttribute('data-platform')
  }
})

/**
 * Boot the sidebar and the window-chrome seat on a Windows Desktop page, with the settings service's introduction form.
 * @param workflow - the saved workflow choice.
 * @returns the runtime, the form, and the Workspace navigation.
 */
async function bench(workflow: string) {
  document.documentElement.setAttribute('data-platform', 'win32')
  const runtime = await SlotTestRuntime.create()
  runtimes.add(runtime)
  const locale = new LocaleRuntime(runtime.ctx)
  locale.setLocale('en')
  const form = createSnapshotStore<{ readonly value?: { readonly workflow?: string | null } }>({ value: { workflow } })
  const uiWorkspace = { startSession: vi.fn() }
  const layout = {
    panelInfo: runtime.panelInfo,
    beginNavigation: vi.fn(() => new AbortController().signal),
    toggleSidebar: vi.fn(),
    selectPanel: vi.fn(),
    openRightbar: vi.fn(),
    closeRightbar: vi.fn(),
  } satisfies ILayout
  await runtime.mount({
    inject: ['slots'],
    apply(ctx: Context) {
      ctx.provide('shortcuts', { catalog: createSnapshotStore([]) } as never)
      ctx.provide('layout', layout)
      ctx.provide('uiWorkspace', uiWorkspace as never)
      ctx.provide('configForms', { get: () => form } as never)
      ctx.provide('locale', locale)
      ctx.effect(() => locale.register('common', { zh: commonZh, en: commonEn }), 'new session test: common locale')
      ctx.slots.installLocale(locale)
    },
  })
  function Frame({ renderSlot }: PropsRenderSlots<'sidebar' | 'shell.leading'>) {
    return (
      <>
        <header>{renderSlot('shell.leading', {})}</header>
        <aside>{renderSlot('sidebar', { collapsed: false, width: 300, drawer: false, animating: false })}</aside>
      </>
    )
  }
  await runtime.root.declare({
    'sidebar': { kind: 'single', scope: 'root' },
    'shell.leading': { kind: 'single', scope: 'root' },
  }, Frame)
  await runtime.mount({ inject: [...inject], apply })
  runtime.renderRoot()
  return { runtime, form, uiWorkspace }
}

/** The shell's injected actions, as the sidebar and the window-chrome seat receive them. */
function injected(runtime: SlotTestRuntime): SidebarRootInjected {
  const face = runtime.ctx.slots.entries('shell.leading')[0]?.inject
  if (typeof face !== 'function') throw new Error('the window-chrome seat has no injected actions')
  return face() as SidebarRootInjected
}

describe('New Session while the user builds games with another agent', () => {
  it('offers none from the brand, the bar, or the window-chrome seat, and the shell\'s action starts none', async () => {
    const { runtime, form, uiWorkspace } = await bench('agent')
    expect(screen.getByRole('button', { name: 'Open sidebar' })).toBeDefined()
    expect(screen.queryAllByRole('button', { name: 'New session' })).toEqual([])
    injected(runtime).startSession()
    expect(uiWorkspace.startSession).not.toHaveBeenCalled()

    // Building games with WASD Engine on its own brings every New Session back.
    form.set({ value: { workflow: 'standalone' } })
    await vi.waitFor(() => { expect(screen.getAllByRole('button', { name: 'New session' })).toHaveLength(3) })
    fireEvent.click(screen.getAllByRole('button', { name: 'New session' })[0]!)
    expect(uiWorkspace.startSession).toHaveBeenCalledTimes(1)
  })

  it('offers New Session before the user chose and to a user who builds games with WASD Engine on its own', async () => {
    const { runtime, uiWorkspace } = await bench('standalone')
    expect(screen.getAllByRole('button', { name: 'New session' })).toHaveLength(3)
    injected(runtime).startSession()
    expect(uiWorkspace.startSession).toHaveBeenCalledTimes(1)
  })
})
