import { describe, expect, it } from 'vitest'
import { failureLines, parseErrors } from '../src/log.ts'

const PREFIX = '[2026.12.16-19.30.00:123][  7]'

describe('parseErrors', () => {
  it('finds errors, also of several lines and before the first frame, and leaves the rest out', () => {
    const text = [
      'LogInit: Display: Starting',
      'LogPluginManager: Error: Plugin is missing',
      `${PREFIX}LogTemp: Warning: careful`,
      `${PREFIX}LogBlueprint: Error: [Compiler] no such pin  `,
      '  in graph EventGraph',
      '',
      `${PREFIX}LogMyGame: plain line`,
      'continued',
      `${PREFIX}LogLoad: Fatal: cannot load`,
    ].join('\r\n')
    expect(parseErrors(text)).toEqual([
      { level: 'error', message: 'Plugin is missing' },
      { level: 'error', message: '[Compiler] no such pin\n  in graph EventGraph' },
      { level: 'error', message: 'cannot load' },
    ])
  })

  it('reports a crash as one error with the functions that were running', () => {
    const frame = (index: number): string => `0x19${index}f5cd8 libUnrealEditor-Engine.dylib!UWorld::Function${index}(int)  [UnknownFile])`
    const text = [
      'lines before any message',
      `${PREFIX}LogOutputDevice: Error: appError called: Assertion failed: World`,
      `${PREFIX}LogMac: Error: === Critical error: ===`,
      'Assertion failed: World',
      '[File:World.cpp] [Line: 12]',
      `${PREFIX}LogMac: Error:`,
      ...Array.from({ length: 14 }, (_, index) => frame(index)),
      `${PREFIX}LogMac: Error: ${frame(99)}`,
    ].join('\n')
    expect(parseErrors(text)).toEqual([
      { level: 'error', message: 'Assertion failed: World' },
      {
        level: 'error',
        message: [
          'The process crashed: Assertion failed: World [File:World.cpp] [Line: 12]',
          ...Array.from({ length: 12 }, (_, index) => `  in UWorld::Function${index}(int)`),
          '  in UWorld::Function99(int)',
        ].join('\n'),
      },
    ])
  })
})

describe('failureLines', () => {
  it('quotes the last errors, or the last lines of a log without errors', () => {
    const errors = ['one', 'two\nmore', 'three'].map(message => `${PREFIX}LogX: Error: ${message}`).join('\n')
    expect(failureLines(errors, 2)).toBe('more\nthree')
    expect(failureLines('first\n\nsecond  \nthird\n', 2)).toBe('second\nthird')
    expect(failureLines('', 5)).toBe('')
  })
})
