/**
 * WASD Engine: the widths at which a Session header with a game project's actions gives way. The title row of this
 * package, the preset label, the switch between the agents, and the actions of three plugins each style their own part
 * against the one title row, so their widths have to agree.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')
const header = read('client/ui-conversation/src/client/skeleton/ConversationRoot.module.css')
const presetLabel = read('client/ui-agent-preset/src/client/AgentPresetLabel.module.css')
const agentSwitch = read('gamedev/ui-game-mcp/src/client/WorkflowToggle.module.css')
const actions = {
  exportShare: read('gamedev/wasd-plugins/src/client/ExportShareButton.module.css'),
  createDevlog: read('gamedev/devlog/src/client/CreateDevlogButton.module.css'),
  addons: read('gamedev/game-addons/src/client/AddonsButton.module.css'),
  multiplayer: read('gamedev/wasd-plugins/src/client/MultiplayerButton.module.css'),
}

/** A block that leaves a part's `display` to the title row, with the width it starts above and the part's own display. */
const YIELDS = /^@container \((\d+)px < width <= \d+px\) \{\n[^}]*display: var\(--dsh-header-beside-actions-display, ([a-z-]+)\);/gm

/** A container query block of a sheet, which applies up to `width` pixels. */
interface Narrow {
  readonly width: number
  readonly body: string
}

/** The container query blocks of a sheet, in order. */
function narrow(sheet: string): Narrow[] {
  return [...sheet.matchAll(/^@container \((?:\d+px < )?width <= (\d+)px\) \{\n([\s\S]*?)^\}/gm)]
    .map(([, width, body = '']) => ({ width: Number(width), body }))
}

/** A label's rule that hides it: always, or while the title row holds a game project's actions. */
const HIDES_LABEL = /[lL]abel \{\s*display: (?:none|var\(--dsh-header-beside-actions-display, [a-z-]+\));/

/** The widest title row that hides the label of `sheet` in every language, and in those with longer words than English and Chinese. */
function labelYields(sheet: string): { readonly every: number; readonly long: number } {
  const hides = narrow(sheet).filter(({ body }) => HIDES_LABEL.test(body))
  const every = hides.filter(({ body }) => !body.includes(':lang(en)')).map(({ width }) => width)
  return { every: Math.max(0, ...every), long: Math.max(0, ...hides.map(({ width }) => width)) }
}

const ownLine = narrow(header).find(({ body }) => /\.titleCluster:has\(\.headerActions button\) \{\s*display: contents;/.test(body))?.width

describe('a narrow header with a game project\'s actions', () => {
  it('tells the preset label and the switch that it holds the actions, and leaves both as they are without them', () => {
    expect(header).toMatch(/^\.titleRow:has\(\.headerActions button\) \{\n {2}--dsh-header-beside-actions-display: none;$/m)
    for (const [name, sheet, own] of [['preset label', presetLabel, 'inline-flex'], ['switch', agentSwitch, 'inline']] as const) {
      const yields = [...sheet.matchAll(YIELDS)]
      expect(yields.length, name).toBeGreaterThan(0)
      // Up to its own width the part hides with and without actions; the property decides from there on.
      const hidden = /^@container \(max-width: (\d+)px\) \{[\s\S]*?\.label \{\s*display: none;/m.exec(sheet)?.[1]
      expect(yields.map(([, from]) => from), name).toEqual(yields.map(() => hidden))
      expect(yields.map(([, , display]) => display), name).toEqual(yields.map(() => own))
    }
    expect(presetLabel).toMatch(/^\.label \{\n {2}display: inline-flex;/m)
  })

  it('gives every action the height of the header\'s controls where the actions take a line of their own', () => {
    expect(ownLine).toBeGreaterThan(0)
    for (const [name, sheet] of Object.entries(actions)) {
      const line = narrow(sheet).filter(({ body }) => /\.trigger(?:\[data-placement='header'\])? \{[^}]*\bheight: 28px;/.test(body))
      expect(line.map(({ width }) => width), name).toEqual([ownLine])
    }
  })

  it('takes the words away from the preset first, then from Add-ons and Multiplayer together, then from the switch, before the title', () => {
    const preset = labelYields(presetLabel)
    const addons = labelYields(actions.addons)
    const switched = labelYields(agentSwitch)
    expect(labelYields(actions.multiplayer)).toEqual(addons)
    expect(preset.every).toBeGreaterThan(addons.every)
    expect(preset.long).toBeGreaterThan(addons.long)
    expect(addons.every).toBeGreaterThan(switched.every)
    expect(switched.every).toBeGreaterThan(ownLine ?? 0)
    // The longer words of other languages yield in wider rows.
    expect(preset.long).toBeGreaterThan(preset.every)
    expect(addons.long).toBeGreaterThan(addons.every)
  })

  it('keeps Export / Share in words, and Create devlog until the row of a phone', () => {
    expect(labelYields(actions.exportShare)).toEqual({ every: 0, long: 0 })
    const devlog = labelYields(actions.createDevlog)
    expect(devlog.long).toBe(devlog.every)
    expect(devlog.every).toBeGreaterThan(0)
    // A 520px window, the Desktop app's narrowest, leaves the row 436px; a 390px phone leaves it 306px.
    expect(devlog.every).toBeLessThan(436)
  })
})
