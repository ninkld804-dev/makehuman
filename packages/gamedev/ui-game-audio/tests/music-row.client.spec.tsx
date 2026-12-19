// @vitest-environment jsdom
/**
 * The ElevenLabs plugin's `elevenlabs_music` row: the generic tool row's look in every state, and, for music that ACE
 * Music composed as the result's metadata says, a link to ACE Music on the collapsed row itself, outside the disclosure
 * target, which opens where the Chat opens links.
 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownDelegateProvider } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ToolCallOwnerProps, ToolCallPhaseProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import * as locales from '../src/client/locales.ts'
import { MusicRow, musicRowModel, type MusicRowProps } from '../src/client/MusicRow.tsx'
import credit from '../src/client/AceMusicCredit.module.css'
import css from '../src/client/MusicRow.module.css'

afterEach(cleanup)

const ARGS = '{"prompt":"calm lofi with soft piano\\nfor the main menu","path":"audio/music/menu.mp3","duration_seconds":30,"instrumental":true}'
const SAVED = 'Saved 30.0 s of music (ACE Music v1 Flash, instrumental) to audio/music/menu.mp3 (1 KB). To repeat it in Godot, set loop=true under [params] in its .import file once Godot has imported it.'
const CREDIT = 'Credit: ACE Music, https://acemusic.ai'

type ResultBlock = Extract<ToolCallPhaseProps, { readonly phase: 'result' }>['block']
type StartBlock = Extract<ToolCallPhaseProps, { readonly phase: 'start' }>['block']

function settled(over: Partial<ResultBlock> = {}): ResultBlock {
  const call = over.call === undefined ? { name: 'elevenlabs_music', argsRaw: ARGS } : over.call
  return {
    kind: 'tool-result',
    seq: 3,
    time: 3_000,
    callId: 'call-music',
    name: 'elevenlabs_music',
    args: call === null ? PartialArguments.EMPTY : PartialArguments.fromText(call.argsRaw),
    call,
    callTime: 2_000,
    content: [{ type: 'text', text: `${SAVED}\n${CREDIT}` }],
    isError: false,
    meta: { model: 'ace-music-v1-flash' },
    subCalls: [],
    ...over,
  }
}

function started(argsRaw = ARGS): StartBlock {
  return {
    phase: 'start', args: PartialArguments.fromText(argsRaw), callId: 'call-music', name: 'elevenlabs_music', argsRaw, turn: 1, step: 1, time: 2_000, subCalls: [],
  }
}

/** A disclosure that keeps its own state, as the Chat's does within one Turn. */
function useDisclosure(): ReturnType<ToolCallOwnerProps['useDisclosure']> {
  const [expanded, setExpanded] = useState(false)
  return { expanded, setExpanded, toggle: () => { setExpanded(open => !open) } }
}

function props(view: ToolCallPhaseProps, inspect?: () => void, dictionary: Record<string, string> = locales.en): MusicRowProps {
  return {
    ...view,
    callId: view.block.callId,
    toolName: 'elevenlabs_music',
    useDisclosure,
    loadImage: vi.fn<ToolCallOwnerProps['loadImage']>(),
    openFile: vi.fn(),
    inspect,
    t: makeTranslate(dictionary),
  }
}

function rowOf(container: HTMLElement): HTMLElement {
  const row = container.querySelector<HTMLElement>('[data-tool="elevenlabs_music"] [data-disclosure-row]')
  if (row === null) throw new Error('no row')
  return row
}

describe('MusicRow for music that ACE Music composed', () => {
  it('shows a legible link to ACE Music on the collapsed row, outside the row\'s toggle', () => {
    const view = render(<MusicRow {...props({ phase: 'result', block: settled() })} />)
    const row = rowOf(view.container)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    const link = screen.getByRole('link', { name: 'ACE Music' })
    expect(link.getAttribute('href')).toBe('https://acemusic.ai')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(row.contains(link)).toBe(false)
    expect(link.closest('[data-disclosure-header]')).toBe(row.parentElement)
    expect([...link.classList]).toEqual([credit.link, css.creditLink])
    // A click on the link opens it and leaves the row as it was.
    fireEvent.click(link)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(within(row).getByText('elevenlabs_music · calm lofi with soft piano')).toBeTruthy()
  })

  it('keeps the link while the row is open, with the credit in the output', () => {
    const inspect = vi.fn()
    const view = render(<MusicRow {...props({ phase: 'result', block: settled() }, inspect)} />)
    fireEvent.click(rowOf(view.container))
    expect(rowOf(view.container).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('link', { name: 'ACE Music' })).toBeTruthy()
    expect(view.container.textContent).toContain(`OUT${SAVED}\n${CREDIT}`)
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }))
    expect(inspect).toHaveBeenCalledTimes(1)
  })

  it('opens the link where the Chat opens links on a plain click, and leaves other clicks to the browser', () => {
    const openExternalLink = vi.fn()
    render(<MarkdownDelegateProvider openExternalLink={openExternalLink}><MusicRow {...props({ phase: 'result', block: settled() })} /></MarkdownDelegateProvider>)
    const link = screen.getByRole('link', { name: 'ACE Music' })
    expect(fireEvent.click(link)).toBe(false)
    expect(openExternalLink).toHaveBeenCalledWith('https://acemusic.ai')
    for (const modified of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      expect(fireEvent.click(link, modified), JSON.stringify(modified)).toBe(true)
    }
    expect(openExternalLink).toHaveBeenCalledTimes(1)
  })

  it('names ACE Music in every language', () => {
    for (const dictionary of [locales.zh, locales.en, locales.ja, locales.es, locales.fr, locales.de, locales.ru, locales.pt]) {
      expect(dictionary['credit.name']).toBe('ACE Music')
      const view = render(<MusicRow {...props({ phase: 'result', block: settled() }, undefined, dictionary)} />)
      expect(within(view.container).getByRole('link').textContent).toBe('ACE Music')
      view.unmount()
    }
  })
})

describe('MusicRow for other music and other states', () => {
  it('looks like the generic row for music by ElevenLabs, and for a result of a version that named no model', () => {
    for (const meta of [{ model: 'music_v2_5' }, undefined]) {
      const view = render(<MusicRow {...props({ phase: 'result', block: settled({ meta, content: [{ type: 'text', text: SAVED }] }) })} />)
      const row = rowOf(view.container)
      expect(row.getAttribute('role')).toBe('button')
      expect(row.textContent).toBe('Tool callelevenlabs_music · calm lofi with soft piano')
      expect(row.querySelector('svg[data-icon="dsw-icon-sparkle-regular"]')).not.toBeNull()
      expect(view.container.querySelector('[data-tool="elevenlabs_music"]')?.getAttribute('data-state')).toBe('ok')
      expect(view.queryByRole('link')).toBeNull()
      expect(view.container.querySelector('[data-has-accessory]')).toBeNull()
      view.unmount()
    }
  })

  it('shows no link for metadata that does not name ACE Music v1 Flash, beside text without the credit line', () => {
    for (const meta of [null, 'ace-music-v1-flash', ['ace-music-v1-flash'], { model: 'ACE-MUSIC-V1-FLASH' }, { models: 'ace-music-v1-flash' }]) {
      const view = render(<MusicRow {...props({ phase: 'result', block: settled({ meta, content: [{ type: 'text', text: SAVED }] }) })} />)
      expect(view.queryByRole('link'), JSON.stringify(meta)).toBeNull()
      view.unmount()
    }
  })

  it('shows the input as indented JSON and the output when expanded', () => {
    const view = render(<MusicRow {...props({ phase: 'result', block: settled({ meta: { model: 'music_v2_5' }, content: [{ type: 'text', text: SAVED }] }) })} />)
    expect(view.container.textContent).not.toContain('IN')
    fireEvent.keyDown(rowOf(view.container), { key: 'Enter' })
    expect(view.container.textContent).toContain(`IN${JSON.stringify(JSON.parse(ARGS), null, 2)}`)
    expect(view.container.textContent).toContain(`OUT${SAVED}`)
    expect(view.queryByRole('button', { name: 'Inspect' })).toBeNull()
  })

  it('shows a failure\'s first line in the error color, and no link', () => {
    const view = render(<MusicRow {...props({ phase: 'result', block: settled({
      isError: true,
      error: { name: 'ToolError', code: 'failed' },
      content: [{ type: 'text', text: 'Usage limit reached.\nUpgrade your plan.' }],
    }) })} />)
    expect(view.container.querySelector('[data-tool="elevenlabs_music"]')?.getAttribute('data-state')).toBe('error')
    const summary = within(rowOf(view.container)).getByText('Usage limit reached.')
    expect(summary.closest(`.${String(css.errorSummary)}`)).not.toBeNull()
    expect(view.container.textContent).toContain('Failed')
    expect(view.queryByRole('link')).toBeNull()
    fireEvent.click(rowOf(view.container))
    expect(view.container.querySelector('[data-error]')?.textContent).toBe('Usage limit reached.\nUpgrade your plan.')
  })

  it('names a failure without text by its error, and keeps the summary of a failure that starts with an empty line', () => {
    const named = render(<MusicRow {...props({ phase: 'result', block: settled({ isError: true, error: { name: 'ToolError', code: 'aborted' }, content: [] }) })} />)
    expect(within(rowOf(named.container)).getByText('ToolError: aborted')).toBeTruthy()
    named.unmount()
    const blank = render(<MusicRow {...props({ phase: 'result', block: settled({ isError: true, content: [{ type: 'text', text: '\nlater' }] }) })} />)
    expect(rowOf(blank.container).textContent).toBe('Tool call')
  })

  it('keeps the link for a call stopped once its piece was saved, whose text credits ACE Music after the error', () => {
    const view = render(<MusicRow {...props({ phase: 'result', block: settled({
      isError: true, error: { name: 'AbortError', code: 'ABORTED' }, content: [{ type: 'text', text: `Error: tool call aborted\n${SAVED}\n${CREDIT}` }], meta: undefined,
    }) })} />)
    expect(screen.getByRole('link', { name: 'ACE Music' }).getAttribute('href')).toBe('https://acemusic.ai')
    view.unmount()
    // Only the whole line credits ACE Music.
    const quoted = render(<MusicRow {...props({ phase: 'result', block: settled({
      isError: true, error: { name: 'AbortError', code: 'ABORTED' }, content: [{ type: 'text', text: `Error: "${CREDIT}"` }], meta: undefined,
    }) })} />)
    expect(quoted.queryByRole('link')).toBeNull()
  })

  it('marks an interrupted call as stopped in the warning color', () => {
    const view = render(<MusicRow {...props({ phase: 'result', block: settled({
      isError: true, error: { name: 'ToolError', code: 'interrupted' }, content: [{ type: 'text', text: 'Interrupted.' }], meta: undefined,
    }) })} />)
    expect(view.container.querySelector('[data-tool="elevenlabs_music"]')?.getAttribute('data-state')).toBe('stopped')
    expect(within(rowOf(view.container)).getByText('elevenlabs_music · calm lofi with soft piano').closest(`.${String(css.stoppedSummary)}`)).not.toBeNull()
    expect(view.container.textContent).toContain('Stopped')
  })

  it('shows a running call with its prompt and input, and a preparing one with its tool name alone and no toggle', () => {
    const running = render(<MusicRow {...props({ phase: 'start', block: started() })} />)
    expect(running.container.textContent).toContain('Running')
    expect(rowOf(running.container).textContent).toBe('Tool callelevenlabs_music · calm lofi with soft piano')
    expect(running.queryByRole('link')).toBeNull()
    fireEvent.click(rowOf(running.container))
    expect(running.container.textContent).toContain('IN{')
    running.unmount()
    const preparing = render(<MusicRow {...props({ phase: 'preparing', block: {
      phase: 'preparing', args: PartialArguments.EMPTY, callId: 'call-music', name: 'elevenlabs_music', turn: 1, step: 1, time: 1, subCalls: [],
    } })} />)
    expect(preparing.container.textContent).toContain('Preparing tool call')
    expect(rowOf(preparing.container).getAttribute('role')).toBeNull()
    expect(rowOf(preparing.container).textContent).toBe('Tool callelevenlabs_music')
  })

  it('summarizes arguments without a prompt or that are not JSON by their first line, and a result whose call left the window by its id', () => {
    expect(musicRowModel({ phase: 'start', block: started('{"path":"menu.mp3"}') }).summary).toBe('elevenlabs_music · {"path":"menu.mp3"}')
    expect(musicRowModel({ phase: 'start', block: started('{"prompt":"calm') })).toMatchObject({ summary: 'elevenlabs_music · {"prompt":"calm', input: '{"prompt":"calm' })
    expect(musicRowModel({ phase: 'start', block: started('') })).toMatchObject({ summary: 'elevenlabs_music · call-music', input: null })
    expect(musicRowModel({ phase: 'result', block: settled({ call: null }) })).toMatchObject({ summary: 'elevenlabs_music · call-music', input: null, aceMusic: true })
    expect(musicRowModel({ phase: 'start', block: started('{"prompt":"\\nlater"}') }).summary).toBe('elevenlabs_music')
    const view = render(<MusicRow {...props({ phase: 'start', block: started('{"prompt":"calm') })} />)
    fireEvent.click(rowOf(view.container))
    expect(view.container.textContent).toContain('IN{"prompt":"calm')
    view.unmount()
    // A result whose call left the window still opens to its output, without an IN section.
    const windowless = render(<MusicRow {...props({ phase: 'result', block: settled({ call: null }) })} />)
    fireEvent.click(rowOf(windowless.container))
    expect(windowless.container.textContent).toContain(`OUT${SAVED}`)
    expect(windowless.container.textContent).not.toContain('IN')
    expect(windowless.getByRole('link', { name: 'ACE Music' })).toBeTruthy()
  })

  it('shows a result block that is not text as JSON in the output', () => {
    const image = { type: 'image', attachment: { attachmentId: brandString<AttachmentId>('a1'), mediaType: 'image/png', bytes: 1, width: 1, height: 1 } } as const
    const model = musicRowModel({ phase: 'result', block: settled({ content: [{ type: 'text', text: 'first\n' }, image, { type: 'text', text: 'last' }] }) })
    expect(model.output).toBe(`first\n${JSON.stringify(image, null, 2)}\nlast`)
    expect(musicRowModel({ phase: 'result', block: settled({ content: [] }) })).toMatchObject({ output: null, aceMusic: true })
  })
})
