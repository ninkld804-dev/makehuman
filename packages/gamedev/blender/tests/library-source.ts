/**
 * Reader of the `wasd_model` library for the specs that check text against it: the names of the Blender branch of
 * `__all__` in `py/wasd_model/__init__.py`, each public function's file, `def` line, parameters, and docstring, and
 * the material and glow kinds. It reads the `.py` files as text, which needs no Blender.
 */
import { readFileSync } from 'node:fs'
import { MODEL_LIBRARY } from '../src/models.ts'

/** One public function of the library, as its source writes it. */
export interface LibraryFunction {
  /** The file of `py/wasd_model/` that defines it, such as `shapes.py`. */
  readonly file: string
  /** The parameters' names in order. */
  readonly parameters: readonly string[]
  /** The `def` line without `def` and its colon, whitespace collapsed to single spaces: `part(ob, pivot=None, parent=None)`. */
  readonly signature: string
  /** The docstring as one paragraph: its text between the triple quotes, whitespace collapsed to single spaces. */
  readonly docstring: string
}

/** What `from wasd_model import *` gives in Blender, and the kind lists. */
export interface Library {
  /** The public functions in the order of `__all__`. */
  readonly functions: ReadonlyMap<string, LibraryFunction>
  /** The other names of `__all__`, in its order: modules and classes that the import passes on, such as `bpy`. */
  readonly imports: readonly string[]
  /** The material kinds of `KINDS` in `materials.py`. */
  readonly kinds: readonly string[]
  /** The glow kinds of `GLOW_KINDS` in `materials.py`. */
  readonly glowKinds: readonly string[]
}

/**
 * Read a file of the library from this package.
 * @param file - a file name in `py/wasd_model/`, such as `shapes.py`.
 * @returns the file's text.
 */
export function readLibraryFile(file: string): string {
  return readFileSync(new URL(file, MODEL_LIBRARY), 'utf8')
}

/** Split `text` at the commas outside brackets and quotes, trimming each piece and dropping empty ones. */
function topLevel(text: string): string[] {
  const pieces: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '\'' || char === '"') {
      quote = char
    } else if ('([{'.includes(char)) {
      depth++
    } else if (')]}'.includes(char)) {
      depth--
    } else if (char === ',' && depth === 0) {
      pieces.push(text.slice(start, index).trim())
      start = index + 1
    }
  }
  pieces.push(text.slice(start).trim())
  return pieces.filter(piece => piece !== '')
}

/** The text between the bracket at `open` and its partner, outside quotes. */
function bracketed(text: string, open: number): string {
  let depth = 0
  let quote = ''
  for (let index = open; index < text.length; index++) {
    const char = text[index]!
    if (quote !== '') {
      if (char === quote) quote = ''
    } else if (char === '\'' || char === '"') {
      quote = char
    } else if ('([{'.includes(char)) {
      depth++
    } else if (')]}'.includes(char) && --depth === 0) {
      return text.slice(open + 1, index)
    }
  }
  throw new Error(`no closing bracket after index ${String(open)}`)
}

/** The strings of the first tuple or list of string literals assigned to `name` in `source`, at any indentation. */
function stringList(source: string, name: string): string[] {
  const start = new RegExp(`^ *${name} = [([]`, 'mu').exec(source)
  if (start === null) throw new Error(`${name} is not assigned a tuple or list`)
  return topLevel(bracketed(source, start.index + start[0].length - 1)).map(item => item.replace(/^'|'$/gu, ''))
}

/** The top-level function `name` of `source`: its `def` line and the docstring that starts its body. */
function libraryFunction(source: string, name: string, module: string): LibraryFunction {
  const def = new RegExp(`^def ${name}\\(`, 'mu').exec(source)
  if (def === null) throw new Error(`${module}.py has no top-level def ${name}`)
  const open = def.index + def[0].length - 1
  const inside = bracketed(source, open)
  const docstring = /^:\n +"""([\s\S]*?)"""/u.exec(source.slice(open + inside.length + 2))?.[1]
  if (docstring === undefined) throw new Error(`def ${name} in ${module}.py does not end with "):" and start its body with a """ docstring`)
  return {
    file: `${module}.py`,
    parameters: topLevel(inside).map(parameter => parameter.split('=')[0]!.trim()),
    signature: `${name}(${inside.replace(/\s+/gu, ' ').trim()})`,
    docstring: docstring.replace(/\s+/gu, ' ').trim(),
  }
}

/**
 * Read the library: the Blender branch of `__all__` in `__init__.py`, the modules that it imports the functions from,
 * their `def` lines and docstrings, and the kind tuples of `materials.py`.
 * @param read - reads a file of the library by its name; a spec passes a reader that changes one file.
 * @returns the public functions in `__all__` order, the other names of `__all__`, and the kind lists.
 */
export function readLibrary(read: (file: string) => string = readLibraryFile): Library {
  const init = read('__init__.py')
  const modules = new Map<string, string>()
  for (const [, module, names] of init.matchAll(/^ {4}from \.(\w+) import ([\w, ]+)$/gmu)) {
    for (const name of names!.split(',')) modules.set(name.trim(), module!)
  }
  const sources = new Map<string, string>()
  const functions = new Map<string, LibraryFunction>()
  const imports: string[] = []
  // The first __all__ is the Blender branch; the one without Blender lists only smoothstep and math.
  for (const name of stringList(init, '__all__')) {
    const module = modules.get(name)
    // bpy, bmesh, math, np, Vector, and Matrix are modules and classes, not the library's functions.
    if (module === undefined) {
      imports.push(name)
      continue
    }
    const source = sources.get(module) ?? read(`${module}.py`)
    sources.set(module, source)
    functions.set(name, libraryFunction(source, name, module))
  }
  const materials = read('materials.py')
  return { functions, imports, kinds: stringList(materials, 'KINDS'), glowKinds: stringList(materials, 'GLOW_KINDS') }
}
