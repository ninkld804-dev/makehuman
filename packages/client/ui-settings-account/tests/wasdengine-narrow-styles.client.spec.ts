/** WASD Engine: the account card and the out-of-usage tile keep their text and controls apart in a narrow window. */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const read = (file: string): string => readFileSync(new URL(`../src/client/${file}`, import.meta.url), 'utf8')
const account = read('AccountSection.module.css')
const tile = read('wasdengine-usage-tile.module.css')

/** The declarations of the last rule of `sheet` with exactly `selector`, which wins over earlier ones. */
const rule = (sheet: string, selector: string): string =>
  [...sheet.matchAll(/^ *([^{}\n]+) \{([^}]*)\}/gm)].filter(([, name]) => name === selector).at(-1)?.[2] ?? ''

it('moves the account link under a name and address that leave it no room, in line with them', () => {
  expect(rule(account, '.card')).toContain('flex-wrap: wrap;')
  const link = rule(account, '.card .accountInfo')
  expect(link).toContain('flex: 0 1 auto;')
  // The text starts past the avatar and the gap after it.
  const avatar = Number(/\bwidth: (\d+)px;/.exec(rule(account, '.avatar'))?.[1])
  const gap = Number(/\bgap: (\d+)px;/.exec(rule(account, '.identity'))?.[1])
  expect(link).toMatch(new RegExp(`margin-left: clamp\\(0px, 100% - \\d+px, ${avatar + gap}px\\);`))
})

it('fills the line under the text with the tile\'s buttons on a phone', () => {
  expect(rule(tile, '.card')).toContain('container-type: inline-size;')
  const phone = /@container \(max-width: 360px\) \{\n([\s\S]*?)^\}/m.exec(tile)?.[1] ?? ''
  expect(rule(phone, '.actions')).toContain('flex: 1 1 100%;')
  expect(rule(phone, '.actions > *')).toContain('flex: 1 1 auto;')
})
