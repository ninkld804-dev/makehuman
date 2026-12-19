/**
 * The order of the game projects in the projects view: most recently active first, by the latest change to the project
 * or to one of its Sessions, with the project whose Session the window shows marked as current.
 */
import { expect, it } from 'vitest'
import { projectRows } from '../src/client/projects.ts'
import { project, sessionList } from './projects-fixture.client.ts'

it('lists the projects most recently active first, by their own changes and their Sessions\'', () => {
  const rows = projectRows([
    project('Asteroids', '2026-11-20T00:00:00.000Z', ['session-a']),
    project('Platformer', '2026-11-25T00:00:00.000Z'),
    project('Racer', '2026-11-10T00:00:00.000Z', ['session-r', 'session-gone']),
  ], sessionList([
    ['session-a', Date.parse('2026-11-28T00:00:00.000Z')],
    ['session-r', Date.parse('2026-11-12T00:00:00.000Z'), true],
  ]))
  expect(rows.map(row => [row.title, row.projectDir, row.current])).toEqual([
    ['Asteroids', '/Users/me/Games/Asteroids', false],
    ['Platformer', '/Users/me/Games/Platformer', false],
    ['Racer', '/Users/me/Games/Racer', true],
  ])
  expect(rows.map(row => row.activeAt)).toEqual([
    Date.parse('2026-11-28T00:00:00.000Z'), Date.parse('2026-11-25T00:00:00.000Z'), Date.parse('2026-11-12T00:00:00.000Z'),
  ])
})

it('keeps the registry\'s order for projects active at the same time, and dates an unreadable change as the oldest', () => {
  const rows = projectRows([
    project('First', '2026-11-20T00:00:00.000Z'),
    project('Unreadable', 'not a date'),
    project('Second', '2026-11-20T00:00:00.000Z'),
  ], sessionList([]))
  expect(rows.map(row => [row.title, row.activeAt])).toEqual([
    ['First', Date.parse('2026-11-20T00:00:00.000Z')],
    ['Second', Date.parse('2026-11-20T00:00:00.000Z')],
    ['Unreadable', 0],
  ])
})
