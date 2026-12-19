/**
 * The Create devlog button of a game project's Session through the shipped Web composition. A blank Session offers it
 * in the New Session row; its dialog lists the devlog's entries newest first with their clips, previewed from the
 * devlog media route, and leaves the entry that a rendered devlog video covers unchecked; Next makes the devlog video's
 * folder and sends the blank Session the prompt to make the video. The started Session offers the button in its header,
 * where Next starts the next devlog video in a new Session of the project.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { launchWebScaffold, watchConsole, type WebScaffold } from './scaffold.ts'
import { newEnglishPage, saveFailureShot } from './support.ts'

const PROVIDER = 'devlog-create-web-test'
const MODEL = 'scripted'
const SESSION = SessionId('devlog-blank')

/** The devlog of the test's game: two days, three entries, and the first one in a rendered devlog video. */
const DEVLOG = [
  '# Devlog', '',
  '## 2026-11-20', '', '### First level', '', 'A meadow with three paths.', '', 'Video: [videos/2026-11-20-first-level.mp4](videos/2026-11-20-first-level.mp4)', '',
  '## 2026-11-28', '', '### Double jump', '', '- Second jump at 70% height', '',
  'Video: [videos/2026-11-28-double-jump.mp4](videos/2026-11-28-double-jump.mp4)', '',
  'Image: [images/2026-11-28-double-jump.png](images/2026-11-28-double-jump.png)', '',
  '### Faster loading', '', 'Levels load in under a second.', '',
].join('\n')

/** Answers every request with one text block and keeps the requests. */
class AnsweringAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'On it.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'On it.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Whether the latest request to the model carries `text` as a user message. */
function prompted(adapter: AnsweringAdapter, text: string): boolean {
  return adapter.requests.at(-1)?.messages.flatMap(message => message.role === 'user' ? message.content : [])
    .some(block => block.type === 'text' && block.text === text) === true
}

/** Today's local date, which names a new devlog video's folder. */
function today(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

describe('web e2e: Create devlog button of a game project Session', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let project: string
  let tripwire: ReturnType<typeof watchConsole>
  const adapter = new AnsweringAdapter()

  async function file(path: string, content: string): Promise<void> {
    await mkdir(dirname(join(project, path)), { recursive: true })
    await writeFile(join(project, path), content)
  }

  beforeAll(async () => {
    scaffold = await launchWebScaffold()
    scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([PROVIDER], adapter), 'Create devlog answering adapter')
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider: PROVIDER, model: MODEL })
    project = join(scaffold.workspaceCwd, 'cube')
    await file('project.godot', 'config_version=5\n\n[application]\n\nconfig/name="Cube"\n')
    await file('devlog/DEVLOG.md', DEVLOG)
    for (const clip of ['videos/2026-11-20-first-level.mp4', 'videos/2026-11-28-double-jump.mp4', 'images/2026-11-28-double-jump.png']) {
      await file(`devlog/${clip}`, 'media')
    }
    await file('devlog/episodes/2026-11-21/episode.json', JSON.stringify({
      number: 1, created: '2026-11-21T10:00:00.000Z', format: 'landscape', notes: '',
      entries: [{ date: '2026-11-20', title: 'First level', media: ['devlog/videos/2026-11-20-first-level.mp4'] }],
    }))
    await file('devlog/episodes/2026-11-21/cube-devlog-1.mp4', 'video')
    const workspace = await scaffold.ctx.workspaceRegistry.create(project)
    const handle = await scaffold.ctx.agents.create({
      sessionId: SESSION, meta: { cwd: project }, agentOptions: scaffold.ctx.agentDefaultModel.currentSelection(),
    })
    try {
      await workspace.attachSession(SESSION)
    } finally {
      await handle.dispose()
    }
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

  it('offers Create devlog in the New Session row of a blank Session and sends it the prompt for the chosen changes', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-devlog-create-button'))
    await page.locator('button[data-placement="newSession"]', { hasText: 'Create devlog' }).click({ timeout: 30_000 })
    const dialog = page.getByRole('dialog', { name: 'Create devlog' })
    await dialog.getByText('Double jump').waitFor({ timeout: 10_000 })
    const entry = (title: string) => dialog.getByRole('listitem').filter({ hasText: title }).getByRole('checkbox').first()
    expect(await dialog.getByRole('listitem').allTextContents()).toEqual([
      expect.stringContaining('Faster loading') as string, expect.stringContaining('Double jump') as string, expect.stringContaining('First level') as string,
    ])
    expect([await entry('Faster loading').isChecked(), await entry('Double jump').isChecked(), await entry('First level').isChecked()]).toEqual([true, true, false])

    // The preview plays the clip from the devlog media route, with its media type.
    const source = await dialog.locator('video').first().getAttribute('src')
    if (source === null) throw new Error('the clip has no preview')
    const preview = await scaffold.hostFetch(new URL(source).pathname.replace(/^.*\/api\//u, '/api/') + new URL(source).search)
    expect([preview.status, preview.headers.get('Content-Type')]).toEqual([200, 'video/mp4'])

    await dialog.getByRole('checkbox', { name: 'Use 2026-11-28-double-jump.png' }).uncheck()
    await dialog.getByRole('radio', { name: /Vertical/u }).check()
    await dialog.getByRole('textbox', { name: 'Notes' }).fill('Keep it upbeat.')
    const settled = scaffold.whenTurnSettled()
    await dialog.getByRole('button', { name: 'Next', exact: true }).click()
    expect(await settled).toBe(SESSION)
    const folder = `devlog/episodes/${today()}`
    expect(prompted(adapter, 'Make devlog #2 of this game with the devlog-video skill: a vertical video, 1080x1920, under a minute long. '
      + `Keep its files in ${join(project, folder)}, whose episode.json lists what it covers. Cover these changes from ${join(project, 'devlog/DEVLOG.md')}:\n`
      + `- 2026-11-28 · Double jump (clips: ${join(project, 'devlog/videos/2026-11-28-double-jump.mp4')})\n`
      + '- 2026-11-28 · Faster loading (no clip; record one)\n\nMy notes: Keep it upbeat.')).toBe(true)
    expect(JSON.parse(await readFile(join(project, folder, 'episode.json'), 'utf8'))).toMatchObject({ number: 2, format: 'vertical', notes: 'Keep it upbeat.' })
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)

  it('starts the next devlog video in a new Session from the header of a started Session', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-devlog-create-button-header'))
    await page.locator('button[data-placement="header"]', { hasText: 'Create devlog' }).click({ timeout: 30_000 })
    const dialog = page.getByRole('dialog', { name: 'Create devlog' })
    await dialog.getByText('Double jump').waitFor({ timeout: 10_000 })
    const settled = scaffold.whenTurnSettled()
    await dialog.getByRole('button', { name: 'Next', exact: true }).click()
    const started = await settled
    expect(started).not.toBe(SESSION)
    expect(prompted(adapter, 'Make devlog #2 of this game with the devlog-video skill: a landscape video, 1920x1080, one to four minutes long. '
      + `Keep its files in ${join(project, `devlog/episodes/${today()}-2`)}, whose episode.json lists what it covers. Cover these changes from ${join(project, 'devlog/DEVLOG.md')}:\n`
      + `- 2026-11-28 · Double jump (clips: ${join(project, 'devlog/videos/2026-11-28-double-jump.mp4')}, ${join(project, 'devlog/images/2026-11-28-double-jump.png')})\n`
      + '- 2026-11-28 · Faster loading (no clip; record one)')).toBe(true)
    expect(tripwire.pageErrors).toEqual([])
  }, 120_000)
})
