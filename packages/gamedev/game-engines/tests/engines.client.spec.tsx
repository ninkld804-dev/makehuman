// @vitest-environment jsdom
/**
 * What the player sees of the choice of game engines: each engine's status with the step that only the player can take,
 * the introduction's cards, either or both of which they pick, and the switches in Settings › General, of which one
 * stays on.
 */
import { createRef } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { EngineStatus, engineStatusText, NEEDS } from '../src/client/EngineStatus.tsx'
import { EnginesRow, type EnginesRowProps } from '../src/client/EnginesRow.tsx'
import { EnginesStep, type EnginesStepProps } from '../src/client/EnginesStep.tsx'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import type { EnginesSnapshot } from '../src/client/model.ts'
import type { GameEngineId, GameEngineInstallProgress, GameEngineView } from '../src/types.ts'

afterEach(() => { cleanup() })

const t = makeTranslate(en)
const GODOT: GameEngineView = { id: 'godot', state: 'missing' }
const TERMS = { version: '2026-12-10', url: 'https://www.unrealengine.com/en-US/eula/unreal' }
const UNREAL: GameEngineView = { id: 'unreal', state: 'missing', version: '5.9', needs: 'engine' }

/** A snapshot of the Host's choice over two engines. */
function chosen(
  engines: readonly GameEngineId[] | null, extra: Partial<EnginesSnapshot> = {}, views: readonly GameEngineView[] = [GODOT, UNREAL],
): EnginesSnapshot {
  return { view: { chosen: engines, engines: views }, picked: null, saveFailed: false, unavailable: false, ...extra }
}

/** The snapshot before the Host's first view. */
const UNREAD: EnginesSnapshot = { view: null, picked: null, saveFailed: false, unavailable: false }

describe('an engine\'s status', () => {
  const progress = (value: GameEngineInstallProgress): GameEngineView => ({ id: 'godot', state: 'installing', progress: value })

  it.each<[string, GameEngineView]>([
    ['Not available on this computer yet', { id: 'unreal', state: 'unsupported' }],
    ['Installs when you pick it', GODOT],
    ['Install version 5.9 from Epic Games. WASD Engine finds it by itself.', UNREAL],
    ['Install Xcode from the App Store and open it once.', { id: 'unreal', state: 'missing', needs: 'xcode' }],
    [
      'Install or update Visual Studio with the workloads for C++ desktop apps, C++ games, and .NET desktop apps, and the individual component MSVC Build Tools v14.50 for x64/x86.',
      { id: 'unreal', state: 'missing', needs: 'visualStudio' },
    ],
    ['Installing…', { id: 'godot', state: 'installing' }],
    ['Installing…', progress({ phase: 'downloading' })],
    ['Installing…', progress({ phase: 'downloading', receivedBytes: 5, totalBytes: 0 })],
    ['Downloading… 0%', progress({ phase: 'downloading', totalBytes: 200 })],
    ['Downloading… 33%', progress({ phase: 'downloading', receivedBytes: 67, totalBytes: 200 })],
    ['Downloading… 100%', progress({ phase: 'downloading', receivedBytes: 201, totalBytes: 200 })],
    ['Checking the download…', progress({ phase: 'verifying' })],
    ['Unpacking…', progress({ phase: 'extracting' })],
    ['Epic Games is installing it…', progress({ phase: 'external' })],
    ['Getting it ready for WASD Engine…', progress({ phase: 'preparing' })],
    ['Installed', { id: 'godot', state: 'ready' }],
    ['Version 4.8 installed', { id: 'godot', state: 'ready', version: '4.8' }],
    ['Could not be installed: No space left.', { id: 'godot', state: 'failed', message: 'No space left.' }],
    [
      'WASD Engine installs its own build of Unreal Engine, a fork that it maintains independently of Epic Games. To install it, accept Epic\'s license, which also applies to your games.',
      { id: 'unreal', state: 'missing', needs: 'agreement', terms: TERMS },
    ],
    [
      'WASD Engine installs its own build of Unreal Engine, a fork that it maintains independently of Epic Games: about 5 GB to download. To install it, accept Epic\'s license, which also applies to your games.',
      { id: 'unreal', state: 'missing', needs: 'agreement', terms: TERMS, downloadBytes: 4_100_000_000 },
    ],
    [
      'Version 5.9.0 installed: WASD Engine\'s own build, a fork of Unreal Engine maintained independently of Epic Games.',
      { id: 'unreal', state: 'ready', version: '5.9.0', terms: TERMS },
    ],
  ])('reads "%s"', (text, engine) => {
    expect(engineStatusText(engine, t)).toBe(text)
  })

  it('names no version and no reason that the Host left out', () => {
    expect(engineStatusText({ id: 'unreal', state: 'missing', needs: 'engine' }, t)).toBe('Install version  from Epic Games. WASD Engine finds it by itself.')
    expect(engineStatusText({ id: 'godot', state: 'failed' }, t)).toBe('Could not be installed: ')
  })

  it('draws the progress of a download whose size is known, and of nothing else', () => {
    const bar = (engine: GameEngineView): string | undefined => {
      cleanup()
      const { container } = render(<EngineStatus engine={engine} chosen install={vi.fn()} accept={vi.fn()} t={t} />)
      return container.querySelector<HTMLElement>('[aria-hidden="true"] > span')?.style.width
    }
    expect(bar(progress({ phase: 'downloading', receivedBytes: 50, totalBytes: 200 }))).toBe('25%')
    expect(bar(progress({ phase: 'downloading', receivedBytes: 50 }))).toBeUndefined()
    expect(bar(progress({ phase: 'extracting', receivedBytes: 50, totalBytes: 200 }))).toBeUndefined()
    expect(bar(GODOT)).toBeUndefined()
  })

  it('offers what only the player can do, and only for an engine they chose', () => {
    const install = vi.fn()
    const show = (engine: GameEngineView, isChosen: boolean): HTMLElement => {
      cleanup()
      return render(<EngineStatus engine={engine} chosen={isChosen} install={install} accept={vi.fn()} t={t} />).container
    }
    const failed: GameEngineView = { id: 'godot', state: 'failed', message: 'No space left.\nFree some.' }
    const xcode: GameEngineView = { id: 'unreal', state: 'missing', needs: 'xcode' }
    const visualStudio: GameEngineView = { id: 'unreal', state: 'missing', needs: 'visualStudio' }
    for (const engine of [failed, UNREAL, xcode, visualStudio]) expect(show(engine, false).querySelector('a, button')).toBeNull()

    show(failed, true)
    // The line is cut after its first lines; the hover text holds all of it.
    expect(screen.getByRole('alert').title).toBe('No space left.\nFree some.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(install).toHaveBeenCalledExactlyOnceWith('godot')

    show(UNREAL, true)
    expect(screen.getByRole('status').hasAttribute('title')).toBe(false)
    const links = [screen.getByRole('link', { name: 'Get it from Epic Games' })]
    show(xcode, true)
    links.push(screen.getByRole('link', { name: 'Get Xcode' }))
    show(visualStudio, true)
    links.push(screen.getByRole('link', { name: 'Get Visual Studio' }))
    expect(links.map(link => [link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')])).toEqual(
      [NEEDS.engine, NEEDS.xcode, NEEDS.visualStudio].map(({ url }) => [url, '_blank', 'noreferrer noopener']),
    )
  })

  it('links Epic\'s license of WASD Engine\'s own build, and accepts it only for the user who chose the engine', () => {
    const accept = vi.fn()
    const show = (engine: GameEngineView, isChosen: boolean): void => {
      cleanup()
      render(<EngineStatus engine={engine} chosen={isChosen} install={vi.fn()} accept={accept} t={t} />)
    }
    const agreement: GameEngineView = { id: 'unreal', state: 'missing', needs: 'agreement', terms: TERMS }
    show(agreement, false)
    expect(screen.getByRole('link', { name: 'Read Epic\'s license' }).getAttribute('href')).toBe(TERMS.url)
    expect(screen.queryByRole('button')).toBeNull()
    show(agreement, true)
    fireEvent.click(screen.getByRole('button', { name: 'Accept and install' }))
    expect(accept).toHaveBeenCalledExactlyOnceWith('unreal', '2026-12-10')
    // Once installed, the build keeps its license's link.
    show({ id: 'unreal', state: 'ready', version: '5.9.0', terms: TERMS }, true)
    expect(screen.getByRole('link', { name: 'Read Epic\'s license' }).getAttribute('href')).toBe(TERMS.url)
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('the introduction\'s step', () => {
  const classNames: EnginesStepProps['classNames'] = {
    content: 'content', copy: 'copy', subtitle: 'subtitle', cards: 'cards', card: 'card', selected: 'selected', cardTop: 'cardTop',
    cardCheckbox: 'cardCheckbox', indicator: 'indicator', cardTitle: 'cardTitle', cardDescription: 'cardDescription',
    primaryAction: 'primaryAction', action: 'action',
  }

  function step(snapshot: EnginesSnapshot, props: Partial<Pick<EnginesStepProps, 'busy' | 'classNames'>> = {}) {
    const store = createSnapshotStore(snapshot)
    const operations = { next: vi.fn(), toggle: vi.fn(), install: vi.fn(), accept: vi.fn() }
    const heading = createRef<HTMLHeadingElement>()
    const element = (busy: boolean) => <EnginesStep {...{} as EnginesStepProps} heading={heading} headingId="title" classNames={classNames} {...props}
      busy={busy} useEngines={bindSnapshotSelector(store)} t={t} {...operations} />
    const view = render(element(props.busy ?? false))
    return { ...view, ...operations, heading, card: (id: GameEngineId) => view.container.querySelector<HTMLElement>(`[data-engine="${id}"]`)! }
  }

  it('shows a card for each engine, with its words and status, under the introduction\'s heading', () => {
    const { heading, card, container } = step(chosen(['unreal']))
    expect(heading.current).toBe(screen.getByRole('heading', { level: 1, name: 'Choose your game engine' }))
    expect(heading.current?.id).toBe('title')
    expect([...container.querySelectorAll('.cards > .card')].map(element => element.querySelector('.cardTitle')?.textContent)).toEqual(['Godot', 'Unreal Engine'])
    expect(within(card('godot')).getByRole('status').textContent).toBe('Installs when you pick it')
    expect(within(card('unreal')).getByRole('link', { name: 'Get it from Epic Games' })).not.toBeNull()
    expect([card('godot'), card('unreal')].map(element => element.classList.contains('selected'))).toEqual([false, true])
    expect(screen.getAllByRole('checkbox').map(box => [box.getAttribute('aria-label'), (box as HTMLInputElement).checked])).toEqual([
      ['Godot', false], ['Unreal Engine', true],
    ])
  })

  it('draws Epic\'s Unreal Engine icon with Epic\'s trademark notice in Epic\'s English, and no notice without that card', () => {
    const { card, container } = step(chosen(null))
    expect(card('unreal').querySelector('img')?.getAttribute('src')).toMatch(/unreal-engine\.png$/u)
    const notice = container.querySelector('p[lang="en"]')
    expect(notice?.textContent).toBe('Unreal®, Unreal Engine®, and the Unreal Engine® logo are trademarks or registered trademarks of Epic Games, Inc. in the United States of America and elsewhere. Other brands or product names are the trademarks of their respective owners.')
    expect([zh, ja, es, fr, de, ru, pt].map(copy => copy['unreal.notice'])).toEqual(Array(7).fill(en['unreal.notice']))
    cleanup()
    expect(step(chosen(null, {}, [GODOT])).container.querySelector('p[lang="en"]')).toBeNull()
    cleanup()
    expect(step(UNREAD).container.querySelector('p[lang="en"]')).toBeNull()
  })

  it('turns an engine on and off with its checkbox, and offers Continue once one is picked', () => {
    const none = step(chosen(null))
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unreal Engine' }))
    expect(none.toggle).toHaveBeenCalledExactlyOnceWith('unreal')
    cleanup()
    // The pick shows before the Host confirms it.
    const picked = step(chosen(null, { picked: ['godot', 'unreal'] }))
    expect(screen.getAllByRole<HTMLInputElement>('checkbox').map(box => box.checked)).toEqual([true, true])
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(picked.next).toHaveBeenCalledOnce()
    cleanup()
    step(chosen(['godot'], { picked: [] }))
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
  })

  it('puts Continue in the row under the page when the introduction passes one', () => {
    const own = step(chosen(['godot']))
    expect(own.container.querySelector('.primaryAction button')?.textContent).toBe('Continue')
    cleanup()
    const row = step(chosen(['godot']), { classNames: { ...classNames, forward: 'forward' } })
    expect(row.container.querySelector('.forward button')?.textContent).toBe('Continue')
    expect(row.container.querySelector('.primaryAction')).toBeNull()
  })

  it('waits while the introduction saves', () => {
    const { next, toggle } = step(chosen(['godot']), { busy: true })
    const forward = screen.getByRole('button', { name: 'Continue' })
    expect(forward.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(forward)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unreal Engine' }))
    expect(next).not.toHaveBeenCalled()
    expect(toggle).not.toHaveBeenCalled()
  })

  it('offers no checkbox for an engine that does not run here, and goes on without a pick where none does', () => {
    const windows: GameEngineView = { id: 'unreal', state: 'unsupported' }
    const one = step(chosen(null, {}, [GODOT, windows]))
    expect(screen.getAllByRole('checkbox').map(box => box.getAttribute('aria-label'))).toEqual(['Godot'])
    expect(one.card('unreal').hasAttribute('data-unsupported')).toBe(true)
    expect(one.card('godot').hasAttribute('data-unsupported')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull()
    cleanup()
    const none = step(chosen(null, {}, [{ id: 'godot', state: 'unsupported' }, windows]))
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(none.next).toHaveBeenCalledOnce()
  })

  it('shows its heading alone before the first view, and says when a pick was not saved', () => {
    const { container } = step(UNREAD)
    expect(container.querySelectorAll('.card')).toHaveLength(0)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    step(chosen(null, { saveFailed: true }))
    expect(screen.getByRole('alert').textContent).toBe('Your choice could not be saved. Try again.')
  })

  it('goes on without a pick while the engines cannot be read', () => {
    const { container, next } = step({ ...UNREAD, unavailable: true })
    expect(container.querySelectorAll('.card')).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toBe('The engines could not be loaded. You can go on and choose one later in Settings → General.')
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(next).toHaveBeenCalledOnce()
  })
})

describe('the row in Settings › General', () => {
  function row(snapshot: EnginesSnapshot) {
    const operations = { toggle: vi.fn(), install: vi.fn(), accept: vi.fn() }
    const useEngines = bindSnapshotSelector(createSnapshotStore(snapshot))
    const view = render(<EnginesRow {...{} as EnginesRowProps} useEngines={useEngines} t={t} {...operations} />)
    return { ...view, ...operations }
  }
  const switches = () => screen.getAllByRole<HTMLButtonElement>('switch')
    .map(control => ({ label: control.getAttribute('aria-label'), on: control.getAttribute('aria-checked') === 'true', locked: control.disabled, title: control.title }))

  it('shows nothing before the Host\'s first view, and nothing while no plugin provides an engine', () => {
    expect(row(UNREAD).container.childElementCount).toBe(0)
    cleanup()
    expect(row(chosen(null, {}, [])).container.childElementCount).toBe(0)
  })

  it('keeps the last engine on, and turns the others on and off', () => {
    const one = row(chosen(['godot']))
    expect(switches()).toEqual([
      { label: 'Build games with Godot', on: true, locked: true, title: 'One engine stays on.' },
      { label: 'Build games with Unreal Engine', on: false, locked: false, title: '' },
    ])
    fireEvent.click(screen.getByRole('switch', { name: 'Build games with Unreal Engine' }))
    expect(one.toggle).toHaveBeenCalledExactlyOnceWith('unreal')
    cleanup()
    const both = row(chosen(['godot', 'unreal']))
    expect(switches().map(control => [control.on, control.locked])).toEqual([[true, false], [true, false]])
    fireEvent.click(screen.getByRole('switch', { name: 'Build games with Godot' }))
    expect(both.toggle).toHaveBeenCalledExactlyOnceWith('godot')
  })

  it('shows both off before a choice, and turns no engine on that does not run here, but off', () => {
    row(chosen(null))
    expect(switches().map(control => [control.on, control.locked])).toEqual([[false, false], [false, false]])
    cleanup()
    const unsupported: readonly GameEngineView[] = [{ id: 'godot', state: 'ready', version: '4.8' }, { id: 'unreal', state: 'unsupported' }]
    row(chosen(['godot'], {}, unsupported))
    expect(switches().map(control => [control.on, control.locked])).toEqual([[true, true], [false, true]])
    cleanup()
    // As after a profile moved from a Mac to another computer.
    row(chosen(['godot', 'unreal'], {}, unsupported))
    expect(switches().map(control => [control.on, control.locked])).toEqual([[true, false], [true, false]])
  })

  it('shows each engine\'s status with its step, and says when a change was not saved', () => {
    const { container, install } = row(chosen(['godot'], { saveFailed: true }, [{ id: 'godot', state: 'failed', message: 'No space left.' }, UNREAL]))
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Could not be installed: No space left.', 'Your choice could not be saved. Try again.'])
    fireEvent.click(within(container.querySelector<HTMLElement>('[data-engine="godot"]')!).getByRole('button', { name: 'Try again' }))
    expect(install).toHaveBeenCalledExactlyOnceWith('godot')
    expect(within(container.querySelector<HTMLElement>('[data-engine="unreal"]')!).queryByRole('link')).toBeNull()
  })
})

describe('the copy', () => {
  it('has every key in every language with the same placeholders', () => {
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1] as string).sort()
    for (const dictionary of [zh, ja, es, fr, de, ru, pt]) {
      expect(Object.keys(dictionary).sort()).toEqual(Object.keys(en).sort())
      for (const [key, text] of Object.entries(en)) {
        expect(placeholders(dictionary[key as keyof typeof en]), key).toEqual(placeholders(text))
      }
    }
  })
})
