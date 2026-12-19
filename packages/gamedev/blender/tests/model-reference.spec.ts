/**
 * The `wasd_model` reference against the library it describes: `src/model-reference.ts` is the module that the library's
 * `def` lines and docstrings give now, as `library-source.ts` reads them, and every parameter of a public function is
 * named by its docstring or explained by the reference's opening paragraph. After changing the library, rewrite the module
 * from the repository root with `pnpm exec vitest run packages/gamedev/blender/tests/model-reference.spec.ts -u`.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { WASD_MODEL_REFERENCE } from '../src/model-reference.ts'
import { readLibrary, readLibraryFile, type Library, type LibraryFunction } from './library-source.ts'

/** The generated module, which the first test pins to what the library gives. */
const MODULE = new URL('../src/model-reference.ts', import.meta.url)

/** Parameters that the opening paragraph explains for every function that has them, unless the function's entry says otherwise. */
const CONVENTIONS: readonly string[] = ['name', 'at', 'rot', 'mat', 'seed']

/**
 * The reference's first paragraph: what it holds, the other names that the import gives, what the functions return, and
 * the {@link CONVENTIONS}.
 */
const OPENING = 'wasd_model reference: every function that `from wasd_model import *` gives, with all of its parameters and their '
  + 'defaults; the import also gives bpy, bmesh, math, np (numpy), Vector, and Matrix. A function that makes an object '
  + 'returns it, and one whose first parameter is `ob` changes `ob` in place and returns it, except copy(). Where an entry '
  + 'does not say otherwise, `name` is the name of the object that the function makes, `at` is a shape\'s center (the '
  + 'origin of a lathe\'s profile or an extrude\'s outline), `rot` turns the shape about `at` by degrees about the '
  + 'model\'s X, then Y, then Z axes, each counterclockwise as seen from that axis\'s positive end, so (0, 0, 90) turns +X '
  + 'to +Y, `mat` is the material of all its faces (faces without one bake plain grey), and `seed` picks another random '
  + 'variation. This reference is complete: write the scripts from it and the rest of the guide, without looking for the '
  + 'library\'s source.'

/** The module's JSDoc and the start of its export, up to the reference's text. */
const MODULE_HEAD = `/**
 * The \`wasd_model\` reference that agents connected through WASD Engine's MCP server read in the Blender guide, after
 * the server instructions. Generated from the \`def\` lines and docstrings of the library in \`py/wasd_model/\` by
 * \`tests/model-reference.spec.ts\`, which holds its opening paragraph and fails when this file differs from what the
 * library gives; do not edit it by hand. After changing the library, rewrite it from the repository root with
 * \`pnpm exec vitest run packages/gamedev/blender/tests/model-reference.spec.ts -u\`.
 */

/**
 * An opening paragraph of conventions, then one line per public function of \`wasd_model\` in the order of \`__all__\`:
 * its signature with every parameter and default, and its docstring.
 */
export const WASD_MODEL_REFERENCE = `

/** A parameter of a `def` line with a whole number as its default, such as `segments=1`: its name and the number. */
const WHOLE_DEFAULT = /(\w+)=(\d+)(?=[,)])/u

/** The reference: the opening paragraph, then each function's signature and docstring, with ``x`` written as `x`. */
function reference(library: Library): string {
  const entries = [...library.functions.values()].map(({ signature, docstring }) => `- ${signature}: ${docstring.replace(/``(.+?)``/gu, '`$1`')}`)
  return [OPENING, ...entries].join('\n')
}

/** The module that exports `text` as `WASD_MODEL_REFERENCE`, in a template literal. */
function moduleText(text: string): string {
  return `${MODULE_HEAD}\`${text.replace(/[\\`]|\$\{/gu, match => `\\${match}`)}\`\n`
}

/** The library with `from` replaced by `to` in `file`, which must contain it. */
function changed(file: string, from: string, to: string): Library {
  return readLibrary((name) => {
    const source = readLibraryFile(name)
    if (name !== file) return source
    expect(source).toContain(from)
    return source.replace(from, to)
  })
}

/** The first public function, in `__all__` order, that `accept` takes, with its name. */
function firstFunction(library: Library, accept: (fn: LibraryFunction) => boolean): [string, LibraryFunction] {
  const found = [...library.functions].find(([, fn]) => accept(fn))
  if (found === undefined) throw new Error('no public function of the library has what this test changes')
  return found
}

/** The `def` line and docstring of the public function `name` as its file writes them. */
function definition(name: string, { file }: LibraryFunction): string {
  const match = new RegExp(`^def ${name}\\([\\s\\S]*?"""[\\s\\S]*?"""`, 'mu').exec(readLibraryFile(file))
  if (match === null) throw new Error(`${file} has no def ${name} with a docstring`)
  return match[0]
}

/** The library with the `def` line and docstring of the public function `name` changed by `edit`, which must change them. */
function edited(name: string, fn: LibraryFunction, edit: (text: string) => string): Library {
  const text = definition(name, fn)
  const result = edit(text)
  expect(result).not.toBe(text)
  return changed(fn.file, text, result)
}

/**
 * Each parameter, as `function: parameter`, that neither its function's docstring names, as ``x``, ``x(...)``, or
 * ``x=...``, nor {@link CONVENTIONS} explains.
 */
function unexplained(library: Library): string[] {
  const problems: string[] = []
  for (const [name, { parameters, docstring }] of library.functions) {
    for (const parameter of parameters) {
      if (!CONVENTIONS.includes(parameter) && !new RegExp(`\`\`${parameter}(?!\\w)`, 'u').test(docstring)) problems.push(`${name}: ${parameter}`)
    }
  }
  return problems
}

describe('the wasd_model reference', () => {
  const library = readLibrary()
  const text = reference(library)

  // Before the file snapshot, which -u rewrites while the module imported above keeps the text it had.
  it('exports the text that the module writes', () => {
    expect(moduleText(WASD_MODEL_REFERENCE)).toBe(readFileSync(MODULE, 'utf8'))
  })

  it('is the module that the library gives now, one line per function after the opening paragraph', async () => {
    await expect(moduleText(text)).toMatchFileSnapshot('../src/model-reference.ts')
    expect(text.split('\n')).toHaveLength(1 + library.functions.size)
  })

  it('differs from the module when a docstring or a default of the library changes, but not when a docstring is wrapped anew', () => {
    const module = readFileSync(MODULE, 'utf8')
    const [name, fn] = firstFunction(library, candidate => WHOLE_DEFAULT.test(candidate.signature))
    const line = text.split('\n').find(entry => entry.startsWith(`- ${fn.signature}: `))
    expect(line).toBeDefined()
    const added = (changedText: string): string[] => changedText.split('\n').filter(entry => !text.includes(entry))

    const docstring = reference(edited(name, fn, source => source.replace('"""', '"""Changed. ')))
    expect(moduleText(docstring)).not.toBe(module)
    expect(added(docstring)).toEqual([line?.replace(`- ${fn.signature}: `, `- ${fn.signature}: Changed. `)])

    const [, parameter = '', value = ''] = WHOLE_DEFAULT.exec(fn.signature) ?? []
    const raised = `${parameter}=${String(Number(value) + 1)}`
    const signature = reference(edited(name, fn, source => source.replace(WHOLE_DEFAULT, raised)))
    expect(moduleText(signature)).not.toBe(module)
    expect(added(signature)).toEqual([line?.replace(`${parameter}=${value}`, raised)])

    expect(reference(edited(name, fn, source => source.replace(/"""(\S+) /u, '"""$1\n    ')))).toBe(text)
  })

  it('names every parameter of every public function in its docstring unless the opening paragraph explains it', () => {
    expect(unexplained(library)).toEqual([])
    const explained = (word: string): boolean => CONVENTIONS.includes(word)
    const [name, fn] = firstFunction(library, candidate => !candidate.parameters.every(explained))
    const parameter = fn.parameters.find(candidate => !explained(candidate)) ?? ''
    expect(unexplained(edited(name, fn, source => source.replaceAll(`\`\`${parameter}`, parameter)))).toContain(`${name}: ${parameter}`)
    const parameters = new Set([...library.functions.values()].flatMap(candidate => candidate.parameters))
    for (const convention of CONVENTIONS) {
      expect(parameters).toContain(convention)
      expect(OPENING).toContain(`\`${convention}\``)
    }
  })

  it('names in its opening paragraph the other names that the import gives and the function that takes ob without changing it', () => {
    expect(library.imports).toEqual(['bpy', 'bmesh', 'math', 'np', 'Vector', 'Matrix'])
    expect(OPENING).toContain('the import also gives bpy, bmesh, math, np (numpy), Vector, and Matrix.')
    const named = [...OPENING.matchAll(/(\w+)\(\)/gu)].map(([, name = '']) => name)
    expect(named).toEqual(['copy'])
    expect(library.functions.get('copy')?.parameters[0]).toBe('ob')
  })
})
