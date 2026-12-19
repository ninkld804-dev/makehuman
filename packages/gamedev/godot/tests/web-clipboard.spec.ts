/** The Web export's clipboard script in a page whose listeners follow Godot 4.8's Web runtime. */
import { JSDOM } from 'jsdom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WEB_CLIPBOARD_HEAD_INCLUDE, WEB_CLIPBOARD_SCRIPT } from '../src/web-clipboard.ts'

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

/** The Clipboard API functions a test gives the page. */
interface ClipboardStub {
  readText: () => Promise<string>
  writeText: (text: string) => Promise<void>
}

/** A key event's fields; `virtualKey` is its `keyCode`, the key of the layout's Latin letters, which browsers match shortcuts by. */
type Chord = Partial<Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'repeat'>> & {
  readonly virtualKey?: number
}

const pages: JSDOM[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const dom of pages.splice(0)) dom.window.close()
})

/**
 * Open a page that runs the script in its head and then registers Godot's listeners: key listeners on the canvas and
 * on the text input element, which end every key's default action, and a window `paste` listener that keeps the text.
 */
function page(options: { readonly userAgent?: string; readonly clipboard?: ClipboardStub | null } = {}) {
  const dom = new JSDOM('<!DOCTYPE html><body><div><canvas id="canvas" tabindex="0"></canvas></div><input id="field"></body>', {
    runScripts: 'outside-only',
  })
  pages.push(dom)
  const { window } = dom
  const document = window.document
  Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: options.userAgent ?? WINDOWS })
  const native = options.clipboard === undefined ? clipboardStub() : options.clipboard
  // The script replaces the functions of the page's own clipboard object.
  if (native !== null) Object.defineProperty(window.navigator, 'clipboard', { configurable: true, value: { ...native } })
  window.eval(WEB_CLIPBOARD_SCRIPT)
  const canvas = document.getElementById('canvas') as HTMLCanvasElement
  const ime = document.createElement('div')
  ime.className = 'ime'
  ime.tabIndex = -1
  canvas.parentElement!.append(ime)
  const godot = { keys: [] as string[], clipboard: '' }
  const take = (pressed: boolean) => (event: KeyboardEvent): void => {
    const modifiers = ['ctrl', 'shift', 'alt', 'meta'].filter(name => event[`${name}Key` as 'ctrlKey'])
    godot.keys.push(`${pressed ? 'press' : 'release'} ${[...modifiers, event.key].join('+')} (clipboard ${godot.clipboard || 'empty'})`)
    event.preventDefault()
  }
  for (const node of [canvas, ime] as HTMLElement[]) {
    node.addEventListener('keydown', take(true))
    node.addEventListener('keyup', take(false))
  }
  window.addEventListener('paste', (event) => { godot.clipboard = event.clipboardData!.getData('text') })
  const key = ({ virtualKey, ...chord }: Chord, type: 'keydown' | 'keyup' = 'keydown'): KeyboardEvent => {
    const event = new window.KeyboardEvent(type, { bubbles: true, cancelable: true, ...chord })
    if (virtualKey !== undefined) Object.defineProperty(event, 'keyCode', { value: virtualKey })
    document.activeElement!.dispatchEvent(event)
    return event
  }
  /** Fire the browser's `paste` event at the focused element, as its Paste command does. */
  const paste = (text: string): Event => {
    const event = new window.Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => (type === 'text' ? text : '') } })
    document.activeElement!.dispatchEvent(event)
    return event
  }
  const settle = (ms = 0): Promise<void> => new Promise(resolve => window.setTimeout(resolve, ms))
  return { window, document, canvas, ime, godot, key, paste, settle, native, clipboard: () => window.navigator.clipboard }
}

function clipboardStub(): ClipboardStub & { readonly writes: string[] } {
  const writes: string[] = []
  return {
    writes,
    readText: vi.fn(async () => 'NATIVE'),
    writeText: vi.fn(async (text: string) => { writes.push(text) }),
  }
}

/** A `document.execCommand` whose `copy` fires the `copy` event, and whose clipboard holds what a listener set. */
function copyCommand(p: ReturnType<typeof page>, allowed = true) {
  const copied: string[] = []
  const execute = vi.fn((command: string) => {
    if (command !== 'copy' || !allowed) return false
    const data = new Map<string, string>()
    const event = new p.window.Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { setData: (type: string, value: string) => { data.set(type, value) } } })
    p.document.body.dispatchEvent(event)
    if (event.defaultPrevented && data.has('text/plain')) copied.push(data.get('text/plain')!)
    return true
  })
  Object.defineProperty(p.document, 'execCommand', { configurable: true, value: execute })
  return copied
}

describe('WEB_CLIPBOARD_HEAD_INCLUDE', () => {
  it('is one script element on one line whose text needs no escape in a Godot configuration string', () => {
    expect(WEB_CLIPBOARD_HEAD_INCLUDE).toBe(`<script>${WEB_CLIPBOARD_SCRIPT}</script>`)
    expect(WEB_CLIPBOARD_SCRIPT).not.toMatch(/[\n\r"\\`]|<\/script/iu)
  })
})

describe('Web export clipboard script', () => {
  it('lets the browser paste for Ctrl+V and gives Godot the chord once Godot holds the pasted text', async () => {
    const p = page()
    p.ime.focus()
    const press = p.key({ key: 'v', code: 'KeyV', ctrlKey: true })
    expect(press.defaultPrevented).toBe(false)
    expect(p.godot.keys).toEqual([])
    const pasted = p.paste('JOIN-ABC123')
    expect(pasted.defaultPrevented).toBe(true)
    expect(p.godot.keys).toEqual([])
    await p.settle()
    expect(p.godot.keys).toEqual(['press ctrl+v (clipboard JOIN-ABC123)', 'release ctrl+v (clipboard JOIN-ABC123)'])
  })

  it('takes Command+V where Godot counts the device as Apple\'s, and leaves Ctrl+V to Godot there', async () => {
    const p = page({ userAgent: MAC })
    p.canvas.focus()
    expect(p.key({ key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(true)
    expect(p.godot.keys).toEqual(['press ctrl+v (clipboard empty)'])
    p.key({ key: 'v', code: 'KeyV', metaKey: true })
    p.paste('CODE')
    await p.settle()
    expect(p.godot.keys.slice(1)).toEqual(['press meta+v (clipboard CODE)', 'release meta+v (clipboard CODE)'])
  })

  it('takes Shift+Insert and the V key of another layout, and leaves other V chords to Godot', async () => {
    const p = page()
    p.canvas.focus()
    p.key({ key: 'Insert', code: 'Insert', shiftKey: true })
    p.paste('A')
    await p.settle()
    p.key({ key: 'м', code: 'KeyV', virtualKey: 86, ctrlKey: true })
    p.paste('B')
    await p.settle()
    expect(p.godot.keys).toEqual([
      'press shift+Insert (clipboard A)', 'release shift+Insert (clipboard A)',
      'press ctrl+м (clipboard B)', 'release ctrl+м (clipboard B)',
    ])
    p.godot.keys.length = 0
    for (const chord of [{ ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }, { metaKey: true }, {}]) {
      expect(p.key({ key: 'v', code: 'KeyV', ...chord }).defaultPrevented).toBe(true)
    }
    expect(p.godot.keys).toHaveLength(4)
  })

  it('gives Godot the platform\'s paste chord for a paste from the browser\'s menu', async () => {
    const windows = page()
    windows.ime.focus()
    expect(windows.paste('MENU').defaultPrevented).toBe(true)
    await windows.settle()
    expect(windows.godot.keys).toEqual(['press ctrl+v (clipboard MENU)', 'release ctrl+v (clipboard MENU)'])
    const mac = page({ userAgent: MAC })
    mac.canvas.focus()
    mac.paste('MENU')
    await mac.settle()
    expect(mac.godot.keys).toEqual(['press meta+v (clipboard MENU)', 'release meta+v (clipboard MENU)'])
  })

  it('leaves keys and pastes alone while the page\'s own element has focus', async () => {
    const p = page()
    const field = p.document.getElementById('field') as HTMLInputElement
    field.focus()
    let reached = 0
    field.addEventListener('keydown', () => { reached++ })
    p.key({ key: 'v', code: 'KeyV', ctrlKey: true })
    expect(reached).toBe(1)
    expect(p.paste('TEXT').defaultPrevented).toBe(false)
    await p.settle()
    expect(p.godot.keys).toEqual([])
    expect(p.godot.clipboard).toBe('TEXT')
  })

  it('gives Godot a held shortcut after one second without a paste', async () => {
    const p = page()
    p.canvas.focus()
    p.key({ key: 'v', code: 'KeyV', ctrlKey: true })
    await p.settle(900)
    expect(p.godot.keys).toEqual([])
    await p.settle(200)
    expect(p.godot.keys).toEqual(['press ctrl+v (clipboard empty)', 'release ctrl+v (clipboard empty)'])
    p.paste('LATE')
    await p.settle()
    expect(p.godot.keys).toHaveLength(4)
  })

  it('gives Godot one chord for each paste while the shortcut repeats', async () => {
    const p = page()
    p.ime.focus()
    p.key({ key: 'v', code: 'KeyV', ctrlKey: true })
    expect(p.key({ key: 'v', code: 'KeyV', ctrlKey: true, repeat: true }).defaultPrevented).toBe(false)
    p.paste('X')
    p.paste('X')
    await p.settle()
    expect(p.godot.keys).toEqual([
      'press ctrl+v (clipboard X)', 'release ctrl+v (clipboard X)', 'press ctrl+v (clipboard X)', 'release ctrl+v (clipboard X)',
    ])
  })

  it('answers readText with the text the page last pasted or wrote until the page loses focus or a copy fires', async () => {
    const p = page()
    p.canvas.focus()
    await expect(p.clipboard().readText()).resolves.toBe('NATIVE')
    p.paste('PASTED')
    await expect(p.clipboard().readText()).resolves.toBe('PASTED')
    await p.clipboard().writeText('WRITTEN')
    await expect(p.clipboard().readText()).resolves.toBe('WRITTEN')
    p.window.dispatchEvent(new p.window.Event('blur'))
    await expect(p.clipboard().readText()).resolves.toBe('NATIVE')
    p.paste('AGAIN')
    p.document.body.dispatchEvent(new p.window.Event('copy', { bubbles: true }))
    await expect(p.clipboard().readText()).resolves.toBe('NATIVE')
    p.paste('AGAIN')
    p.document.body.dispatchEvent(new p.window.Event('cut', { bubbles: true }))
    await expect(p.clipboard().readText()).resolves.toBe('NATIVE')
    expect(p.native!.readText).toHaveBeenCalledTimes(4)
  })

  it('writes through the Clipboard API, and copies with the copy command when the API refuses', async () => {
    const native = clipboardStub()
    const refusal = new Error('blocked by permissions policy')
    const p = page({ clipboard: native })
    const copied = copyCommand(p)
    await p.clipboard().writeText('ONE')
    expect(native.writes).toEqual(['ONE'])
    expect(copied).toEqual([])
    vi.mocked(native.writeText).mockRejectedValue(refusal)
    await p.clipboard().writeText('TWO')
    expect(copied).toEqual(['TWO'])
    await expect(p.clipboard().readText()).resolves.toBe('TWO')
    const refused = page({ clipboard: native })
    copyCommand(refused, false)
    await expect(refused.clipboard().writeText('THREE')).rejects.toBe(refusal)
    await expect(refused.clipboard().readText()).resolves.toBe('NATIVE')
  })

  it('provides readText and writeText where the page has no Clipboard API', async () => {
    const p = page({ clipboard: null })
    await expect(p.clipboard().readText()).rejects.toMatchObject({ name: 'NotAllowedError' })
    const copied = copyCommand(p)
    await p.clipboard().writeText('CODE')
    expect(copied).toEqual(['CODE'])
    await expect(p.clipboard().readText()).resolves.toBe('CODE')
    const refused = page({ clipboard: null })
    copyCommand(refused, false)
    await expect(refused.clipboard().writeText('CODE')).rejects.toMatchObject({ name: 'NotAllowedError' })
  })
})
