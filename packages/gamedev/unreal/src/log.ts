/**
 * Reading Unreal's printed log, which holds every message of a run: the errors and crashes in it, and the lines that
 * say why a run ended.
 * @module @deepseek-ai/dsh-unreal/src/log
 */
import type { EngineOutputLine } from '@deepseek-ai/dsh-godot'

/** Most functions of a crash's call stack that a report keeps. */
const STACK_FUNCTIONS = 12

/** The start of a message: the time and frame, which the first messages of a run lack, the category, and the severity. */
const MESSAGE = /^(?:\[[\d.:-]+\]\[\s*\d+\](\w+)|(Log[A-Z]\w*)): (?:(Fatal|Error|Warning|Display|Verbose|VeryVerbose): )?(.*)$/u

/** The function in a line of a crash's call stack: `0x196f5cd8 libUnrealEditor-Engine.dylib!UWorld::InitWorld()   [UnknownFile])`. */
const STACK_LINE = /^0x[0-9a-f]+ [^!]+!(.+?)\s*\[/u

/** One message of the log, of one or more lines. */
interface LogMessage {
  readonly severity: string | undefined
  readonly lines: string[]
}

/** The messages of a log; lines before the first one belong to none. */
function messagesOf(text: string): LogMessage[] {
  const messages: LogMessage[] = []
  for (const line of text.split(/\r?\n/u)) {
    const start = MESSAGE.exec(line)
    if (start === null) messages.at(-1)?.lines.push(line.trimEnd())
    else messages.push({ severity: start[3], lines: [(start[4] as string).trimEnd()] })
  }
  return messages
}

/**
 * The errors in Unreal's printed log, with a crash as one error of its reason and the functions that were running.
 * @param text - the log as the process printed it.
 * @returns the errors, oldest first.
 */
export function parseErrors(text: string): EngineOutputLine[] {
  const errors: string[] = []
  let crash: string[] | undefined
  for (const { severity, lines } of messagesOf(text)) {
    const body = lines.filter(line => line.trim() !== '')
    if (body[0] === '=== Critical error: ===') {
      crash = [`The process crashed: ${body.slice(1).join(' ')}`]
      continue
    }
    const stack = crash === undefined ? [] : body.flatMap(line => STACK_LINE.exec(line)?.[1] ?? [])
    if (crash !== undefined && stack.length > 0) crash.push(...stack.slice(0, STACK_FUNCTIONS).map(name => `  in ${name}`))
    else if (severity === 'Error' || severity === 'Fatal') errors.push(body.join('\n').replace(/^appError called: /u, ''))
  }
  return [...errors, ...crash === undefined ? [] : [crash.join('\n')]].map(message => ({ level: 'error', message }))
}

/**
 * Quote what a run's printed log says about its end: its last errors, or its last lines when it has no error.
 * @param text - the log as the process printed it.
 * @param count - most lines.
 * @returns the lines.
 */
export function failureLines(text: string, count: number): string {
  const errors = parseErrors(text).flatMap(error => error.message.split('\n'))
  const lines = errors.length > 0 ? errors : text.split(/\r?\n/u).map(line => line.trimEnd()).filter(line => line !== '')
  return lines.slice(-count).join('\n')
}
