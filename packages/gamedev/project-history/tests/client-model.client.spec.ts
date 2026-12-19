/**
 * What the History screens say: versions grouped by day and titled by what saved them, the words for files changed and
 * for done restores, the dot and banner of each backup state, the failure messages, and the copy of every language.
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { fileSizeText } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { describe, expect, it } from 'vitest'
import { syncText } from '../src/client/BackupCard.tsx'
import { projectFolder } from '../src/client/HistoryTab.tsx'
import { de, en, es, fr, ja, pt, ru, zh, type ProjectHistoryKey } from '../src/client/locales.ts'
import { dateText, doneText, failureText, fileName, filesText, syncDot, versionDays, versionTitle } from '../src/client/model.ts'
import { bannerOf } from '../src/client/SessionViews.tsx'
import type { ProjectStatusView, SyncView, VersionId, VersionView } from '../src/types.ts'

const t = makeTranslate(en)

function version(id: string, createdAt: number, overrides: Partial<VersionView> = {}): VersionView {
  return {
    id: brandString<VersionId>(id), kind: 'turn', label: '', createdAt, filesChanged: 1, deviceName: 'Desktop', here: true,
    backedUp: true, latest: false, ...overrides,
  }
}

function status(sync: SyncView): ProjectStatusView {
  return { directory: '/games/cube', projectId: null, name: 'Cube', history: 'on', sync, revision: 1 }
}

describe('versions', () => {
  it('groups versions by local day under Today, Yesterday, or the date', () => {
    const now = new Date(2026, 11, 12, 15, 0).getTime()
    const older = new Date(2026, 11, 1, 9, 30).getTime()
    const days = versionDays([
      version('a', now - 60_000),
      version('b', new Date(2026, 11, 12, 0, 5).getTime()),
      version('c', new Date(2026, 11, 11, 23, 55).getTime()),
      version('d', older),
    ], now, t)
    expect(days.map(day => [day.title, day.versions.map(item => item.id)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
      [dateText(older, t), ['d']],
    ])
  })

  it('titles a version by what saved it, quoting the prompt that named it', () => {
    expect(versionTitle({ kind: 'turn', label: '  Add a double jump ' }, t)).toBe('Add a double jump')
    expect(versionTitle({ kind: 'turn', label: '' }, t)).toBe('Agent turn')
    expect(versionTitle({ kind: 'turn-start', label: 'ignored' }, t)).toBe('Changes before an agent turn')
    expect(versionTitle({ kind: 'timer', label: '' }, t)).toBe('Saved automatically')
    expect(versionTitle({ kind: 'restore', label: 'Faster enemies' }, t)).toBe('Restored “Faster enemies”')
    expect(versionTitle({ kind: 'undo', label: '' }, t)).toBe('Undid an agent turn')
    expect(versionTitle({ kind: 'sync', label: 'Laptop work' }, t)).toBe('Combined with “Laptop work”')
  })

  it('counts files and done restores in words', () => {
    expect([0, 1, 3].map(count => filesText(count, t))).toEqual(['No file changes', '1 file changed', '3 files changed'])
    expect([0, 1, 2].map(count => doneText('restored', count, t))).toEqual([
      'Nothing to restore: the files already match.', 'Restored. 1 file changed.', 'Restored. 2 files changed.',
    ])
    expect(doneText('undone', 4, t)).toBe('Turn undone. 4 files changed.')
    expect(doneText('restored', 1, t, '.wasdengine/kept/2026-12-13T10-15-30-123Z')).toBe(
      'Restored. 1 file changed. Files that no version held were in the way and moved to .wasdengine/kept/2026-12-13T10-15-30-123Z.',
    )
    expect(fileName('scenes/level 1/player.gd')).toBe('player.gd')
  })
})

describe('backup states', () => {
  it('gives each state its dot and sentence', () => {
    const cases: [SyncView, string | undefined, string][] = [
      [{ state: 'up-to-date' }, 'done', 'Backed up'],
      [{ state: 'uploading', waitingBytes: 2 * 1024 * 1024 }, 'ongoing', `Uploading ${fileSizeText(2 * 1024 * 1024)}…`],
      [{ state: 'newer', latest: { id: brandString<VersionId>('v'), label: '', createdAt: 0, deviceName: 'Laptop' } }, 'ongoing', 'A newer version from “Laptop” is ready. It\'s applied when the agent\'s turn ends.'],
      [{ state: 'held-elsewhere', holder: { deviceName: 'Laptop', activeAt: 0 } }, 'warning', en['sync.heldElsewhere'].replace('{device}', 'Laptop')],
      [{ state: 'held-elsewhere' }, 'warning', en['sync.heldElsewhereUnnamed']],
      [{ state: 'deleted' }, 'warning', 'Deleted from your account.'],
      [{ state: 'error', error: 'offline' }, 'error', en['sync.error.offline']],
      [{ state: 'error' }, 'error', en['sync.error.failed']],
      [{ state: 'signed-out' }, undefined, en['sync.signedOut']],
    ]
    for (const [sync, dot, text] of cases) {
      expect(syncDot(sync), sync.state).toBe(dot)
      expect(syncText(sync, t), sync.state).toBe(text)
    }
    expect(syncDot({ state: 'off' })).toBeUndefined()
    expect(syncText({ state: 'deleted', purgeAt: new Date(2027, 0, 10).getTime() }, t)).toBe(`Deleted from your account. You can restore it until ${dateText(new Date(2027, 0, 10).getTime(), t)}.`)
  })

  it('raises a banner only for the states that need the user, each with its own dismissal key', () => {
    const latest = { id: brandString<VersionId>('v9'), label: '', createdAt: 0, deviceName: 'Laptop' }
    const held = bannerOf(status({ state: 'held-elsewhere', holder: { deviceName: 'Laptop', activeAt: 0 } }), t)
    expect(held?.text).toBe('This game is open on “Laptop”. Sending a message continues it here.')
    const heldDesk = bannerOf(status({ state: 'held-elsewhere', holder: { deviceName: 'Desk', activeAt: 0 } }), t)
    expect(heldDesk?.key).not.toBe(held?.key)
    expect(bannerOf(status({ state: 'diverged', latest }), t)?.text).toBe('This game also changed on “Laptop”. Choose which version to keep.')
    expect(bannerOf(status({ state: 'other-account' }), t)?.text).toBe(en['banner.otherAccount'])
    expect(bannerOf(status({ state: 'error', error: 'storage-full' }), t)?.text).toBe(en['banner.storageFull'])
    expect(bannerOf(status({ state: 'error', error: 'no-space' }), t)?.text).toBe(en['banner.noSpace'])
    for (const sync of [{ state: 'error', error: 'offline' }, { state: 'up-to-date' }, { state: 'newer', latest }, { state: 'off' }] satisfies SyncView[]) {
      expect(bannerOf(status(sync), t), sync.state).toBeUndefined()
    }
  })
})

describe('failures', () => {
  it('says what went wrong in the user\'s words, naming the files that block an undo or a combine', () => {
    expect(failureText({ code: 'projectHistory/conflict', message: 'x', paths: ['a.gd', 'b.gd'] }, t)).toBe(en['error.conflict'].replace('{files}', 'a.gd, b.gd'))
    expect(failureText({ code: 'projectHistory/conflict', message: 'x', paths: ['a.gd'] }, t, true)).toBe(en['error.combineConflict'].replace('{files}', 'a.gd'))
    expect(failureText({ code: 'projectHistory/busy', message: 'x' }, t)).toBe(en['error.busy'])
    expect(failureText({ code: 'projectHistory/git-missing', message: 'x' }, t)).toBe(en['project.gitMissing'])
    expect(failureText({ code: 'projectHistory/no-space', message: 'x' }, t)).toBe(en['continue.noSpace'])
    expect(failureText({ code: 'projectHistory/no-folder', message: '' }, t)).toBe(en['continue.noFolder'])
    expect(failureText({ code: 'failed', message: 'The connection closed.' }, t)).toBe('Something went wrong. The connection closed.')
  })

  it('shows a Session the History of its folder, or of its Workspace\'s folder', () => {
    expect(projectFolder('/games/cube', '/games')).toBe('/games/cube')
    expect(projectFolder(undefined, '/games/cube')).toBe('/games/cube')
    expect(projectFolder(undefined, undefined)).toBeUndefined()
  })
})

describe('copy', () => {
  it('gives every language every key, and keeps each key\'s placeholders', () => {
    const keys = Object.keys(en).sort()
    const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/gu)].map(match => match[1] ?? '').sort()
    for (const copy of [zh, ja, es, fr, de, ru, pt]) {
      expect(Object.keys(copy).sort()).toEqual(keys)
      for (const key of keys as ProjectHistoryKey[]) expect(placeholders(copy[key]), `${copy['format.locale']} ${key}`).toEqual(placeholders(en[key]))
    }
  })

  it('formats dates in each language', () => {
    const at = new Date(2026, 11, 12, 9, 5).getTime()
    expect(dateText(at, makeTranslate(de))).not.toBe(dateText(at, t))
  })
})
