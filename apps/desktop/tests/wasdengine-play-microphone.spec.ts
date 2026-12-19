/**
 * The Play page's games get the microphone, audio alone, only for secure pages of a frame directly inside the guest's
 * page that the user allowed, in one dialog at a time, and with no dialog about another origin after a refusal until
 * the guest's page navigates; the guest's page and those frames capture the mouse and go full screen without a dialog,
 * and the permission check answers as a request would.
 */
import { EventEmitter } from 'node:events'
import type { Session, WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  shown: [] as { message: string; detail: string; buttons: string[] }[],
  response: 0,
  status: 'not-determined',
  asked: 0,
}))
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showMessageBox: (options: { message: string; detail: string; buttons: string[] }) => {
      electron.shown.push(options)
      return Promise.resolve({ response: electron.response, checkboxChecked: false })
    },
  },
  systemPreferences: {
    getMediaAccessStatus: () => electron.status,
    askForMediaAccess: () => {
      electron.asked++
      return Promise.resolve(true)
    },
  },
}))

const { askPlayMicrophone, gameFrameAsked, gamePermission, microphoneOrigin, PLAY_STORAGE, PlayMicrophone } = await import('../src/wasdengine-play-microphone.ts')

/** The site's page that the guest shows, and pages of games in frames inside it. */
const SITE = 'https://site.example/games/1234'
const A = 'https://a.games.example/index.html'
const B = 'https://b.games.example/index.html'
const C = 'https://c.games.example/index.html'

/** A Play page guest: the frames directly inside its page, and its navigation events. */
class FakeGuest extends EventEmitter {
  readonly mainFrame = { url: SITE, frames: [] as { url: string }[] }

  /**
   * Show pages in the frames directly inside the guest's page.
   * @param pages - the frames' pages.
   */
  show(...pages: string[]): void {
    this.mainFrame.frames = pages.map(url => ({ url }))
  }
}

/** Let every pending promise callback run. */
const settle = () => new Promise<void>((resolve) => { setImmediate(resolve) })

/** Dialogs that stay open until the test answers them, oldest first. */
function dialogs() {
  const asked: string[] = []
  const open: ((allowed: boolean) => void)[] = []
  const ask = (origin: string) => new Promise<boolean>((resolve) => {
    asked.push(origin)
    open.push(resolve)
  })
  const answer = async (allowed: boolean) => {
    open.shift()?.(allowed)
    await settle()
  }
  return { ask, asked, answer }
}

/** A Play page session whose installed handlers the test calls, for a guest that shows pages in frames inside its page. */
function playSession(ask: (origin: string) => Promise<boolean>, ...pages: string[]) {
  return systemPlaySession(ask, () => Promise.resolve(true), ...pages)
}

/** {@link playSession} with the operating system's microphone access that `systemAccess` reports. */
function systemPlaySession(ask: (origin: string) => Promise<boolean>, systemAccess: () => Promise<boolean>, ...pages: string[]) {
  const setPermissionCheckHandler = vi.fn<Session['setPermissionCheckHandler']>()
  const setPermissionRequestHandler = vi.fn<Session['setPermissionRequestHandler']>()
  new PlayMicrophone(origin => ask(origin), systemAccess).install({ setPermissionCheckHandler, setPermissionRequestHandler })
  const checkHandler = setPermissionCheckHandler.mock.calls[0]![0]!
  const requestHandler = setPermissionRequestHandler.mock.calls[0]![0]!
  const guest = new FakeGuest()
  guest.show(...pages)
  const contents = guest as object as WebContents
  const request = (permission: string, details: { requestingUrl?: string; mediaTypes?: ('audio' | 'video')[]; isMainFrame?: boolean }) =>
    new Promise<boolean>((resolve) => {
      requestHandler(contents, permission as 'media', resolve, { isMainFrame: false, requestingUrl: '', ...details })
    })
  const microphone = (requestingUrl: string, isMainFrame = false) => request('media', { requestingUrl, mediaTypes: ['audio'], isMainFrame })
  const check = (
    permission: string, details: { mediaType?: 'audio' | 'video'; requestingUrl?: string; isMainFrame?: boolean },
    checked: WebContents | null = contents,
  ) => checkHandler(checked, permission as 'media', '', { isMainFrame: false, ...details })
  return { guest, request, microphone, check }
}

describe('the Play page microphone', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('names the Play page storage the WASD plugins reserve', () => {
    expect(PLAY_STORAGE).toBe('wasd-engine-play')
  })

  it('takes only requests for audio alone from secure pages', () => {
    const game = 'https://1234.games.example/games/1234/versions/2/index.html'
    expect(microphoneOrigin('media', { requestingUrl: game, mediaTypes: ['audio'] })).toBe('https://1234.games.example')
    expect(microphoneOrigin('media', { requestingUrl: 'http://127.0.0.1:8000/game-files/x/index.html', mediaTypes: ['audio'] })).toBe('http://127.0.0.1:8000')
    expect(microphoneOrigin('media', { requestingUrl: 'http://games.example/x', mediaTypes: ['audio'] })).toBeUndefined()
    expect(microphoneOrigin('media', { requestingUrl: game, mediaTypes: ['audio', 'video'] })).toBeUndefined()
    expect(microphoneOrigin('media', { requestingUrl: game, mediaTypes: ['video'] })).toBeUndefined()
    expect(microphoneOrigin('media', { requestingUrl: game })).toBeUndefined()
    expect(microphoneOrigin('geolocation', { requestingUrl: game, mediaTypes: ['audio'] })).toBeUndefined()
    expect(microphoneOrigin('media', { requestingUrl: 'not a url', mediaTypes: ['audio'] })).toBeUndefined()
  })

  it('takes the origins of the frames directly inside the guest\'s page alone', () => {
    const guest = { mainFrame: { frames: [{ url: A }, { url: 'about:blank' }, { url: '' }] } } as object as WebContents
    expect(gameFrameAsked(guest, 'https://a.games.example', false)).toBe(true)
    expect(gameFrameAsked(guest, 'https://a.games.example', true)).toBe(false)
    expect(gameFrameAsked(guest, 'https://b.games.example', false)).toBe(false)
  })

  it('asks a voice game once per origin, remembers the answer, and refuses every other permission without asking', async () => {
    const asked: string[] = []
    let answer = true
    const { request, microphone, check } = playSession((origin) => {
      asked.push(origin)
      return Promise.resolve(answer)
    }, A, B)
    expect(check('media', { mediaType: 'audio', requestingUrl: A })).toBe(false)
    // Two requests while the user decides share one question.
    expect(await Promise.all([microphone(A), microphone(A)])).toEqual([true, true])
    expect(check('media', { mediaType: 'audio', requestingUrl: A })).toBe(true)
    expect(check('media', { mediaType: 'video', requestingUrl: A })).toBe(false)
    // A frame the game nests inside its own shares its origin's answer.
    expect(await microphone('https://a.games.example/voice/index.html')).toBe(true)
    answer = false
    expect(await microphone(B)).toBe(false)
    expect(await microphone(B)).toBe(false)
    expect(await microphone(A)).toBe(true)
    expect(await request('notifications', { requestingUrl: A })).toBe(false)
    expect(await request('media', { requestingUrl: A, mediaTypes: ['video'] })).toBe(false)
    expect(asked).toEqual(['https://a.games.example', 'https://b.games.example'])
  })

  it('asks for no page but those of the frames directly inside the guest\'s page', async () => {
    const { ask, asked } = dialogs()
    const { microphone } = playSession(ask, A)
    // The site's page itself, and frames of other origins that a game nests inside its own, however many.
    const refused = [microphone(SITE, true), ...Array.from({ length: 20 }, (_, index) => microphone(`https://x${index}.example/`))]
    await settle()
    expect(asked).toEqual([])
    expect(await Promise.all(refused)).toEqual(refused.map(() => false))
  })

  it('opens one dialog at a time', async () => {
    const { ask, asked, answer } = dialogs()
    const { microphone } = playSession(ask, A, B)
    const first = [microphone(A), microphone(B), microphone(A)]
    await settle()
    expect(asked).toEqual(['https://a.games.example'])
    // Another origin's request is refused while the dialog is open, and nothing is remembered for it.
    expect(await first[1]).toBe(false)
    await answer(true)
    expect(await Promise.all(first)).toEqual([true, false, true])
    const later = microphone(B)
    await settle()
    expect(asked).toEqual(['https://a.games.example', 'https://b.games.example'])
    await answer(true)
    expect(await later).toBe(true)
  })

  it('asks about no other origin after a refusal until the guest\'s page navigates', async () => {
    const { ask, asked, answer } = dialogs()
    const { guest, microphone } = playSession(ask, A, B, C)
    const refused = microphone(A)
    await answer(false)
    expect(await refused).toBe(false)
    const quiet = [microphone(B), microphone(C)]
    await settle()
    expect(asked).toEqual(['https://a.games.example'])
    expect(await Promise.all(quiet)).toEqual([false, false])
    // A frame's navigation within its page leaves the guest quiet; the page's own ends it.
    guest.emit('did-navigate-in-page', {}, B, false)
    expect(await microphone(B)).toBe(false)
    guest.emit('did-navigate-in-page', {}, `${SITE}?version=2`, true)
    expect([guest.listenerCount('did-navigate'), guest.listenerCount('did-navigate-in-page')]).toEqual([0, 0])
    const asks = microphone(B)
    await settle()
    expect(asked).toEqual(['https://a.games.example', 'https://b.games.example'])
    await answer(false)
    expect(await asks).toBe(false)
    // After the page loads again, an origin the user refused stays refused without a dialog, and a new one asks.
    guest.emit('did-navigate', {}, SITE, 200, 'OK')
    const again = [microphone(A), microphone(C)]
    await answer(true)
    expect(asked).toEqual(['https://a.games.example', 'https://b.games.example', 'https://c.games.example'])
    expect(await Promise.all(again)).toEqual([false, true])
  })

  it('refuses a request whose dialog fails, and asks again on the next', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = true
    const { microphone } = playSession(() => fail ? Promise.reject(new Error('no window')) : Promise.resolve(true), A)
    expect(await microphone(A)).toBe(false)
    expect(error).toHaveBeenCalledOnce()
    fail = false
    expect(await microphone(A)).toBe(true)
  })

  it('answers a microphone check as a request without a dialog would', async () => {
    let system = true
    const { microphone, check } = systemPlaySession(() => Promise.resolve(true), () => Promise.resolve(system), A)
    expect(await microphone(A)).toBe(true)
    expect(check('media', { mediaType: 'audio', requestingUrl: A })).toBe(true)
    expect(check('media', { mediaType: 'audio', requestingUrl: 'https://a.games.example/voice/index.html' })).toBe(true)
    // The guest's page itself, a frame of another origin, a page off the loopback host, and a check that no guest made.
    expect(check('media', { mediaType: 'audio', requestingUrl: A, isMainFrame: true })).toBe(false)
    expect(check('media', { mediaType: 'audio', requestingUrl: 'https://x.example/' })).toBe(false)
    expect(check('media', { mediaType: 'audio', requestingUrl: 'http://a.games.example/index.html' })).toBe(false)
    expect(check('media', { mediaType: 'audio', requestingUrl: A }, null)).toBe(false)
    expect(check('media', { requestingUrl: A })).toBe(false)
    // Once the operating system refuses the application, so does the check, until a request finds access again.
    system = false
    expect(await microphone(A)).toBe(false)
    expect(check('media', { mediaType: 'audio', requestingUrl: A })).toBe(false)
    system = true
    expect(await microphone(A)).toBe(true)
    expect(check('media', { mediaType: 'audio', requestingUrl: A })).toBe(true)
  })

  it('lets the guest\'s page and its game frames capture the mouse and go full screen on secure pages, without a dialog', async () => {
    const { ask, asked } = dialogs()
    const local = 'http://127.0.0.1:8000/game-files/x/index.html'
    const { request, check } = playSession(ask, A, local, 'http://games.example/x')
    for (const permission of ['pointerLock', 'fullscreen']) {
      // A pointer lock request names the guest's page, whichever frame asked; a full screen request names the frame.
      expect(await request(permission, { requestingUrl: SITE, isMainFrame: true })).toBe(true)
      expect(await request(permission, { requestingUrl: A })).toBe(true)
      expect(await request(permission, { requestingUrl: local })).toBe(true)
      expect(check(permission, { requestingUrl: SITE, isMainFrame: true })).toBe(true)
      expect(check(permission, { requestingUrl: A })).toBe(true)
      // Plain-HTTP pages off the loopback host, a frame of another origin that a game nests inside its own, and a check
      // without a page or a guest.
      expect(await request(permission, { requestingUrl: 'http://site.example/games/1234', isMainFrame: true })).toBe(false)
      expect(await request(permission, { requestingUrl: 'http://games.example/x' })).toBe(false)
      expect(await request(permission, { requestingUrl: 'https://ads.example/' })).toBe(false)
      expect(check(permission, { requestingUrl: 'https://ads.example/' })).toBe(false)
      expect(check(permission, { isMainFrame: true })).toBe(false)
      expect(check(permission, { requestingUrl: A }, null)).toBe(false)
    }
    expect(await request('keyboardLock', { requestingUrl: SITE, isMainFrame: true })).toBe(false)
    expect(check('keyboardLock', { requestingUrl: SITE, isMainFrame: true })).toBe(false)
    expect(gamePermission(null, 'fullscreen', { requestingUrl: SITE, isMainFrame: true })).toBe(false)
    expect(asked).toEqual([])
  })

  it('needs the operating system\'s access too', async () => {
    const microphone = new PlayMicrophone(() => Promise.resolve(true), () => Promise.resolve(false))
    expect(await microphone.decide('https://a.games.example', {} as WebContents)).toBe(false)
  })

  it('asks in the app\'s language with the game\'s host', async () => {
    electron.shown.length = 0
    electron.response = 0
    expect(await askPlayMicrophone('https://a.games.example', {} as WebContents, 'zh-CN')).toBe(true)
    electron.response = 1
    expect(await askPlayMicrophone('https://a.games.example:8443', {} as WebContents, 'en')).toBe(false)
    expect(await askPlayMicrophone('https://a.games.example', {} as WebContents, 'xx')).toBe(false)
    expect(electron.shown.map(options => options.message)).toEqual([
      '允许 a.games.example 使用你的麦克风吗？',
      'Allow a.games.example:8443 to use your microphone?',
      'Allow a.games.example to use your microphone?',
    ])
    expect(electron.shown[1]?.buttons).toEqual(['Allow', 'Don’t Allow'])
  })
})
