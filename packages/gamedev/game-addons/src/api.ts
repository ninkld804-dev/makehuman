/**
 * What a Godot add-on's GDScript declares, as action api lists it, made from the source when it is asked for, so it
 * cannot lag behind the source and reads third-party add-ons too. The list covers every script that an agent reaches by
 * name: one with a `class_name`, one registered as an autoload, and one that a listed script preloads under a public
 * constant, those that the add-on's guide names first. For each it gives the file, the class and what it extends, then
 * each signal, enum with its names, public constant and property (exported ones marked), and public function with its
 * parameters' types and defaults, each followed by the first sentence of the `##` comment above it. The keys of a
 * constant dictionary come with it: each key with its `##` comment and any entry of it that is a short one-line
 * dictionary, or, for a dictionary of short strings such as aliases, its pairs. A list that does not fit drops comment
 * sentences, then those keys, then exported properties, the longest scripts' first, and ends with a line that names the
 * scripts it shortened; when that is not enough, a line names the scripts it leaves out; both say how to read one
 * script's whole list. Reading never throws on GDScript it does not understand: a line it cannot read is left out.
 * @module @deepseek-ai/dsh-game-addons/src/api
 */
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join, posix, relative, sep } from 'node:path'
import { projectEntry, readProjectText } from './paths.ts'
import { ProjectFile } from './project-file.ts'
import type { GameAddon } from './types.ts'

/** Folders of an add-on that hold its own tests and examples, whose scripts no game calls. */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['tests', 'test', 'examples', 'example', 'demo'])

/** Most code points of a comment sentence in a list; a longer one is cut and ends in an ellipsis. */
const SENTENCE_CHARS = 110

/** Most code points of a declaration shown with its value, and of a key's one-line dictionary entry. */
const VALUE_CHARS = 120

/** Code points at which a run of keys or of `key: value` pairs wraps to its next line. */
const WRAP_CHARS = 120

/** Most code points of each string value of a dictionary that a list shows as `key: value` pairs, such as aliases. */
const NAME_CHARS = 40

/** The words that start a declaration at the top of a script; a line that starts with one ends an unclosed bracket. */
const DECLARATION_WORDS: ReadonlySet<string> = new Set(['func', 'static', 'var', 'const', 'signal', 'enum', 'class_name', 'class', 'extends'])

/** Annotations that start with `export` and do not export the property after them. */
const GROUP_ANNOTATIONS: ReadonlySet<string> = new Set(['export_group', 'export_subgroup', 'export_category'])

/** One GDScript file of an add-on. */
export interface ScriptSource {
  /** Path relative to the add-on folder, `/`-separated. */
  readonly file: string
  /** The file's text, without the byte order mark that some editors write at its start. */
  readonly text: string
}

/** The GDScript of one add-on as action api reads it. */
export interface AddonSource {
  /** Where the scripts come from: the project's copy of the add-on, or the catalog's own copy. */
  readonly from: 'project' | 'catalog'
  /** The `res://` folder that the add-on is installed in, with a final `/`. */
  readonly resFolder: string
  /** Every `.gd` file outside {@link SKIPPED_FOLDERS}, in code unit order of their paths. */
  readonly scripts: readonly ScriptSource[]
  /** The autoload name of each script that one loads, by its path relative to the add-on folder. */
  readonly autoloads: ReadonlyMap<string, string>
}

/** What a token is; `unclosed` is a string that the script ends before it closes. */
type TokenKind = 'space' | 'newline' | 'comment' | 'string' | 'unclosed' | 'word' | 'open' | 'close' | 'punct'

/** One token of a script: a run of spaces, a line end, a comment, a string, a word, a bracket, or another character. */
interface Token {
  readonly kind: TokenKind
  readonly text: string
  /** Code units from the start of its line; 0 at the line's start. */
  readonly column: number
}

/** One logical line of a script: physical lines joined while a bracket is open or a line ends with a backslash. */
interface LogicalLine {
  /** Its tokens, without the line end that ends it. */
  readonly tokens: readonly Token[]
  /** Whether a bracket was left open, so the line ended at the next declaration and is left out. */
  readonly broken: boolean
}

/** The names that a constant dictionary keys, as a list shows them. */
type NamedValues =
  | { readonly kind: 'pairs'; readonly pairs: readonly (readonly [string, string])[] }
  | { readonly kind: 'keys'; readonly keys: readonly NamedKey[] }

/** One key of a constant dictionary. */
interface NamedKey {
  readonly name: string
  /** The first sentence of the `##` comment above it. */
  readonly doc?: string
  /** Its entries whose values are one-line dictionaries, as `name: {…}`. */
  readonly entries: readonly string[]
}

/** One public declaration at the top of a script. */
interface Member {
  /** The declaration as the list shows it. */
  readonly text: string
  /** The first sentence of the `##` comment above it. */
  readonly doc?: string
  /** Whether it is an exported property. */
  readonly exported: boolean
  /** The keys of a constant dictionary whose value the declaration leaves out. */
  readonly named?: NamedValues
}

/** What one script declares. */
interface ScriptInfo {
  readonly file: string
  readonly className?: string
  readonly extends?: string
  /** Its public constants that preload another script of the add-on: the constant's name and that script's path. */
  readonly preloads: readonly { readonly name: string; readonly file: string }[]
  readonly members: readonly Member[]
}

/** A script of a list, with the names by which an agent reaches it. */
interface ListedScript {
  readonly info: ScriptInfo
  readonly autoload?: string
  readonly preloadedBy?: { readonly file: string; readonly name: string }
}

/**
 * The length of a text in Unicode code points, as result limits count it.
 * @param text - the text.
 * @returns its code points.
 */
function codePoints(text: string): number {
  let count = 0
  for (const _point of text) count += 1
  return count
}

/** The first `count` code points of a text. */
function headOf(text: string, count: number): string {
  return Array.from(text).slice(0, count).join('')
}

const WORD = /[\p{L}\p{N}_]/u

/**
 * The end of the string that starts at `start`, which may span lines: a triple-quoted one, or one quote to the next.
 * @returns the index after it, and whether it closes before the script ends.
 */
function stringEnd(source: string, start: number): { readonly end: number; readonly closed: boolean } {
  const quote = source[start] as string
  const triple = source.startsWith(quote.repeat(3), start)
  let index = start + (triple ? 3 : 1)
  while (index < source.length) {
    const char = source[index]
    if (char === '\\') {
      index += 2
      continue
    }
    if (triple ? source.startsWith(quote.repeat(3), index) : char === quote) return { end: index + (triple ? 3 : 1), closed: true }
    index += 1
  }
  return { end: source.length, closed: false }
}

/**
 * Split a script into tokens. Strings, also ones that span lines, are one token each, so that code inside them, such
 * as a shader's, is never read as the script's.
 * @param text - the script.
 * @returns the tokens, in order.
 */
function tokenize(text: string): Token[] {
  const source = text.replace(/\r\n?/gu, '\n')
  const tokens: Token[] = []
  let index = 0
  let lineStart = 0
  while (index < source.length) {
    const start = index
    const char = source[index] as string
    let kind: TokenKind
    if (char === '\n') {
      index += 1
      kind = 'newline'
    } else if (char === ' ' || char === '\t') {
      while (source[index] === ' ' || source[index] === '\t') index += 1
      kind = 'space'
    } else if (char === '#') {
      while (index < source.length && source[index] !== '\n') index += 1
      kind = 'comment'
    } else if (char === '"' || char === '\'') {
      const string = stringEnd(source, index)
      index = string.end
      kind = string.closed ? 'string' : 'unclosed'
    } else if (WORD.test(char)) {
      while (index < source.length && WORD.test(source[index] as string)) index += 1
      kind = 'word'
    } else {
      index += 1
      kind = char === '(' || char === '[' || char === '{' ? 'open' : char === ')' || char === ']' || char === '}' ? 'close' : 'punct'
    }
    const token = source.slice(start, index)
    tokens.push({ kind, text: token, column: start - lineStart })
    if (kind === 'newline') lineStart = index
    else if ((kind === 'string' || kind === 'unclosed') && token.includes('\n')) lineStart = start + token.lastIndexOf('\n') + 1
  }
  return tokens
}

/** Whether the token at `index` starts a declaration at the start of a line. */
function startsDeclaration(tokens: readonly Token[], index: number): boolean {
  const token = tokens[index]
  if (token === undefined || token.column !== 0) return false
  if (token.kind === 'punct') return token.text === '@'
  return token.kind === 'word' && DECLARATION_WORDS.has(token.text) && tokens[index + 1]?.kind === 'space'
}

/** The last token of a line that is neither a space nor a comment. */
function lastSignificant(tokens: readonly Token[]): Token | undefined {
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index] as Token
    if (token.kind !== 'space' && token.kind !== 'comment') return token
  }
  return undefined
}

/**
 * Join a script's tokens into logical lines. A bracket that a line leaves open joins the lines after it until it
 * closes, unless a line starts with a declaration before then: the open line is left out and the declaration starts a
 * line of its own, so one unclosed bracket costs one line and not the rest of the script. A backslash at a line's end
 * joins the next line and is left out.
 * @param tokens - the script's tokens.
 * @returns its logical lines.
 */
function logicalLines(tokens: readonly Token[]): LogicalLine[] {
  const lines: LogicalLine[] = []
  let current: Token[] = []
  let depth = 0
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as Token
    if (token.kind === 'newline') {
      const last = lastSignificant(current)
      const continued = last?.kind === 'punct' && last.text === '\\'
      if (depth > 0 && startsDeclaration(tokens, index + 1)) {
        lines.push({ tokens: current, broken: true })
        current = []
        depth = 0
        continue
      }
      // The line end stays in the backslash's place, which a declaration's text shows as a space or nothing.
      if (continued) current.splice(current.lastIndexOf(last), 1)
      if (depth > 0 || continued) {
        current.push(token)
        continue
      }
      lines.push({ tokens: current, broken: false })
      current = []
      continue
    }
    if (token.kind === 'open') depth += 1
    else if (token.kind === 'close') depth = Math.max(0, depth - 1)
    current.push(token)
  }
  if (current.length > 0) lines.push({ tokens: current, broken: depth > 0 })
  return lines
}

/** Whether a run of tokens holds a line end, also one inside a string. */
function spansLines(tokens: readonly Token[]): boolean {
  return tokens.some(token => token.kind === 'newline' || (token.kind === 'string' && token.text.includes('\n')))
}

/**
 * Tokens as one line of text: comments left out, a run of spaces as one space, and a line end inside brackets as one
 * space, or as nothing next to a bracket, where a comma before the closing bracket goes too.
 * @param tokens - the tokens.
 * @returns the text, trimmed.
 */
function textOf(tokens: readonly Token[]): string {
  let text = ''
  let gap: 'none' | 'space' | 'line' = 'none'
  for (const token of tokens) {
    if (token.kind === 'comment') continue
    if (token.kind === 'space' || token.kind === 'newline') {
      if (token.kind === 'newline' || gap === 'line') gap = 'line'
      else gap = 'space'
      continue
    }
    if (gap === 'line') {
      if (token.kind === 'close') text = text.replace(/,\s*$/u, '')
      else if (text !== '' && !/[([{]$/u.test(text)) text += ' '
    } else if (gap === 'space' && text !== '') {
      text += ' '
    }
    gap = 'none'
    text += token.text
  }
  return text.trim()
}

/** Tokens without the spaces, line ends, and comments at either end. */
function trimTokens(tokens: readonly Token[]): readonly Token[] {
  let start = 0
  let end = tokens.length
  const blank = (token: Token): boolean => token.kind === 'space' || token.kind === 'newline' || token.kind === 'comment'
  while (start < end && blank(tokens[start] as Token)) start += 1
  while (end > start && blank(tokens[end - 1] as Token)) end -= 1
  return tokens.slice(start, end)
}

/** The index of the next token that is not a space, from `index` on. */
function skipSpaces(tokens: readonly Token[], index: number): number {
  let at = index
  while (at < tokens.length && (tokens[at] as Token).kind === 'space') at += 1
  return at
}

/** The index after the bracket that closes the one at `index`, or the end. */
function closing(tokens: readonly Token[], index: number): number {
  let depth = 0
  for (let at = index; at < tokens.length; at += 1) {
    const token = tokens[at] as Token
    if (token.kind === 'open') depth += 1
    else if (token.kind === 'close') {
      depth -= 1
      if (depth === 0) return at + 1
    }
  }
  return tokens.length
}

/** Split tokens at the commas outside brackets. */
function splitCommas(tokens: readonly Token[]): Token[][] {
  const parts: Token[][] = [[]]
  let depth = 0
  for (const token of tokens) {
    if (token.kind === 'open') depth += 1
    else if (token.kind === 'close') depth -= 1
    if (depth === 0 && token.kind === 'punct' && token.text === ',') {
      parts.push([])
      continue
    }
    (parts[parts.length - 1] as Token[]).push(token)
  }
  return parts
}

/**
 * The first sentence of a `##` comment: up to the first full stop, or with `colon` also the first colon, that a
 * lowercase letter, a digit, a backquote, or a closing parenthesis ends, cut to {@link SENTENCE_CHARS}.
 * @param lines - the comment's lines, `##` included.
 * @param colon - whether a colon ends the sentence too.
 * @returns the sentence, or undefined for an empty comment.
 */
function firstSentence(lines: readonly string[], colon: boolean): string | undefined {
  const text = lines.map(line => line.replace(/^##/u, '').trim()).join(' ').trim()
  if (text === '') return undefined
  const end = (colon ? /(?<=[a-z0-9`)])[.:] /u : /(?<=[a-z0-9`)])\. /u).exec(text)
  const sentence = end === null ? text : text.slice(0, end.index + 1)
  return codePoints(sentence) <= SENTENCE_CHARS ? sentence : `${headOf(sentence, SENTENCE_CHARS - 1).trimEnd()}…`
}

/** The content of a plain string literal, or undefined for a token that is not one. */
function stringValue(token: Token | undefined): string | undefined {
  if (token?.kind !== 'string') return undefined
  const quote = token.text[0] as string
  const triple = token.text.startsWith(quote.repeat(3))
  const body = token.text.slice(triple ? 3 : 1, token.text.length - (triple ? 3 : 1))
  return body.replace(/\\(.)/gu, '$1')
}

/** One entry of a dictionary literal: its key's string, the `##` comment above it, and its value's tokens. */
interface DictionaryEntry {
  readonly key: string
  readonly doc: readonly string[]
  readonly value: readonly Token[]
}

/**
 * The entries of a dictionary literal whose keys are all strings, each with the `##` comment lines that start lines
 * before it.
 * @param tokens - the literal, its braces included.
 * @returns the entries, or undefined for a literal that is not a dictionary of string keys.
 */
function dictionaryEntries(tokens: readonly Token[]): DictionaryEntry[] | undefined {
  const literal = trimTokens(tokens)
  if (literal[0]?.text !== '{' || literal[literal.length - 1]?.text !== '}' || closing(literal, 0) !== literal.length) return undefined
  const entries: DictionaryEntry[] = []
  for (const part of splitCommas(literal.slice(1, -1))) {
    const doc: string[] = []
    // A part starts after the brace or the comma, so a comment before its first line end follows code on its line.
    let lineStart = false
    let index = 0
    // The `##` lines before the key belong to it; a comment after code on its line does not.
    for (; index < part.length; index += 1) {
      const token = part[index] as Token
      if (token.kind === 'newline') lineStart = true
      else if (token.kind === 'comment') {
        if (lineStart && token.text.startsWith('##')) doc.push(token.text)
      } else if (token.kind !== 'space') break
    }
    const rest = trimTokens(part.slice(index))
    if (rest.length === 0) continue
    const key = stringValue(rest[0])
    const colonAt = skipSpaces(rest, 1)
    if (key === undefined || rest[colonAt]?.text !== ':') return undefined
    entries.push({ key, doc, value: trimTokens(rest.slice(colonAt + 1)) })
  }
  return entries
}

/**
 * The keys of a constant's dictionary literal as a list shows them: the pairs of a dictionary whose values are all
 * short strings, else each key with its comment and its one-line dictionary entries.
 * @param value - the constant's value.
 * @returns the keys, or undefined for a value that is not a dictionary of string keys.
 */
function namedValues(value: readonly Token[]): NamedValues | undefined {
  const entries = dictionaryEntries(value)
  if (entries === undefined || entries.length === 0) return undefined
  const strings = entries.map(entry => entry.value.length === 1 ? stringValue(entry.value[0]) : undefined)
  if (strings.every(text => text !== undefined && codePoints(text) <= NAME_CHARS)) {
    return { kind: 'pairs', pairs: entries.map((entry, index) => [entry.key, strings[index] as string] as const) }
  }
  return {
    kind: 'keys',
    keys: entries.map((entry) => {
      const inner = spansLines(entry.value) ? dictionaryEntries(entry.value) : undefined
      const entriesShown = (inner ?? []).flatMap((item) => {
        if (item.value[0]?.text !== '{' || spansLines(item.value) || closing(item.value, 0) !== item.value.length) return []
        const text = textOf(item.value)
        return codePoints(text) <= VALUE_CHARS ? [`${item.key}: ${text}`] : []
      })
      const doc = firstSentence(entry.doc, false)
      return { name: entry.key, ...doc === undefined ? {} : { doc }, entries: entriesShown }
    }),
  }
}

/**
 * The index of the first token outside brackets that a test accepts.
 * @param tokens - the declaration's tokens.
 * @param accepts - the test, given the token and its index; brackets never reach it.
 * @returns the index, or undefined when it accepts none.
 */
function topLevelIndex(tokens: readonly Token[], accepts: (token: Token, index: number) => boolean): number | undefined {
  let depth = 0
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as Token
    if (token.kind === 'open') depth += 1
    else if (token.kind === 'close') depth -= 1
    else if (depth === 0 && accepts(token, index)) return index
  }
  return undefined
}

/** The index of the `:` that starts a property's setter or getter block, or undefined when it has none. */
function propertyColon(tokens: readonly Token[]): number | undefined {
  return topLevelIndex(tokens, (token, index) => {
    if (token.kind !== 'punct' || token.text !== ':' || tokens[index + 1]?.text === '=') return false
    const next = tokens[skipSpaces(tokens, index + 1)]
    return next === undefined || next.kind === 'comment' || next.kind === 'newline' || (next.kind === 'word' && (next.text === 'set' || next.text === 'get'))
  })
}

/** The index of the `=` of a declaration's value at the top level, or undefined when it has none. */
function valueSign(tokens: readonly Token[]): number | undefined {
  return topLevelIndex(tokens, (token, index) => token.kind === 'punct' && token.text === '=' && tokens[index + 1]?.text !== '=')
}

/** A `var` or `const` declaration as a list shows it, and its value's tokens when it has one. */
function property(tokens: readonly Token[]): { readonly text: string; readonly value?: readonly Token[]; readonly elided: boolean } {
  const colon = propertyColon(tokens)
  const declaration = colon === undefined ? tokens : tokens.slice(0, colon)
  const sign = valueSign(declaration)
  const whole = textOf(declaration)
  if (sign === undefined) return { text: whole, elided: false }
  const value = trimTokens(declaration.slice(sign + 1))
  if (!spansLines(declaration) && codePoints(whole) <= VALUE_CHARS) return { text: whole, value, elided: false }
  return { text: `${textOf(declaration.slice(0, sign + 1))} …`, value, elided: true }
}

/** An annotation at the start of a declaration's tokens: its name, its text, and the index after it. */
function annotation(
  tokens: readonly Token[], index: number,
): { readonly name: string; readonly text: string; readonly end: number } | undefined {
  if (tokens[index]?.text !== '@' || tokens[index + 1]?.kind !== 'word') return undefined
  const name = (tokens[index + 1] as Token).text
  let end = index + 2
  if (tokens[end]?.text === '(') end = closing(tokens, end)
  return { name, text: textOf(tokens.slice(index, end)), end }
}

/** The script's path that a `preload` of a constant names, relative to the add-on folder, or undefined. */
function preloadTarget(value: readonly Token[] | undefined, from: string, resFolder: string): string | undefined {
  if (value === undefined) return undefined
  const call = value.filter(token => token.kind !== 'space')
  if (call.length !== 4 || call[0]?.text !== 'preload' || call[1]?.text !== '(' || call[3]?.text !== ')') return undefined
  const path = stringValue(call[2])
  if (path === undefined || !path.endsWith('.gd')) return undefined
  if (path.startsWith('res://')) return path.startsWith(resFolder) ? path.slice(resFolder.length) : undefined
  const joined = posix.normalize(posix.join(posix.dirname(from), path))
  return joined.startsWith('../') ? undefined : joined
}

/**
 * Read what a script declares at its top level. Lines it cannot read are left out.
 * @param source - the script.
 * @param resFolder - the add-on's `res://` folder, with a final `/`.
 * @returns its class, what it extends, its preloads of other scripts, and its public members.
 */
function readScript(source: ScriptSource, resFolder: string): ScriptInfo {
  let className: string | undefined
  let extendsName: string | undefined
  const preloads: { name: string; file: string }[] = []
  const members: Member[] = []
  let doc: string[] = []
  let annotations: { name: string; text: string }[] = []
  for (const line of logicalLines(tokenize(source.text))) {
    const tokens = line.tokens
    const first = tokens[0]
    if (first?.kind === 'comment') {
      if (first.text.startsWith('##')) doc.push(first.text)
      continue
    }
    if (first === undefined || first.kind === 'space' || line.broken || tokens.some(token => token.kind === 'unclosed')) {
      // A blank line ends a comment, an indented line belongs to a function or block above it, and a line with an
      // unclosed bracket or string is left out.
      doc = []
      annotations = []
      continue
    }
    let index = 0
    for (let found = annotation(tokens, index); found !== undefined; found = annotation(tokens, index)) {
      annotations.push({ name: found.name, text: found.text })
      index = skipSpaces(tokens, found.end)
    }
    const rest = trimTokens(tokens.slice(index))
    if (rest.length === 0) continue
    const member = readDeclaration(rest, annotations, doc, source.file, resFolder)
    doc = []
    annotations = []
    if (member === undefined) continue
    if (member.kind === 'class_name') {
      className = member.name
      if (member.extends !== undefined) extendsName = member.extends
    } else if (member.kind === 'extends') {
      extendsName = member.name
    } else if (member.kind === 'preload') {
      preloads.push({ name: member.name, file: member.file })
    } else {
      members.push(member.member)
    }
  }
  return {
    file: source.file, ...className === undefined ? {} : { className }, ...extendsName === undefined ? {} : { extends: extendsName },
    preloads, members,
  }
}

/** What one declaration line is. */
type Declaration =
  | { readonly kind: 'class_name'; readonly name: string; readonly extends?: string }
  | { readonly kind: 'extends'; readonly name: string }
  | { readonly kind: 'preload'; readonly name: string; readonly file: string }
  | { readonly kind: 'member'; readonly member: Member }

/**
 * Read one declaration at the top of a script.
 * @param tokens - its tokens after its annotations.
 * @param annotations - the annotations before it, on its line or on lines of their own.
 * @param doc - the `##` comment lines above it.
 * @param file - the script's path in the add-on.
 * @param resFolder - the add-on's `res://` folder.
 * @returns what it declares, or undefined for a private name or a line that is no declaration this list shows.
 */
function readDeclaration(
  tokens: readonly Token[], annotations: readonly { name: string; text: string }[], doc: readonly string[], file: string, resFolder: string,
): Declaration | undefined {
  const words = tokens.filter(token => token.kind !== 'space')
  const keyword = words[0]?.text
  const isStatic = keyword === 'static'
  const kind = isStatic ? words[1]?.text : keyword
  const nameToken = isStatic ? words[2] : words[1]
  const name = nameToken?.kind === 'word' ? nameToken.text : undefined
  const sentence = firstSentence(doc, true)
  const withDoc = sentence === undefined ? {} : { doc: sentence }
  switch (kind) {
    case 'class_name': {
      if (name === undefined) return undefined
      const extendsAt = words.findIndex(token => token.text === 'extends')
      const base = extendsAt < 0 ? undefined : textOf(tokens.slice(tokens.indexOf(words[extendsAt] as Token) + 1))
      return { kind: 'class_name', name, ...base === undefined || base === '' ? {} : { extends: base } }
    }
    case 'extends': {
      const base = textOf(tokens.slice(1))
      return base === '' ? undefined : { kind: 'extends', name: base }
    }
    case 'signal':
    case 'func': {
      if (name === undefined || name.startsWith('_')) return undefined
      let end = tokens.length
      if (kind === 'func') {
        const open = tokens.findIndex(token => token.text === '(')
        if (open < 0) return undefined
        const after = closing(tokens, open)
        const colon = tokens.findIndex((token, at) => at >= after && token.kind === 'punct' && token.text === ':')
        end = colon < 0 ? tokens.length : colon
      }
      return { kind: 'member', member: { text: textOf(tokens.slice(0, end)), ...withDoc, exported: false } }
    }
    case 'enum': {
      const open = tokens.findIndex(token => token.text === '{')
      if (open < 0) return undefined
      const enumName = name !== undefined && !isStatic ? name : undefined
      if (enumName?.startsWith('_') === true) return undefined
      const names = splitCommas(tokens.slice(open + 1, closing(tokens, open) - 1))
        .map(part => part.find(token => token.kind === 'word')?.text)
        .filter((item): item is string => item !== undefined && !item.startsWith('_'))
      return { kind: 'member', member: { text: `enum ${enumName === undefined ? '' : `${enumName} `}{ ${names.join(', ')} }`, ...withDoc, exported: false } }
    }
    case 'const':
    case 'var': {
      if (name === undefined || name.startsWith('_')) return undefined
      const shown = property(tokens)
      if (kind === 'const') {
        const target = preloadTarget(shown.value, file, resFolder)
        if (target !== undefined) return { kind: 'preload', name, file: target }
      }
      const exported = annotations.some(item => item.name.startsWith('export') && !GROUP_ANNOTATIONS.has(item.name))
      const choices = annotations.find(item => item.name === 'export_enum')
      const mark = choices !== undefined ? `${choices.text} ` : exported ? '@export ' : ''
      const named = kind === 'const' && shown.elided && shown.value !== undefined ? namedValues(shown.value) : undefined
      return { kind: 'member', member: { text: `${mark}${shown.text}`, ...withDoc, exported, ...named === undefined ? {} : { named } } }
    }
    case 'class': {
      if (name === undefined || name.startsWith('_') || isStatic) return undefined
      const colon = tokens.findIndex(token => token.kind === 'punct' && token.text === ':')
      return { kind: 'member', member: { text: textOf(tokens.slice(0, colon < 0 ? tokens.length : colon)), ...withDoc, exported: false } }
    }
    default:
      return undefined
  }
}

/**
 * Read every script of an add-on. The reader does not throw: what it cannot read of a script is left out.
 * @param source - the add-on's scripts.
 * @returns what each declares, by path.
 */
function readScripts(source: AddonSource): Map<string, ScriptInfo> {
  return new Map(source.scripts.map(script => [script.file, readScript(script, source.resFolder)]))
}

/**
 * The scripts that a list shows, in its order: the autoloads, then the scripts with a `class_name`, each group by path,
 * then the scripts that a listed one preloads under a public constant, in the order they are found.
 * @param infos - what each script declares, by path.
 * @param autoloads - autoload names by script path.
 * @returns the listed scripts with the names that reach them.
 */
function listedScripts(infos: ReadonlyMap<string, ScriptInfo>, autoloads: ReadonlyMap<string, string>): ListedScript[] {
  const files = [...infos.keys()].sort()
  const listed: ListedScript[] = []
  const seen = new Set<string>()
  const add = (script: ListedScript): void => {
    seen.add(script.info.file)
    listed.push(script)
  }
  for (const file of files) {
    const autoload = autoloads.get(file)
    if (autoload !== undefined) add({ info: infos.get(file) as ScriptInfo, autoload })
  }
  for (const file of files) {
    const info = infos.get(file) as ScriptInfo
    if (!seen.has(file) && info.className !== undefined) add({ info })
  }
  for (let index = 0; index < listed.length; index += 1) {
    const by = listed[index] as ListedScript
    for (const preload of by.info.preloads) {
      const info = infos.get(preload.file)
      if (info !== undefined && !seen.has(preload.file)) add({ info, preloadedBy: { file: by.info.file, name: preload.name } })
    }
  }
  return listed
}

/** How much of a script's list a level keeps: 3 all, 2 without comments, 1 also without keys, 0 also without exports. */
type Level = 0 | 1 | 2 | 3

/** Lines of comma-separated items, each line within {@link WRAP_CHARS} after its indent. */
function wrapped(items: readonly string[], indent: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const item of items) {
    const next = line === '' ? item : `${line}, ${item}`
    if (line !== '' && codePoints(next) > WRAP_CHARS) {
      lines.push(`${indent}${line},`)
      line = item
    } else {
      line = next
    }
  }
  if (line !== '') lines.push(`${indent}${line}`)
  return lines
}

/** A key or value of a `key: value` pair, quoted only when it holds what would make the pairs ambiguous. */
function pairPart(text: string): string {
  return /^[\p{L}\p{N}_.+\- ]+$/u.test(text) && text.trim() === text ? text : JSON.stringify(text)
}

/** The lines of a constant dictionary's keys at a level of detail. */
function namedLines(named: NamedValues, docs: boolean): string[] {
  if (named.kind === 'pairs') return wrapped(named.pairs.map(([key, value]) => `${pairPart(key)}: ${pairPart(value)}`), '    ')
  const lines: string[] = []
  let run: string[] = []
  const flush = (): void => {
    lines.push(...wrapped(run, '    '))
    run = []
  }
  for (const key of named.keys) {
    const quoted = JSON.stringify(key.name)
    if ((docs && key.doc !== undefined) || key.entries.length > 0) {
      flush()
      lines.push(`    ${quoted}${docs && key.doc !== undefined ? `  # ${key.doc}` : ''}`)
      lines.push(...key.entries.map(entry => `      ${entry}`))
    } else {
      run.push(quoted)
    }
  }
  flush()
  return lines
}

/** The header of a script's list: its file and the names that reach it. */
function scriptHeader(script: ListedScript): string {
  const roles = [
    ...script.autoload === undefined ? [] : [`autoload ${script.autoload}`],
    ...script.info.className === undefined ? [] : [`class_name ${script.info.className}`],
    ...script.info.extends === undefined ? [] : [`extends ${script.info.extends}`],
    ...script.preloadedBy === undefined ? [] : [`preloaded as ${script.preloadedBy.name} by ${script.preloadedBy.file}`],
  ]
  return roles.length === 0 ? script.info.file : `${script.info.file}: ${roles.join(', ')}`
}

/** One script's list at a level of detail. */
function scriptBlock(script: ListedScript, level: Level, members = script.info.members): string {
  const lines = [scriptHeader(script)]
  for (const member of members) {
    if (member.exported && level === 0) continue
    lines.push(`  ${member.text}${level === 3 && member.doc !== undefined ? `  # ${member.doc}` : ''}`)
    if (member.named !== undefined && level >= 2) lines.push(...namedLines(member.named, level === 3))
  }
  return lines.join('\n')
}

/**
 * Names joined with commas while the line that holds them stays within `room`, and `…` for the others.
 * @param names - the names, in order.
 * @param line - the line around the joined names.
 * @param room - most code points of the line.
 * @returns the joined names; `…` alone when not even the first one fits.
 */
function namesWithin(names: readonly string[], line: (joined: string) => string, room: number): string {
  const shown: string[] = []
  for (const [index, name] of names.entries()) {
    // A name before the last needs room for the `…` that may follow it.
    if (codePoints(line([...shown, name, ...index === names.length - 1 ? [] : ['…']].join(', '))) > room) break
    shown.push(name)
  }
  return (shown.length === names.length ? shown : [...shown, '…']).join(', ')
}

/** The line that ends a list without some of its scripts: how many, which ones while they fit, and how to read one. */
function leftOutLine(id: string, left: readonly ListedScript[], room: number): string {
  const count = `… and ${left.length} more script${left.length === 1 ? '' : 's'}`
  const tail = `: game_addons action api, id ${id}, reference <script file>`
  const names = namesWithin(left.map(script => script.info.file), joined => `${count} (${joined})${tail}`, room)
  return names === '…' ? `${count}${tail}` : `${count} (${names})${tail}`
}

/** What a shortened list left out of the scripts it names. */
const SHORTENED = 'Shortened to fit by leaving out comments, dictionary keys, or exported properties'

/**
 * The line that ends a list that shows scripts shortened: which ones while their names fit, else that some are, or
 * that every one is when the list shows more than one and all of them shortened, and how to read one whole.
 */
function shortenedLine(id: string, files: readonly string[], every: boolean, room: number): string {
  const line = (joined: string): string => `${SHORTENED}: ${joined}; one script's whole list: game_addons action api, id ${id}, reference <script file>`
  if (every) return line('every script above')
  const names = namesWithin(files, line, room)
  return line(names === '…' ? 'some scripts above' : names)
}

/** What closes a list after its scripts: its closing lines, each built within the code points it is given. */
interface ListEnds {
  /** The line that names the scripts the list leaves out, and how to read one. */
  readonly leftOut: (left: readonly ListedScript[], room: number) => string
  /**
   * The line on the scripts the list shows without some of their comments, keys, or exported properties: their paths,
   * and whether they are every script it shows.
   */
  readonly shortened: (files: readonly string[], every: boolean, room: number) => string
  /** The `res://` path of a script, where a list that cannot show all its declarations sends the reader. */
  readonly path: (file: string) => string
}

/**
 * Fit scripts' lists under a heading within a limit. The comment sentences go first, then the keys of constant
 * dictionaries, then exported properties, each time from the longest script's list on, until the whole fits, and a
 * line names the scripts shown without some of theirs; when even the declarations alone do not fit, the list keeps the
 * first scripts that fit and ends with the line that names the others; when not even the first script's declarations
 * fit, it shows those that do, how many it left out and where they are, and the line that names the other scripts.
 * @param heading - the line above the lists.
 * @param scripts - the scripts, in the list's order.
 * @param limit - most code points of the result.
 * @param ends - the lines that close the list.
 * @returns the text.
 */
function fitLists(heading: string, scripts: readonly ListedScript[], limit: number, ends: ListEnds): string {
  if (scripts.length === 0) return headOf(heading, limit)
  const blocks = scripts.map(script => ([0, 1, 2, 3] as const).map(level => scriptBlock(script, level)))
  const sizes = blocks.map(levels => levels.map(codePoints))
  const room = Math.floor(limit / 4)
  /** The closing lines: the scripts left out, then those shown with less than their whole list. */
  const closing = (levels: readonly Level[], close: string): string[] => {
    const shortened = levels.flatMap((level, index) => {
      const own = blocks[index] as string[]
      return own[level] === own[3] ? [] : [(scripts[index] as ListedScript).info.file]
    })
    const every = shortened.length > 1 && shortened.length === levels.length
    return [...close === '' ? [] : [close], ...shortened.length === 0 ? [] : [ends.shortened(shortened, every, room)]]
  }
  // Each block and each closing line follow a line end.
  const size = (levels: readonly Level[], close: string): number =>
    codePoints(heading) + levels.reduce<number>((sum, level, index) => sum + 1 + ((sizes[index] as number[])[level] as number), 0)
    + closing(levels, close).reduce((sum, line) => sum + 1 + codePoints(line), 0)
  for (let kept = scripts.length; kept >= 1; kept -= 1) {
    const close = kept === scripts.length ? '' : ends.leftOut(scripts.slice(kept), room)
    const levels: Level[] = scripts.slice(0, kept).map(() => 0)
    if (size(levels, close) > limit) continue
    levels.fill(3)
    for (const level of [3, 2, 1] as const) {
      while (size(levels, close) > limit) {
        let longest = -1
        levels.forEach((current, index) => {
          const own = (sizes[index] as number[])[level] as number
          if (current === level && (longest < 0 || own > ((sizes[longest] as number[])[level] as number))) longest = index
        })
        if (longest < 0) break
        levels[longest] = (level - 1) as Level
      }
    }
    return [heading, ...levels.map((level, index) => (blocks[index] as string[])[level] as string), ...closing(levels, close)].join('\n')
  }
  // Not even the first script's declarations fit: as many of them as fit, the count of the rest, and the other scripts.
  const [first, ...others] = scripts as [ListedScript, ...ListedScript[]]
  const close = others.length === 0 ? [] : [ends.leftOut(others, room)]
  const members = first.info.members.filter(member => !member.exported)
  for (let shown = members.length - 1; shown >= 0; shown -= 1) {
    const more = first.info.members.length - shown
    const rest = `… and ${more} more declaration${more === 1 ? '' : 's'} of ${first.info.file}: read ${more === 1 ? 'it' : 'them'} in ${ends.path(first.info.file)}`
    const text = [heading, scriptBlock(first, 0, members.slice(0, shown)), rest, ...close].join('\n')
    if (codePoints(text) <= limit) return text
  }
  return headOf(heading, limit)
}

/** Whether a guide's words hold a name of a listed script: its autoload name, its `class_name`, or the constant that preloads it. */
function namedIn(words: ReadonlySet<string>, script: ListedScript): boolean {
  return [script.autoload, script.info.className, script.preloadedBy?.name].some(name => name !== undefined && words.has(name))
}

/**
 * The list of what an add-on's scripts declare, as action api shows it: the scripts that the add-on's guide names come
 * first, so that a list too long for its limit leaves out the scripts that the guide never uses, such as the data
 * classes of many effects behind the nodes that a game adds.
 * @param id - the add-on's catalog id.
 * @param source - its scripts.
 * @param limit - most code points of the list, the host's `resultChars`.
 * @param guide - the text of the add-on's guide; without it, the scripts keep their order.
 * @returns the list under its heading, within the limit; a list without scripts says that no script is reached by name.
 */
export function declarationList(id: string, source: AddonSource, limit: number, guide = ''): string {
  const heading = `What ${id} declares (names that start with _ are left out):`
  const listed = listedScripts(readScripts(source), source.autoloads)
  const words = new Set(guide.match(/[\p{L}\p{N}_]+/gu))
  const named = listed.filter(script => namedIn(words, script))
  const scripts = [...named, ...listed.filter(script => !named.includes(script))]
  if (scripts.length === 0) {
    return headOf(`${heading}\nNo script of ${id} has a class_name, an autoload, or a preload under a constant of one that has; its guide says how to use it.`, limit)
  }
  return fitLists(heading, scripts, limit, {
    leftOut: (left, room) => leftOutLine(id, left, room),
    shortened: (files, every, room) => shortenedLine(id, files, every, room),
    path: file => `${source.resFolder}${file}`,
  })
}

/** A line that gives a script its `class_name`, after any annotations on that line. */
const CLASS_NAME_LINE = /^(?:@\w+(?:\([^)\n]*\))?[ \t]+)*class_name[ \t]/mu

/**
 * Whether an add-on's list names a script: one has a `class_name` or is an autoload. The check reads no declaration, so
 * it costs little beside a guide.
 * @param source - the add-on's scripts.
 * @returns whether {@link declarationList} lists one script or more.
 */
export function declaresNames(source: AddonSource): boolean {
  return source.scripts.some(script => source.autoloads.has(script.file) || CLASS_NAME_LINE.test(script.text))
}

/**
 * The paths of an add-on's scripts, relative to its folder.
 * @param source - its scripts.
 * @returns the paths, in code unit order.
 */
export function scriptFiles(source: AddonSource): string[] {
  return source.scripts.map(script => script.file)
}

/**
 * The script of an add-on that a reference names: by its path in the add-on folder, or by its `res://` path.
 * @param source - the add-on's scripts.
 * @param reference - the path the call gave.
 * @returns the script, or undefined when the add-on has no such script.
 */
export function referencedScript(source: AddonSource, reference: string): ScriptSource | undefined {
  const trimmed = reference.trim()
  const relativePath = trimmed.startsWith(source.resFolder) ? trimmed.slice(source.resFolder.length) : trimmed.replace(/^\.\//u, '')
  return source.scripts.find(script => script.file === relativePath)
}

/**
 * What one script of an add-on declares, as action api shows it for a reference: every public declaration, each with
 * its comment, within the limit as a whole list is; a list shortened to fit says where the rest is.
 * @param id - the add-on's catalog id.
 * @param source - its scripts.
 * @param script - the script, from {@link referencedScript}; one that no name reaches is listed too.
 * @param limit - most code points of the list.
 * @returns the script's list under its heading, within the limit.
 */
export function scriptDeclarationList(id: string, source: AddonSource, script: ScriptSource, limit: number): string {
  const heading = `What ${script.file} of ${id} declares (names that start with _ are left out):`
  const listed = listedScripts(readScripts(source), source.autoloads).find(item => item.info.file === script.file)
    ?? { info: readScript(script, source.resFolder) }
  const path = (file: string): string => `${source.resFolder}${file}`
  return fitLists(heading, [listed], limit, {
    leftOut: () => '',
    shortened: () => `${SHORTENED}; read them in ${path(script.file)}`,
    path,
  })
}

/** The `.gd` files of a folder outside the skipped folders, relative to it with `/`, in code unit order. */
async function folderScripts(folder: string): Promise<ScriptSource[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.gd'))
    .map(entry => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .filter(file => !file.split('/').slice(0, -1).some(part => SKIPPED_FOLDERS.has(part)))
    .sort()
  const scripts: ScriptSource[] = []
  for (const file of files) {
    try {
      // A byte order mark, which Godot accepts at a script's start, would hide the first line's comment or class_name.
      scripts.push({ file, text: (await readFile(join(folder, ...file.split('/')), 'utf8')).replace(/^\uFEFF/u, '') })
    } catch (error) {
      // A script that cannot be read, such as one without permission, lists nothing; the others still list.
      void error
    }
  }
  return scripts
}

/** The autoloads that a project's `project.godot` registers for scripts in an add-on folder, by path in that folder. */
async function projectAutoloads(projectDir: string, resFolder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const text = await readProjectText(projectDir, 'project.godot')
  if (text === undefined) return found
  const file = new ProjectFile(text)
  for (const key of file.keys()) {
    if (key.section !== 'autoload') continue
    const path = file.autoload(key.key)
    if (path?.startsWith(resFolder) === true && !found.has(path.slice(resFolder.length))) found.set(path.slice(resFolder.length), key.key)
  }
  return found
}

/**
 * Read a Godot add-on's scripts: from the project's copy when the project has the add-on's folder, else from the
 * catalog's own copy when the catalog ships the whole add-on (an entry without an archive), else none. Autoload names
 * come from the catalog entry and, for a project's copy, from the project's `project.godot`.
 * @param addon - the catalog entry of a Godot add-on.
 * @param catalogDir - absolute catalog folder.
 * @param projectDir - absolute project folder, or undefined.
 * @returns the scripts, or undefined when neither copy is there.
 * @throws {GameAddonPathError} when a folder on the way to the project's copy leads outside the project.
 */
export async function readAddonSource(
  addon: GameAddon, catalogDir: string, projectDir: string | undefined,
): Promise<AddonSource | undefined> {
  const godot = addon.godot
  if (godot === undefined) return undefined
  const resFolder = `res://addons/${godot.addonDir}/`
  const autoloads = new Map<string, string>()
  for (const autoload of godot.autoloads ?? []) {
    if (autoload.path.startsWith(resFolder)) autoloads.set(autoload.path.slice(resFolder.length), autoload.name)
  }
  if (projectDir !== undefined) {
    const location = await projectEntry(projectDir, `addons/${godot.addonDir}`)
    if (location !== undefined && (await lstat(location)).isDirectory()) {
      for (const [file, name] of await projectAutoloads(projectDir, resFolder)) if (!autoloads.has(file)) autoloads.set(file, name)
      return { from: 'project', resFolder, scripts: await folderScripts(location), autoloads }
    }
  }
  if (addon.archive !== undefined || godot.overlay === undefined) return undefined
  const scripts = new Map<string, ScriptSource>()
  for (const overlay of godot.overlay) {
    for (const script of await folderScripts(join(catalogDir, ...overlay.split('/')))) if (!scripts.has(script.file)) scripts.set(script.file, script)
  }
  return { from: 'catalog', resFolder, scripts: [...scripts.values()].sort((left, right) => left.file < right.file ? -1 : left.file > right.file ? 1 : 0), autoloads }
}
