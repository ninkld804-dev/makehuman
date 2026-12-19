/**
 * The Export / Share button of a game project's Session through the shipped Web composition. A blank Session, whose
 * header shows no actions, offers Export / Share in the New Session row; its dialog sends the share prompt to the
 * Session's agent; and the started Session offers Export / Share in its header instead, where a private link with a
 * Web build and an export send their own prompts. A project whose game another folder on this computer
 * releases, as a copy's does, names that folder, and Release as a new game asks the agent for a new game. An answer
 * that ends with a share card's block shows the card below it instead of the block, the card's Share on Explore sends
 * the same share prompt, and a reloaded window shows the recorded choice instead of the card's buttons. In a narrow
 * window the New Session row and the header show every button whole, and the header keeps room for the title.
 */
import { createHash } from 'node:crypto'
import { mkdir, realpath, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot, startWithSessionPanelHidden } from './support.ts'

const PROVIDER = 'wasd-export-share-web-test'
const MODEL = 'scripted'
const SESSION = SessionId('wasd-release-blank')
const COPY_SESSION = SessionId('wasd-release-copy')
const CARD_SESSION = SessionId('wasd-share-card')
const CARD = { action: 'share_game', title: 'Share Neon', brief: 'Get a link anyone can play: list the game on Explore, or keep it private.', details: {} }
// An answer as the `share` section asks for one: a sentence that invites the user to share the game, then the card's block.
const OFFER = `The asteroids split when shot now. Share the game from the card below; [Explore](https://wasdengine.com/explore) lists public games.\n\n\`\`\`action-card\n${JSON.stringify(CARD)}\n\`\`\`\n`
const AS_IS = 'Keep the game as it is: change none of its files, and if wasd_release_game stops because its Web check found problems, tell me what the check found instead of fixing them.'
const RECORD = 'First run it with godot_run, bring it to its gameplay, and record its preview with wasd_record_preview, with input events that show the game in action; check the still it returns, and record again when it does not show the game well.'
const SHARE_PROMPT = `Release this game on WASD Engine. ${AS_IS} ${RECORD} Then call wasd_release_game with the arguments {"visibility":"public","web":true} and short release notes about what changed since the last release, and give me the share link.`
const PRIVATE_PROMPT = `Release this game on WASD Engine. ${AS_IS} ${RECORD} Then call wasd_release_game with the arguments {"visibility":"private","web":false} and these release notes, and give me the share link.\n\nRelease notes: Friends only`
const EXPORT_PROMPT = [
  'Export this game as it is now with these tool calls, one after another, without changing any of its files, then tell me where each file is, how to open, install, or upload it, and what any Web check found:',
  '- `wasd_export_desktop` {"platforms":["windows","macos"]}', '- `wasd_export_web` {"zip":true}', '- `wasd_export_mobile` {"platforms":["android"]}',
].join('\n')
const NEW_GAME_PROMPT = `Release this game on WASD Engine as a new game. ${AS_IS} ${RECORD} Then call wasd_release_game with the arguments {"visibility":"public","web":true,"new_game":true} and short release notes about what is in this version, and give me the share link.`

/**
 * Answers the first conversation request of the card's Session with a share card and every other request with one
 * sentence, and keeps the requests.
 */
class AnsweringAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const first = options.sessionId === CARD_SESSION && options.purpose === undefined && this.conversation(CARD_SESSION).length === 1
    const text = first ? OFFER : 'Released.'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  /**
   * The conversation requests of one Session, without auxiliary calls such as titles.
   * @param session - the Session.
   * @returns the requests in order.
   */
  conversation(session: SessionId): GenerateOptions[] {
    return this.requests.filter(request => request.sessionId === session && request.purpose === undefined)
  }
}

/** The text blocks of a request's messages, the system prompt's first. */
function texts(request: GenerateOptions | undefined): string[] {
  return request?.messages.flatMap(message => message.content).flatMap(block => block.type === 'text' ? [block.text] : []) ?? []
}

/** Whether the latest request to the model carries `text` as a user message. */
function prompted(adapter: AnsweringAdapter, text: string): boolean {
  return adapter.requests.at(-1)?.messages.flatMap(message => message.role === 'user' ? message.content : [])
    .some(block => block.type === 'text' && block.text === text) === true
}

/**
 * The buttons that the window does not show whole: cut off by the window or a clipping box, or covered by another control.
 * @param page - the page.
 * @param selector - selects the buttons.
 * @returns their accessible names, or `none` while the page has no such button.
 */
async function cutOff(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((buttons) => {
    const found = [...document.querySelectorAll<HTMLElement>(buttons)]
    if (found.length === 0) return ['none']
    return found.filter((button) => {
      const box = button.getBoundingClientRect()
      const middle = box.top + box.height / 2
      return [box.left + 3, box.left + box.width / 2, box.right - 3]
        .some(x => !button.contains(document.elementFromPoint(x, middle)))
    }).map(button => button.getAttribute('aria-label') ?? button.textContent)
  }, selector)
}

describe('web e2e: Export / Share button of a game project Session', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  const adapter = new AnsweringAdapter()

  /** A game project whose only Session is blank, as opening a project or New Session leaves it. */
  async function gameProject(folder: string, session: SessionId): Promise<string> {
    const project = join(scaffold.workspaceCwd, folder)
    await mkdir(project, { recursive: true })
    await writeFile(join(project, 'project.godot'), 'config_version=5\n\n[application]\n\nconfig/name="Neon"\n')
    const workspace = await scaffold.ctx.workspaceRegistry.create(project)
    const handle = await scaffold.ctx.agents.create({
      sessionId: session, meta: { cwd: project }, agentOptions: scaffold.ctx.agentDefaultModel.currentSelection(),
    })
    try {
      await workspace.attachSession(session)
    } finally {
      await handle.dispose()
    }
    return project
  }

  beforeAll(async () => {
    // With the action card rows, which the share card needs.
    scaffold = await launchWebScaffold({ actionCards: true })
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], adapter), 'Export / Share answering adapter')
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: MODEL })
    await gameProject('neon', SESSION)
    browser = await chromium.launch()
    page = await newEnglishPage(browser)
    tripwire = watchConsole(page)
    await page.addInitScript((id) => {
      localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id }))
    }, SESSION)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await page.locator('[data-composer-input]').first().waitFor({ timeout: 30_000 })
  }, 120_000)

  afterAll(async () => {
    await browser?.close()
    await scaffold?.close()
  })

  /** A page in a browser of the given language, on the given Session. */
  async function localizedPage(locale: string, session: SessionId): Promise<Page> {
    const localized = await browser.newPage({ viewport: { width: 1280, height: 860 }, locale, timezoneId: 'Asia/Shanghai' })
    await startWithSessionPanelHidden(localized)
    await localized.addInitScript((id) => {
      localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id }))
    }, session)
    await localized.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    return localized
  }

  it.each([['en-US', 'Export / Share'], ['ru-RU', 'Экспорт / Поделиться']])('shows the buttons of the New Session row whole on a phone in %s', async (locale, label) => {
    const phone = await localizedPage(locale, SESSION)
    onTestFailed(() => saveFailureShot(phone, `web-e2e-wasd-new-session-row-${locale}`))
    const button = phone.locator('button[data-placement="newSession"]', { hasText: label })
    await button.waitFor({ timeout: 30_000 })
    const preset = phone.locator('[class*="heroWorkspaceRow"] button[aria-haspopup]').last()
    for (const width of [1280, 520, 390, 360]) {
      await phone.setViewportSize({ width, height: 860 })
      await expect.poll(() => cutOff(phone, 'button[data-placement="newSession"]'), { message: `${width}px` }).toEqual([])
      // Beside the pickers in a wide window, below them in a narrow one.
      const [options, picker] = [await button.boundingBox(), await preset.boundingBox()]
      expect(options!.y >= picker!.y + picker!.height, `${width}px`).toBe(width !== 1280)
    }
    await phone.close()
  }, 120_000)

  it('offers Export / Share in the New Session row of a blank Session, and in the header once the share prompt starts it', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-wasd-export-share-button'))
    // Create devlog shares both placements.
    const newSessionButton = page.locator('button[data-placement="newSession"]', { hasText: 'Export / Share' })
    const headerButton = page.locator('button[data-placement="header"]', { hasText: 'Export / Share' })
    await newSessionButton.waitFor({ timeout: 30_000 })
    expect(await newSessionButton.textContent()).toBe('Export / Share')
    expect(await headerButton.count()).toBe(0)

    await newSessionButton.click()
    const dialog = page.getByRole('dialog', { name: 'Export / Share' })
    expect(await dialog.getByRole('radio', { name: /Share on Explore/u }).isChecked()).toBe(true)
    const confirm = dialog.getByRole('button', { name: 'Share on Explore', exact: true })
    await expect.poll(() => confirm.isEnabled(), { timeout: 10_000 }).toBe(true)
    const settled = scaffold.whenTurnSettled()
    await confirm.click()
    expect(await settled).toBe(SESSION)

    expect(prompted(adapter, SHARE_PROMPT)).toBe(true)
    await headerButton.waitFor({ timeout: 30_000 })
    expect(await headerButton.textContent()).toBe('Export / Share')
    expect(await newSessionButton.count()).toBe(0)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it.each([['en-US', 'Export / Share'], ['ru-RU', 'Экспорт / Поделиться']])('shows the header\'s buttons whole and a readable title in every window width in %s', async (locale, label) => {
    const narrow = await localizedPage(locale, SESSION)
    onTestFailed(() => saveFailureShot(narrow, `web-e2e-wasd-header-actions-${locale}`))
    const buttons = '[data-slot="conversation.session.header.actions"] button'
    const share = narrow.locator(buttons, { hasText: label })
    await share.waitFor({ timeout: 30_000 })
    const lines: Record<number, string> = {}
    for (const width of [1680, 1280, 1024, 768, 520, 390, 360]) {
      await narrow.setViewportSize({ width, height: 860 })
      await expect.poll(() => cutOff(narrow, buttons), { message: `${width}px` }).toEqual([])
      // Export / Share keeps its words in every width.
      expect(await share.innerText(), `${width}px`).toBe(label)
      const title = (): Promise<{ width: number; above: boolean }> => narrow.evaluate(() => {
        const actions = document.querySelector('[data-slot="conversation.session.header.actions"]')!.parentElement!
        const current = actions.previousElementSibling!.querySelector('[class*="crumbCurrent"]')!.getBoundingClientRect()
        return { width: current.width, above: current.bottom <= actions.getBoundingClientRect().top }
      })
      // Room for a word or two of a long title, once the header has laid itself out for the new width.
      await expect.poll(async () => (await title()).width, { message: `${width}px` }).toBeGreaterThanOrEqual(60)
      lines[width] = (await title()).above ? 'below the title' : 'beside the title'
    }
    expect(lines).toEqual({
      1680: 'beside the title', 1280: 'beside the title',
      1024: 'below the title', 768: 'below the title', 520: 'below the title', 390: 'below the title', 360: 'below the title',
    })
    await narrow.close()
  }, 120_000)

  it('asks the agent for a private link with the downloads only when the user unchecks Web, and for an export to desktop, the Web, and Android', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-wasd-export-share-private'))
    const headerButton = page.locator('button[data-placement="header"]', { hasText: 'Export / Share' })
    await headerButton.click({ timeout: 30_000 })
    let dialog = page.getByRole('dialog', { name: 'Export / Share' })
    await dialog.getByRole('radio', { name: /Private link/u }).check()
    await dialog.getByRole('textbox', { name: 'Release notes' }).fill('Friends only')
    // Every share includes Windows and macOS; the Web build starts checked, as recommended, and the user takes it out.
    expect(await dialog.getByRole('checkbox', { name: /Windows|macOS/u }).count()).toBe(0)
    expect(await dialog.getByText('Always included').count()).toBe(2)
    const web = dialog.getByRole('checkbox', { name: 'Web', exact: true })
    expect(await web.isChecked()).toBe(true)
    await web.uncheck()
    let settled = scaffold.whenTurnSettled()
    await dialog.getByRole('button', { name: 'Create private link', exact: true }).click()
    expect(await settled).toBe(SESSION)
    expect(prompted(adapter, PRIVATE_PROMPT)).toBe(true)

    await headerButton.click()
    dialog = page.getByRole('dialog', { name: 'Export / Share' })
    await dialog.getByRole('radio', { name: /Export for desktop, mobile, and Web/u }).check()
    expect(await dialog.getByRole('checkbox', { name: 'Windows' }).isChecked()).toBe(true)
    expect(await dialog.getByRole('checkbox', { name: 'macOS' }).isChecked()).toBe(true)
    expect(await dialog.getByRole('checkbox', { name: 'iOS', exact: true }).isChecked()).toBe(false)
    await dialog.getByRole('checkbox', { name: 'Android', exact: true }).check()
    await dialog.getByRole('checkbox', { name: 'Web', exact: true }).check()
    settled = scaffold.whenTurnSettled()
    await dialog.getByRole('button', { name: 'Export', exact: true }).click()
    expect(await settled).toBe(SESSION)
    expect(prompted(adapter, EXPORT_PROMPT)).toBe(true)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('names the other folder that releases the project\'s game, and asks for a new game when the user checks Release as a new game', async () => {
    // Both folders link to one game on the site, and this computer's release folders say the first one released it,
    // as after copying a released project.
    // The site the composition releases to, from the plugin's site links.
    const plugins: { links(signal: AbortSignal): Promise<{ readonly explore: string }> } | undefined = scaffold.ctx.get('wasdPlugins')
    if (plugins === undefined) throw new Error('the Web composition has no WASD Engine Plugins')
    const site = new URL((await plugins.links(new AbortController().signal)).explore).origin
    const game = { id: 'game-1', slug: 'neon-k3x9q2', title: 'Neon', url: `${site}/games/neon-k3x9q2`, version: 3 }
    const original = join(scaffold.workspaceCwd, 'neon')
    const copy = await gameProject('neon copy', COPY_SESSION)
    for (const folder of [original, copy]) {
      await mkdir(join(folder, '.wasdengine'), { recursive: true })
      await writeFile(join(folder, '.wasdengine', 'game.json'), JSON.stringify({ format: 1, games: { [site]: game } }))
    }
    // The record of src/folders.ts in the plugin's dataRoot, dshHomePath('wasd-plugins').
    const records = join(scaffold.harnessHome, 'wasd-plugins', 'release-folders')
    await mkdir(records, { recursive: true })
    const realOriginal = await realpath(original)
    await writeFile(
      join(records, `${createHash('sha256').update(`${site}\n${game.id}`).digest('hex').slice(0, 32)}.json`),
      JSON.stringify({ format: 1, folders: [{ path: realOriginal, inode: (await stat(realOriginal, { bigint: true })).ino.toString() }] }),
    )
    const second = await newEnglishPage(browser)
    onTestFailed(() => saveFailureShot(second, 'web-e2e-wasd-export-share-button-copy'))
    const errors = watchConsole(second)
    await second.addInitScript((id) => {
      localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id }))
    }, COPY_SESSION)
    await second.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await second.locator('button[data-placement="newSession"]', { hasText: 'Export / Share' }).click({ timeout: 30_000 })
    const dialog = second.getByRole('dialog', { name: 'Export / Share' })
    await dialog.getByText('Latest release: version 3', { exact: false }).waitFor({ timeout: 10_000 })
    await dialog.getByText(`This folder and ${realOriginal} release the same game, as happens when one is a copy of the other.`, { exact: false }).waitFor()
    const newGame = dialog.getByRole('checkbox', { name: 'Release as a new game' })
    expect(await newGame.isChecked()).toBe(false)
    await newGame.check()
    const settled = scaffold.whenTurnSettled()
    await dialog.getByRole('button', { name: 'Share on Explore', exact: true }).click()
    expect(await settled).toBe(COPY_SESSION)
    expect(prompted(adapter, NEW_GAME_PROMPT)).toBe(true)
    expect(errors.pageErrors).toEqual([])
    await second.close()
  }, 120_000)

  it('shows the share card that an answer offers below the answer, asks the agent to share on Explore, and keeps the choice after a reload', async () => {
    await gameProject('neon card', CARD_SESSION)
    const cardPage = await newEnglishPage(browser)
    onTestFailed(() => saveFailureShot(cardPage, 'web-e2e-wasd-share-card'))
    const errors = watchConsole(cardPage)
    await cardPage.addInitScript((id) => {
      localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id }))
    }, CARD_SESSION)
    await cardPage.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    // The composer takes text once the window shows the Session in its game project.
    const input = cardPage.locator('[data-composer-input][contenteditable="true"]').first()
    await input.waitFor({ timeout: 30_000 })
    let settled = scaffold.whenTurnSettled()
    await input.fill('Make the asteroids split when shot.')
    await input.press('Enter')
    expect(await settled).toBe(CARD_SESSION)
    // The Session's agent reads when and how to offer the card.
    expect(texts(adapter.conversation(CARD_SESSION)[0]).some(text => text.includes('# Sharing the game\n'))).toBe(true)

    const card = cardPage.locator('[data-action-card][data-action="share_game"]')
    await card.waitFor({ state: 'visible', timeout: 30_000 })
    expect(await cardPage.locator('[data-turn-tail] [data-action-card][data-action="share_game"]').count()).toBe(1)
    // The answer's block stays hidden; the card shows its title and choices.
    expect(await cardPage.locator('.md-code-block').count()).toBe(0)
    await card.getByText('Share Neon', { exact: true }).waitFor()
    expect(await card.getByRole('button').allTextContents()).toEqual(['Not now', 'Private link', 'Share on Explore'])
    settled = scaffold.whenTurnSettled()
    await card.getByRole('button', { name: 'Share on Explore', exact: true }).click()
    expect(await settled).toBe(CARD_SESSION)
    expect(texts(adapter.conversation(CARD_SESSION).at(-1))).toContain(SHARE_PROMPT)
    const status = card.getByRole('status').getByText('You asked the agent to share the game on Explore.', { exact: true })
    await status.waitFor()
    expect(await card.getByRole('button').count()).toBe(0)

    // The recorded choice replaces the buttons in a reloaded window too.
    await cardPage.reload({ waitUntil: 'load' })
    await status.waitFor({ timeout: 30_000 })
    expect(await card.getByRole('button').count()).toBe(0)
    expect(errors.pageErrors).toEqual([])
    await cardPage.close()
  }, 120_000)
})
