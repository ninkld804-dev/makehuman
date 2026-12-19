/**
 * The Blender guide against the `wasd_model` library it teaches: every function the guide calls is one that
 * `from wasd_model import *` gives in Blender, every argument it writes as `name=` is a parameter of that function and
 * every argument it writes as a bare name is the parameter in that position, and its lists of material and glow kinds
 * are the library's. The library is read from the `def` lines and the kind tuples of `py/wasd_model/*.py` by
 * `library-source.ts`, which needs no Blender.
 */
import { describe, expect, it } from 'vitest'
import { BLENDER_INSTRUCTIONS } from '../src/instructions.ts'
import { readLibrary, type Library } from './library-source.ts'

/** One open bracket of the guide: a call of a function, or a bracket of notation or prose. */
interface Frame {
  readonly call: string | undefined
  /** Index of the argument being read. */
  argument: number
  /** Where that argument's text starts in the guide. */
  start: number
}

/**
 * The calls in the guide that do not match the library: functions it does not have, `name=` arguments that are not
 * parameters of the function called, and bare-name arguments that are not the parameter in their position.
 * Positional notation such as `(w, d, h)` or `r or (rx, ry, rz)` is not checked.
 * @param guide - the guide's text.
 * @param library - the library's functions.
 * @returns one sentence per problem; empty when every call matches.
 */
function callDrift(guide: string, library: Library): string[] {
  const problems: string[] = []
  const frames: Frame[] = []
  const check = (frame: Frame, end: number): void => {
    // Notation, prose, and a function the library lacks, which is a problem of its own, have no parameters to check.
    const parameters = frame.call === undefined ? undefined : library.functions.get(frame.call)?.parameters
    if (frame.call === undefined || parameters === undefined) return
    const text = guide.slice(frame.start, end).trim()
    const keyword = /^([A-Za-z_]\w*)=(?!=)/u.exec(text)?.[1]
    if (keyword !== undefined) {
      if (!parameters.includes(keyword)) problems.push(`${frame.call} has no parameter ${keyword}.`)
    } else if (/^[A-Za-z_]\w*$/u.test(text) && parameters[frame.argument] !== text) {
      problems.push(`${frame.call}'s parameter ${String(frame.argument + 1)} is ${parameters[frame.argument] ?? 'missing'}, not ${text}.`)
    }
  }
  for (let index = 0; index < guide.length; index++) {
    const char = guide[index]!
    if (char === '(' || char === '[') {
      const name = char === '(' ? /(?<![\w.])([A-Za-z_]\w*)$/u.exec(guide.slice(0, index))?.[1] : undefined
      if (name !== undefined && !library.functions.has(name)) problems.push(`The library has no function ${name}.`)
      frames.push({ call: name, argument: 0, start: index + 1 })
    } else if (char === ')' || char === ']') {
      const frame = frames.pop()
      if (frame === undefined) problems.push(`A bracket closes at index ${String(index)} that no bracket opened.`)
      else check(frame, index)
    } else if (char === ',' && frames.length > 0) {
      const frame = frames.at(-1)!
      check(frame, index)
      frame.argument++
      frame.start = index + 1
    }
  }
  if (frames.length > 0) problems.push(`${String(frames.length)} ${frames.length === 1 ? 'bracket stays' : 'brackets stay'} open.`)
  return problems
}

/**
 * The kind lists of the guide that differ from the library's: the material kinds after `kind is`, and the glow kinds
 * after the `glow(...)` signature.
 * @param guide - the guide's text.
 * @param library - the library's kinds.
 * @returns one sentence per list that differs.
 */
function kindDrift(guide: string, library: Library): string[] {
  const problems: string[] = []
  const kinds = /kind is ([a-z, ]+), or ([a-z]+)\./u.exec(guide)
  const listed = kinds === null ? [] : [...kinds[1]!.split(', '), kinds[2]!]
  if (listed.join() !== library.kinds.join()) problems.push(`The guide lists the material kinds ${listed.join(', ')}, not ${library.kinds.join(', ')}.`)
  const glows = /glow\([^)]*\): ((?:'[a-z]+'(?:, | or )?)+)/u.exec(guide)
  const glowListed = glows === null ? [] : [...glows[1]!.matchAll(/'([a-z]+)'/gu)].map(match => match[1]!)
  if (glowListed.join() !== library.glowKinds.join()) {
    problems.push(`The guide lists the glow kinds ${glowListed.join(', ')}, not ${library.glowKinds.join(', ')}.`)
  }
  return problems
}

describe('the Blender guide and the wasd_model library', () => {
  const library = readLibrary()

  it('reads the public functions from the library', () => {
    expect([...library.functions.keys()].sort()).toEqual([
      'ball', 'bevel', 'blob', 'blocks', 'box', 'copy', 'cut', 'cylinder', 'dent', 'empty', 'extrude', 'eye', 'finish', 'flat', 'glow',
      'join', 'lathe', 'limb', 'material', 'options', 'paint', 'part', 'pbr', 'planks', 'remesh', 'rock', 'scatter', 'shade', 'simplify',
      'smooth', 'smoothstep', 'sphere', 'tint', 'tube', 'tufts', 'warp',
    ])
    expect(library.functions.get('material')?.parameters).toEqual(['kind', 'color', 'color2', 'scale', 'wear', 'dirt', 'rough', 'bump', 'axis', 'name'])
    expect(library.functions.get('options')?.parameters).toEqual(['density', 'atlas', 'max_atlas', 'tris', 'tile', 'ao', 'glow_size', 'cull'])
    expect(library.kinds).toContain('stone')
    expect(library.glowKinds).toEqual(['embers', 'flat'])
  })

  it('names only functions, parameters, and kinds that the library has', () => {
    expect(callDrift(BLENDER_INSTRUCTIONS, library)).toEqual([])
    expect(kindDrift(BLENDER_INSTRUCTIONS, library)).toEqual([])
  })

  it('fails for a function, a parameter, a position, or a kind that the library lacks', () => {
    const changed = (from: string, to: string): string => {
      expect(BLENDER_INSTRUCTIONS).toContain(from)
      return BLENDER_INSTRUCTIONS.replace(from, to)
    }
    expect(callDrift(changed('rock(name, size, at, rot, seed)', 'boulder(name, size)'), library)).toEqual(['The library has no function boulder.'])
    expect(callDrift(changed('bevel=None)', 'bevel=None, color=None)'), library)).toEqual(['box has no parameter color.'])
    expect(callDrift(changed('hole=False)', 'hollow=False)'), library)).toEqual(['ball has no parameter hollow.'])
    expect(callDrift(changed('copy(ob, name, move, mirror=None)', 'copy(ob, move, name, mirror=None)'), library))
      .toEqual(['copy\'s parameter 2 is name, not move.', 'copy\'s parameter 3 is move, not name.'])
    expect(callDrift('part(ob, pivot', library)).toEqual(['1 bracket stays open.'])
    expect(callDrift('part(ob))', library)).toEqual(['A bracket closes at index 8 that no bracket opened.'])
    expect(kindDrift(changed('gel, or clay.', 'gel, slime, or clay.'), library)[0]).toMatch(/^The guide lists the material kinds .*gel, slime, clay, not /u)
    expect(kindDrift(changed('\'embers\' or \'flat\'', '\'embers\' or \'neon\''), library)).toEqual(['The guide lists the glow kinds embers, neon, not embers, flat.'])
  })
})
