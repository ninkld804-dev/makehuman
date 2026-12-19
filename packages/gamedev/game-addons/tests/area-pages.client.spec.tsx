// @vitest-environment jsdom
/**
 * The add-ons' pages on each part of a game (areas.ts): every add-on of the shipped catalog belongs to exactly one part.
 * The Desktop introduction's page shows the parts in order, then the pages on playing together online and on sharing
 * with their ways side by side, turns to the next one, and leaves after the last, with its
 * Continue in the introduction's forward row when the introduction gives one; the Your games section shows the slides
 * on playing together online, on voice chat, whose names lie over what its map draws for them, and on sharing, with
 * their ways, then every part's slide, in a row that scrolls sideways,
 * with a pill for each slide that scrolls to it and shows which slide is in view, and on each slide prompts for the
 * agent that copy on a click. A compare frame's divider follows its range,
 * the Audio frame's sounds play one version at a time from copies of their files in memory, which a sound's first play
 * makes, or from the Host when a copy fails, and the add-ons wait for the catalog, which loads once and is
 * read again after a failure; a list longer than two rows folds until its button opens it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRef, useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { createAreaCatalog } from '../src/client/area-catalog.ts'
import { AreaShowcase, type AreaShowcaseProps } from '../src/client/AreaShowcase.tsx'
import { AREA_ADDON_COUNT, AREA_PROMPTS, AREAS, INTRODUCTION_AREAS, SHOWCASE_AREAS } from '../src/client/areas.ts'
import { en } from '../src/client/locales.ts'
import { OnboardingAreas, type OnboardingAreasProps } from '../src/client/OnboardingAreas.tsx'
import type { GameAddonsCatalogView, GameAddonView } from '../src/types.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const t = makeTranslate(en)

/** The shipped catalog, as `shipped-catalog.ts` names it; under jsdom only the spec's own URL converts to a path. */
const CATALOG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../bundle/web-app/wasdengine/addons')

/**
 * The ids of the shipped catalog's add-ons, read from its folders because the catalog loader belongs to the Host
 * program: each folder that holds an `addon.json`, whose id the loader requires to equal the folder's name.
 * @returns the add-on ids.
 */
function shippedAddonIds(): string[] {
  return readdirSync(CATALOG_DIR, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(CATALOG_DIR, entry.name, 'addon.json')))
    .map(entry => entry.name)
}

/** The icon of the first add-on of the first part; the others show their letter. */
const ICON = 'data:image/png;base64,aWNvbg=='

function addonView(id: string): GameAddonView {
  return {
    id, title: `Title ${id}`, host: 'godot', version: '1.0', category: 'gameplay', cue: `${id} in a few words`, summary: `Summary of ${id}.`,
    useWhen: `${id} use.`, tags: [], stages: ['content'], license: 'MIT', homepage: `https://example.test/${id}`, bytes: 1024,
    conflicts: [], allowed: true,
  }
}

function catalogView(): GameAddonsCatalogView {
  return { addons: AREAS.flatMap(area => area.addons).map(addonView), icons: { [AREAS[0].addons[0]!]: ICON } }
}

/** The media elements that the page started, in order, the files it copied, and the copies' URLs it revoked. */
let played: HTMLMediaElement[] = []
let copied: string[] = []
let revoked: string[] = []

/** The Voice sound's files on the Host. */
const VOICE_CLIPS = AREAS.flatMap(area => area.kind === 'listen' ? area.sounds : []).find(sound => sound.key === 'voice')!.clips

/**
 * Stub playback, where a clip plays from its `play()` until its `pause()`, and copying a file into memory, where the
 * copies' URLs count up from `blob:copy-1`. The `pause` event, which a browser sends later, is the spec's to send.
 */
function stubPlayback(): void {
  played = []
  copied = []
  revoked = []
  const playing = new Set<HTMLMediaElement>()
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    copied.push(url)
    return Promise.resolve(copyOf(url))
  }))
  let made = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { made += 1; return `blob:copy-${made}` })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => { revoked.push(url) })
  vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    played.push(this)
    playing.add(this)
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    playing.delete(this)
  })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
}

/**
 * The answer to a request for a file to copy.
 * @param url - the file.
 * @returns a response whose body names the file.
 */
function copyOf(url: string): Response {
  return { ok: true, status: 200, blob: () => Promise.resolve(new Blob([url])) } as Response
}

/** Let the files that the page asked for arrive. */
async function copiesArrive(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
}

/** The introduction's page on one part, with the catalog read through `read`. */
function pages(options: { readonly page?: number; readonly busy?: boolean } = {}) {
  const read = vi.fn(() => Promise.resolve<GameAddonsCatalogView | undefined>(catalogView()))
  const setPage = vi.fn<(page: number) => void>()
  const next = vi.fn<() => void>()
  const props: OnboardingAreasProps = {
    ...({} as OnboardingAreasProps),
    heading: createRef<HTMLHeadingElement>(), headingId: 'intro-title', busy: options.busy ?? false, page: options.page ?? 0,
    setPage, next, classNames: { copy: 'intro-copy', subtitle: 'intro-subtitle', action: 'intro-action' },
    useCatalog: bindSnapshotSelector(createAreaCatalog(read)), t,
  }
  const view = render(<OnboardingAreas {...props} />)
  return { view, read, setPage, next }
}

/** The Your games section, with the catalog read through `read` and the clipboard written through `copyText`. */
function showcase(
  read = vi.fn(() => Promise.resolve<GameAddonsCatalogView | undefined>(catalogView())),
  copyText = vi.fn(async (_text: string) => true),
) {
  const props: AreaShowcaseProps = {
    ...({} as AreaShowcaseProps), useCatalog: bindSnapshotSelector(createAreaCatalog(read)), copyText, t,
  }
  render(<AreaShowcase {...props} />)
  return { read, copyText }
}

// jsdom lays nothing out, so it has no scrolling; a part's pill scrolls the row of slides.
const scrollTo = vi.fn()
Element.prototype.scrollTo = scrollTo

const row = (): HTMLElement => screen.getByRole('list', { name: en['areas.slides'] })

/**
 * A slide of Your games.
 * @param key - the part, or a slide before the parts.
 * @returns the slide's article, named by its title.
 */
function slide(key: (typeof SHOWCASE_AREAS)[number]['key']): HTMLElement {
  return screen.getByRole('article', { name: en[`areas.${key}.title`] })
}

const heading = (): HTMLElement => screen.getByRole('heading', { level: 1 })

it('lists every add-on of the shipped catalog on exactly one part, and names on each Gameplay note add-ons of its part', () => {
  const shipped = shippedAddonIds()
  const listed = AREAS.flatMap(area => area.addons)
  expect(new Set(listed).size).toBe(listed.length)
  expect([...listed].sort()).toEqual(shipped.sort())
  expect(AREA_ADDON_COUNT).toBe(shipped.length)
  for (const area of AREAS) {
    // A part shows its tools or its add-ons: Audio's work is the tools'.
    expect(area.tools.length === 0 || area.addons.length === 0).toBe(true)
    if (area.kind !== 'callouts') continue
    for (const callout of area.callouts) {
      expect(callout.addons.length).toBeGreaterThan(0)
      for (const id of callout.addons) expect(area.addons).toContain(id)
    }
  }
})

it('shows a page for each part, then multiplayer and sharing, whose Continue turns the page and, on the last, leaves', async () => {
  expect(INTRODUCTION_AREAS.slice(0, AREAS.length)).toEqual(AREAS)
  expect(INTRODUCTION_AREAS.slice(AREAS.length).map(area => area.key)).toEqual(['multiplayer', 'sharing'])
  const first = pages()
  await act(async () => {})
  expect(heading().textContent).toBe(en['areas.environments.title'])
  expect(heading().id).toBe('intro-title')
  expect(document.activeElement).toBe(heading())
  expect(heading().parentElement?.className).toContain('intro-copy')
  expect(screen.getByText(en['areas.environments.pitch']).className).toBe('intro-subtitle')
  expect(screen.getByText(`1 of ${INTRODUCTION_AREAS.length}`)).toBeTruthy()
  const proceed = screen.getByRole('button', { name: en['areas.continue'] })
  expect(proceed.className).toContain('intro-action')
  fireEvent.click(proceed)
  expect(first.setPage).toHaveBeenCalledWith(1)
  expect(first.next).not.toHaveBeenCalled()
  expect(first.read).toHaveBeenCalledOnce()
  cleanup()

  const last = pages({ page: INTRODUCTION_AREAS.length - 1 })
  expect(heading().textContent).toBe(en['areas.sharing.title'])
  expect(screen.getByText(`${INTRODUCTION_AREAS.length} of ${INTRODUCTION_AREAS.length}`)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en['areas.continue'] }))
  expect(last.next).toHaveBeenCalledOnce()
  expect(last.setPage).not.toHaveBeenCalled()
})

it('shows only the frame of the page it turns to', async () => {
  const useCatalog = bindSnapshotSelector(createAreaCatalog(() => Promise.resolve<GameAddonsCatalogView | undefined>(catalogView())))
  const headingRef = createRef<HTMLHeadingElement>()
  const classNames = { copy: 'intro-copy', subtitle: 'intro-subtitle', action: 'intro-action' }
  function Turning() {
    const [page, setPage] = useState(0)
    return <OnboardingAreas {...({} as OnboardingAreasProps)} heading={headingRef} headingId="intro-title" busy={false}
      page={page} setPage={setPage} next={() => {}} classNames={classNames} useCatalog={useCatalog} t={t} />
  }
  render(<Turning />)
  await act(async () => {})
  for (const [index, area] of INTRODUCTION_AREAS.entries()) {
    expect(heading().textContent).toBe(en[`areas.${area.key}.title`])
    // Every frame declines the window drag, so this counts the frames on the page.
    expect(document.querySelectorAll('[data-window-drag-exclude]')).toHaveLength(1)
    if (index < INTRODUCTION_AREAS.length - 1) fireEvent.click(screen.getByRole('button', { name: en['areas.continue'] }))
  }
})

it('shows Continue in the introduction\'s forward row while the introduction gives one, and in its own row otherwise', () => {
  const useCatalog = bindSnapshotSelector(createAreaCatalog(() => Promise.resolve<GameAddonsCatalogView | undefined>(catalogView())))
  const classNames = { copy: 'intro-copy', subtitle: 'intro-subtitle', action: 'intro-action' }
  const page = (forward: string | undefined) => <OnboardingAreas {...({} as OnboardingAreasProps)} heading={createRef<HTMLHeadingElement>()}
    headingId="intro-title" busy={false} page={0} setPage={() => {}} next={() => {}} classNames={{ ...classNames, forward }}
    useCatalog={useCatalog} t={t} />
  const view = render(page('intro-forward'))
  const row = (): string | undefined => screen.getByRole('button', { name: en['areas.continue'] }).parentElement?.className
  expect(row()).toBe('intro-forward')
  view.rerender(page(undefined))
  expect(row()).not.toBe('intro-forward')
  expect(row()).toBeTruthy()
})

it('shows the last page for a page past the last and sets the page to it, and waits while the introduction is busy', () => {
  const back = pages({ page: Number.POSITIVE_INFINITY })
  expect(heading().textContent).toBe(en['areas.sharing.title'])
  expect(back.setPage).toHaveBeenCalledWith(INTRODUCTION_AREAS.length - 1)
  cleanup()

  const busy = pages({ busy: true })
  const proceed = screen.getByRole('button', { name: en['areas.continue'] })
  expect(proceed.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(proceed)
  expect(busy.setPage).not.toHaveBeenCalled()
  expect(busy.next).not.toHaveBeenCalled()
})

it('shows the Your games section with every slide in a row, each with its frame and its add-ons from the catalog', async () => {
  const { read } = showcase()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(en['areas.heading'])
  expect(screen.getByText(new RegExp(`and ${AREA_ADDON_COUNT} proven add-ons`))).toBeTruthy()
  const titles = SHOWCASE_AREAS.map(area => en[`areas.${area.key}.title`])
  expect(titles.slice(0, 3)).toEqual([en['areas.multiplayer.title'], en['areas.voice.title'], en['areas.sharing.title']])
  expect(SHOWCASE_AREAS.slice(3)).toEqual(AREAS)
  const parts = within(screen.getByRole('navigation', { name: en['areas.list'] })).getAllByRole('button')
  expect(parts.map(part => part.textContent)).toEqual(titles)
  expect(parts.map(part => part.getAttribute('aria-current'))).toEqual(titles.map((_title, index) => index === 0 ? 'true' : null))
  expect(parts.map(part => document.getElementById(part.getAttribute('aria-controls') ?? '')?.parentElement)).toEqual(titles.map(() => row()))
  // One slide for each, in order, each named by its title.
  expect(Array.from(row().children, item => within(item as HTMLElement).getByRole('article').getAttribute('aria-labelledby'))
    .map(id => document.getElementById(id ?? '')?.textContent)).toEqual(titles)
  const environments = slide('environments')
  expect(within(environments).getByRole('heading', { level: 3 }).textContent).toBe(en['areas.environments.title'])
  expect(within(environments).getByText(en['areas.environments.pitch'])).toBeTruthy()
  // The chips wait for the catalog's names.
  expect(within(environments).getByText(en['areas.addons']).nextElementSibling?.tagName).toBe('UL')
  await act(async () => {})
  // In the part's order, each named by its title: its icon, or the title's letter while it has none, is decorative.
  const addons = AREAS[0].addons
  const links = within(environments).getAllByRole('link')
  expect(links.map(link => link.getAttribute('href'))).toEqual(addons.map(id => `https://example.test/${id}`))
  expect(addons.map(id => within(environments).getByRole('link', { name: `Title ${id}` }))).toEqual(links)
  expect(links[0]?.getAttribute('target')).toBe('_blank')
  expect(links[0]?.getAttribute('title')).toBe(`Summary of ${addons[0]}.`)
  expect(links[0]?.querySelector('img')?.getAttribute('src')).toBe(ICON)
  expect(links[1]?.querySelector('img')).toBeNull()
  expect(read).toHaveBeenCalledOnce()

  // Audio's tools, then the Gameplay notes, which name their add-ons.
  expect(within(slide('audio')).getAllByRole('link').map(link => link.textContent)).toEqual(['ElevenLabs', 'SuperCollider'])
  const notes = within(slide('gameplay')).getByRole('list', { name: t('areas.callouts', { title: en['areas.gameplay.title'] }) })
  expect(within(notes).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    `${en['areas.gameplay.quests']}with Title godot-state-charts`, `${en['areas.gameplay.people']}with Title beehave`,
    `${en['areas.gameplay.items']}with Title gloot`, `${en['areas.gameplay.conversations']}with Title dialogue-manager`,
  ])
})

it('scrolls the row to a slide from its pill, and marks the pill of the slide in view', () => {
  // jsdom lays nothing out: the row shows 700px of its 5,100px, and each slide is 620px wide, 640px from the next.
  let scrolled = 0
  let shownWidth = 700
  const isRow = (element: Element): boolean => element.getAttribute('aria-label') === en['areas.slides']
  const place = (element: Element): number => element.parentElement !== null && isRow(element.parentElement)
    ? Array.from(element.parentElement.children).indexOf(element)
    : -1
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return Math.max(place(this), 0) * 640
  })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const index = place(this)
    const left = isRow(this) ? 0 : index * 640 - scrolled
    const width = isRow(this) ? shownWidth : index === -1 ? 0 : 620
    return { left, right: left + width, top: 0, bottom: 600, width, height: 600, x: left, y: 0, toJSON: () => ({}) }
  })
  vi.spyOn(Element.prototype, 'scrollLeft', 'get').mockImplementation(function (this: Element) { return isRow(this) ? scrolled : 0 })
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) { return isRow(this) ? 8 * 640 - 20 : 0 })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) { return isRow(this) ? shownWidth : 0 })
  showcase()
  const parts = within(screen.getByRole('navigation', { name: en['areas.list'] })).getAllByRole('button')
  const current = (): (string | null)[] => parts.map(part => part.getAttribute('aria-current'))
  fireEvent.click(parts[3]!)
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 3 * 640 })
  expect(scrollTo.mock.contexts.at(-1)).toBe(row())
  scrolled = 3 * 640
  fireEvent.scroll(row())
  const only = (index: number): (string | null)[] => parts.map((_part, each) => each === index ? 'true' : null)
  expect(current()).toEqual(only(3))
  // At the row's end, the last slide shows whole and the one before it in part.
  scrolled = 7 * 640 - 80
  fireEvent.scroll(row())
  expect(current()).toEqual(only(7))
  // A row that shows 1,400px ends with two slides whole: a pill that scrolls it there marks its own slide, both before
  // the row moves and once it rests, until the user scrolls the row elsewhere.
  shownWidth = 1400
  scrolled = 640
  fireEvent.scroll(row())
  expect(current()).toEqual(only(1))
  fireEvent.click(parts[7]!)
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 8 * 640 - 20 - 1400 })
  scrolled = 8 * 640 - 20 - 1400
  fireEvent.scroll(row())
  expect(current()).toEqual(only(7))
  fireEvent.click(parts[6]!)
  expect(scrollTo).toHaveBeenLastCalledWith({ left: 8 * 640 - 20 - 1400 })
  expect(current()).toEqual(only(6))
  scrolled = 2 * 640
  fireEvent.scroll(row())
  expect(current()).toEqual(only(2))
})

it('offers prompts for the agent on each slide, after the frame and before the part\'s name, and copies one on a click', async () => {
  const { copyText } = showcase()
  for (const area of SHOWCASE_AREAS) {
    const title = en[`areas.${area.key}.title`]
    const prompts = within(slide(area.key)).getByRole('list', { name: t('areas.examplesList', { title }) })
    expect(within(prompts).getAllByRole('button').map(button => button.getAttribute('aria-label')))
      .toEqual(AREA_PROMPTS.map(key => t('areas.copyExample', { prompt: en[`areas.${area.key}.${key}`] })))
  }
  const physics = slide('physics')
  const prompts = within(physics).getByRole('list', { name: t('areas.examplesList', { title: en['areas.physics.title'] }) })
  // The frame first, then the prompts under their label, then the part's name, whose place the prompts take with hover.
  const frame = physics.firstElementChild
  const slider = within(physics).getByRole('slider')
  expect(frame?.contains(slider)).toBe(true)
  expect(frame?.contains(prompts)).toBe(false)
  const order = [slider, within(physics).getByText(en['areas.examples']), prompts, within(physics).getByRole('heading', { level: 3 })]
  for (const [index, element] of order.slice(1).entries()) {
    expect(order[index]?.compareDocumentPosition(element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  }

  const buttons = within(prompts).getAllByRole('button')
  fireEvent.click(buttons[1]!)
  await act(async () => {})
  expect(copyText).toHaveBeenCalledWith(en['areas.physics.prompt2'])
  expect(buttons[1]?.textContent).toBe(`${en['areas.physics.prompt2']}${en['areas.copied']}`)
  expect(buttons[1]?.nextElementSibling?.getAttribute('role')).toBe('status')
  expect(buttons[1]?.nextElementSibling?.textContent).toBe(en['areas.copied'])

  // A refused write selects the prompt for a keyboard copy.
  copyText.mockResolvedValueOnce(false)
  fireEvent.click(buttons[0]!)
  await act(async () => {})
  expect(copyText).toHaveBeenLastCalledWith(en['areas.physics.prompt1'])
  expect(buttons[0]?.textContent).toBe(en['areas.physics.prompt1'])
  expect(window.getSelection()?.toString()).toBe(en['areas.physics.prompt1'])
})

it('shows playing together online on three players\' screens, voice chat on a map, and sharing on a game\'s page, each with its ways', () => {
  showcase()
  // Each player's screen says whose view it is; the names under them and the lobby code repeat the pictures.
  const multiplayer = slide('multiplayer')
  expect(within(multiplayer).getAllByRole('img').map(picture => picture.getAttribute('alt')))
    .toEqual([en['areas.multiplayer.view.maya'], en['areas.multiplayer.view.leo'], en['areas.multiplayer.view.sam']])
  const screens = multiplayer.querySelector('[data-window-drag-exclude]')
  expect(screens?.textContent).toBe(`Maya's view${en['areas.multiplayer.host']}${en['areas.multiplayer.lobby']}K7QM2XLeo's viewSam's view`)
  expect(within(multiplayer).queryByText('K7QM2X')?.closest('[aria-hidden="true"]')).toBeTruthy()
  // The sharing frame is one picture, named for screen readers, of the game's page and the Share card.
  const sharing = slide('sharing')
  const page = within(sharing).getByRole('img', { name: t('areas.sharing.picture', { game: 'Little Shrine' }) })
  expect(page.hasAttribute('data-window-drag-exclude')).toBe(true)
  expect(within(page).getAllByText('wasdengine.com/games/little-shrine-7hq2xm4kp9ta')).toHaveLength(2)
  expect(within(page).getByText(en['areas.sharing.private']).closest('[data-selected]')).toBeTruthy()
  expect(within(page).getByText(en['areas.sharing.explore']).closest('[data-selected]')).toBeNull()
  // The voice chat frame is one picture too, named for screen readers: the map with the players' names on it, each
  // in the player's color, the ways' names, and the key held to talk.
  const voice = slide('voice')
  const map = within(voice).getByRole('img', { name: en['areas.voice.picture'] })
  expect(map.hasAttribute('data-window-drag-exclude')).toBe(true)
  expect(map.textContent).toBe(`LeoMayaSam${en['areas.voice.proximity']}${en['areas.voice.team']}V${en['areas.voice.talk']}`)
  expect(['Leo', 'Maya', 'Sam'].map(name => within(map).getByText(name).getAttribute('data-player'))).toEqual(['leo', 'maya', 'sam'])
  // Their ways take the add-ons' place: a name, the price where the slide says it, and what the way does.
  const ways = (key: 'multiplayer' | 'voice' | 'sharing'): (string | null)[] => {
    const label = within(slide(key)).getByText(en[`areas.${key}.ways`])
    return within(label.nextElementSibling as HTMLElement).getAllByRole('listitem').map(item => item.textContent)
  }
  expect(ways('multiplayer')).toEqual([
    `${en['areas.multiplayer.hosted']}${en['areas.price.free']}${en['areas.multiplayer.hosted.detail']}`,
    `${en['areas.multiplayer.dedicated']}${en['areas.price.monthly']}${en['areas.multiplayer.dedicated.detail']}`,
  ])
  expect(ways('voice')).toEqual([
    `${en['areas.voice.proximity']}${en['areas.voice.proximity.detail']}`,
    `${en['areas.voice.team']}${en['areas.voice.team.detail']}`,
  ])
  expect(ways('sharing')).toEqual([
    `${en['areas.sharing.apps']}${en['areas.sharing.apps.detail']}`,
    `${en['areas.sharing.web']}${en['areas.sharing.web.detail']}`,
    `${en['areas.sharing.link']}${en['areas.sharing.link.detail']}`,
  ])
  for (const key of ['multiplayer', 'voice', 'sharing'] as const) expect(within(slide(key)).queryAllByRole('link')).toEqual([])
})

it('lays the voice chat frame\'s names over what its map draws for them', () => {
  const voice = SHOWCASE_AREAS.find(area => area.kind === 'voice')!
  const map = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/client/assets/areas/voice-chat-map.svg'), 'utf8')
  const { talker, near, teammate } = voice
  // Each player's marker, and the circle that the talker's voice carries to.
  for (const { at } of [talker, near, teammate]) expect(map).toContain(`<circle cx="${at.x}" cy="${at.y}" r="16"`)
  expect(map).toContain(`<circle cx="${talker.at.x}" cy="${talker.at.y}" r="${voice.range}" fill="none"`)
  const outside = (at: { readonly x: number; readonly y: number }) => Math.hypot(at.x - talker.at.x, at.y - talker.at.y) > voice.range
  expect([near, teammate].map(player => outside(player.at))).toEqual([false, true])
  // Proximity chat's name lies on the circle's edge.
  const { proximity, team } = voice.labels
  expect(Math.abs(Math.hypot(proximity.x - talker.at.x, proximity.y - talker.at.y) - voice.range)).toBeLessThan(3)
  // Team chat's name lies at the highest point of the curve from the talker to the teammate.
  const link = /<path d="M(\d+) (\d+)Q(-?\d+) (-?\d+) (\d+) (\d+)" fill="none" stroke="url\(#link\)"/u.exec(map)
  const [x0, y0, cx, cy, x1, y1] = (link?.slice(1) ?? []).map(Number) as [number, number, number, number, number, number]
  expect([x0, y0, x1, y1]).toEqual([talker.at.x, talker.at.y, teammate.at.x, teammate.at.y])
  const top = (y0 - cy) / (y0 - 2 * cy + y1)
  const along = (from: number, control: number, to: number) => (1 - top) ** 2 * from + 2 * top * (1 - top) * control + top ** 2 * to
  expect(Math.abs(along(x0, cx, x1) - team.x)).toBeLessThan(3)
  expect(Math.abs(along(y0, cy, y1) - team.y)).toBeLessThan(3)
})

it('lines the ways up side by side on the introduction\'s page and one under another on a Your games slide', async () => {
  pages({ page: AREAS.length })
  await act(async () => {})
  expect(heading().textContent).toBe(en['areas.multiplayer.title'])
  expect(screen.getAllByRole('img').map(picture => picture.getAttribute('alt')))
    .toEqual([en['areas.multiplayer.view.maya'], en['areas.multiplayer.view.leo'], en['areas.multiplayer.view.sam']])
  const page = screen.getByText(en['areas.multiplayer.ways']).nextElementSibling as HTMLElement
  expect(page.getAttribute('data-layout')).toBe('row')
  expect(within(page).getAllByRole('listitem')).toHaveLength(2)
  cleanup()

  showcase()
  const slideWays = within(slide('multiplayer')).getByText(en['areas.multiplayer.ways']).nextElementSibling as HTMLElement
  expect(slideWays.getAttribute('data-layout')).toBe('column')
})

it('lists the apps and the web version on the introduction\'s sharing page, without the slide\'s share link', async () => {
  pages({ page: AREAS.length + 1 })
  await act(async () => {})
  expect(heading().textContent).toBe(en['areas.sharing.title'])
  const ways = screen.getByText(en['areas.sharing.ways']).nextElementSibling as HTMLElement
  expect(within(ways).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    `${en['areas.sharing.apps']}${en['areas.sharing.apps.detail']}`,
    `${en['areas.sharing.web']}${en['areas.sharing.web.detail']}`,
  ])
})

it('moves a compare frame\'s divider with its range, and labels both pictures', () => {
  showcase()
  const range = screen.getByRole('slider', { name: t('areas.divider', { title: en['areas.environments.title'] }) })
  const frame = range.parentElement!
  expect(frame.style.getPropertyValue('--area-position')).toBe('50%')
  expect(frame.hasAttribute('data-window-drag-exclude')).toBe(true)
  fireEvent.change(range, { target: { value: '30' } })
  expect(frame.style.getPropertyValue('--area-position')).toBe('30%')
  expect(screen.getByAltText(t('areas.pictureWith', { description: en['areas.environments.with'] }))).toBeTruthy()
  expect(screen.getByAltText(t('areas.pictureWithout', { description: en['areas.environments.without'] }))).toBeTruthy()
})

it('plays one version of a sound at a time from copies of both that its first play makes, and sends a sound back to its start when its tab is left', async () => {
  stubPlayback()
  showcase()
  const sounds = within(screen.getByRole('tablist', { name: en['areas.listenTabs'] })).getAllByRole('tab')
  expect(sounds.map(tab => tab.textContent)).toEqual(['Voice', 'Sound effects', 'Music', 'Whole scene'])
  const voice = screen.getByRole('tabpanel', { name: 'Voice' })
  const withVoice = within(voice).getByRole('button', { name: 'Play Voice, made with WASD Engine' })
  const withoutVoice = within(voice).getByRole('button', { name: 'Play Voice, made without WASD Engine' })
  const [withoutClip, withClip] = Array.from(voice.querySelectorAll('audio'))
  expect([withoutClip!.preload, withClip!.preload]).toEqual(['none', 'none'])
  fireEvent.click(withVoice)
  expect(withVoice.getAttribute('aria-pressed')).toBe('true')
  expect(voice.hasAttribute('data-started')).toBe(true)
  // The version starts once its copy arrives; the other version's copy is made at the same time.
  expect(copied).toEqual([VOICE_CLIPS.with, VOICE_CLIPS.without])
  expect(played).toEqual([])
  await copiesArrive()
  expect(played).toEqual([withClip])
  expect([withoutClip!.src, withClip!.src]).toEqual(['blob:copy-2', 'blob:copy-1'])
  expect([withoutClip!.preload, withClip!.preload]).toEqual(['auto', 'auto'])
  fireEvent.click(withoutVoice)
  expect(played).toEqual([withClip, withoutClip])
  expect(withoutVoice.getAttribute('aria-pressed')).toBe('true')
  expect(withVoice.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(withoutVoice)
  expect(withoutVoice.getAttribute('aria-pressed')).toBe('false')
  fireEvent.keyDown(sounds[0]!, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(sounds[1])
  expect(voice.hidden).toBe(true)
  expect(voice.hasAttribute('data-started')).toBe(false)
  expect(copied).toHaveLength(2)
})

it('starts no version whose Pause came before its copy, plays a version from where its waveform is pressed, and lets the copies go when the frame closes', async () => {
  stubPlayback()
  showcase()
  const voice = screen.getByRole('tabpanel', { name: 'Voice' })
  const withVoice = within(voice).getByRole('button', { name: 'Play Voice, made with WASD Engine' })
  const [withoutClip, withClip] = Array.from(voice.querySelectorAll('audio'))
  fireEvent.click(withVoice)
  fireEvent.click(withVoice)
  await copiesArrive()
  expect(played).toEqual([])
  expect(withVoice.getAttribute('aria-pressed')).toBe('false')
  // jsdom lays nothing out, so the waveform is given a width, and knows no clip's length, so the scene's 8 seconds hold.
  const wave = withoutClip!.parentElement!.querySelector('img')!.parentElement!
  vi.spyOn(wave, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 100 } as DOMRect)
  fireEvent.pointerDown(wave, { button: 0, clientX: 75 })
  expect(played).toEqual([withoutClip])
  expect(withoutClip!.currentTime).toBe(6)
  expect(within(voice).getByRole('button', { name: 'Play Voice, made without WASD Engine' }).getAttribute('aria-pressed')).toBe('true')
  expect(revoked).toEqual([])
  cleanup()
  expect(revoked).toEqual([withClip!.src, withoutClip!.src])
})

it('keeps Pause on a version that waits for its copy when the version it took over from reports its pause', async () => {
  stubPlayback()
  // The Without version's copy arrives only when the spec lets it.
  let arrive = (): void => {}
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    copied.push(url)
    if (url !== VOICE_CLIPS.without) return Promise.resolve(copyOf(url))
    return new Promise<Response>((resolve) => { arrive = () => { resolve(copyOf(url)) } })
  }))
  showcase()
  const voice = screen.getByRole('tabpanel', { name: 'Voice' })
  const withVoice = within(voice).getByRole('button', { name: 'Play Voice, made with WASD Engine' })
  const withoutVoice = within(voice).getByRole('button', { name: 'Play Voice, made without WASD Engine' })
  const [withoutClip, withClip] = Array.from(voice.querySelectorAll('audio'))
  fireEvent.click(withVoice)
  await copiesArrive()
  expect(played).toEqual([withClip])
  fireEvent.click(withoutVoice)
  expect(withClip!.paused).toBe(true)
  // The browser sends the With version's pause after the switch, while the Without version still waits for its copy.
  fireEvent.pause(withClip!)
  expect(withoutVoice.getAttribute('aria-pressed')).toBe('true')
  expect(withVoice.getAttribute('aria-pressed')).toBe('false')
  arrive()
  await copiesArrive()
  expect(played).toEqual([withClip, withoutClip])
  expect(withoutVoice.getAttribute('aria-pressed')).toBe('true')
  // A pause from elsewhere, such as the system's media keys, still reads Play.
  withoutClip!.pause()
  fireEvent.pause(withoutClip!)
  expect(withoutVoice.getAttribute('aria-pressed')).toBe('false')
})

it('plays a version whose copy failed from its file on the Host', async () => {
  stubPlayback()
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 503 } as Response)))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  showcase()
  const voice = screen.getByRole('tabpanel', { name: 'Voice' })
  const [withoutClip] = Array.from(voice.querySelectorAll('audio'))
  fireEvent.click(within(voice).getByRole('button', { name: 'Play Voice, made without WASD Engine' }))
  await copiesArrive()
  expect(played).toEqual([withoutClip])
  expect(withoutClip!.src).toBe(new URL(VOICE_CLIPS.without, document.baseURI).href)
  expect(warn).toHaveBeenCalledTimes(2)
})

it('folds a list longer than two rows until its button opens it', async () => {
  // jsdom lays nothing out: three chips to a row.
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    const siblings = this.parentElement === null ? [] : Array.from(this.parentElement.children)
    return Math.floor(siblings.indexOf(this) / 3) * 40
  })
  showcase()
  await act(async () => {})
  const environments = AREAS[0]
  expect(environments.addons.length).toBeGreaterThan(7)
  const more = within(slide('environments')).getByRole('button', { name: t('areas.showAll', { count: environments.addons.length }) })
  expect(more.getAttribute('aria-expanded')).toBe('false')
  const chips = (): HTMLElement[] => Array.from(document.getElementById(more.getAttribute('aria-controls')!)!.children) as HTMLElement[]
  expect(chips().map(chip => chip.hidden)).toEqual(environments.addons.map((_id, index) => index >= 6))
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  expect(more.textContent).toBe(en['areas.showFewer'])
  expect(chips().every(chip => !chip.hidden)).toBe(true)
})

it('reads the catalog when the first page subscribes, keeps it, and reads it again after a failure', async () => {
  const read = vi.fn<() => Promise<GameAddonsCatalogView | undefined>>()
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(catalogView())
  const catalog = createAreaCatalog(read)
  expect(catalog.getSnapshot()).toEqual({ status: 'loading' })
  expect(read).not.toHaveBeenCalled()
  const listener = vi.fn()
  const stop = catalog.subscribe(listener)
  expect(read).toHaveBeenCalledOnce()
  await vi.waitFor(() => { expect(catalog.getSnapshot()).toEqual({ status: 'failed' }) })
  expect(listener).toHaveBeenCalledOnce()
  stop()
  const again = catalog.subscribe(() => {})
  expect(read).toHaveBeenCalledTimes(2)
  expect(catalog.getSnapshot()).toEqual({ status: 'loading' })
  await vi.waitFor(() => { expect(catalog.getSnapshot()).toEqual({ status: 'ready', view: catalogView() }) })
  again()
  catalog.subscribe(() => {})
  expect(read).toHaveBeenCalledTimes(2)
})
