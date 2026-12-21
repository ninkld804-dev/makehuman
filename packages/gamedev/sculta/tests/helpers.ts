/** Asymmetric matchers typed for the values they stand in for, so a spec assigns them without an `any`. */
import { expect } from 'vitest'

/**
 * Stand for any string that contains a text.
 * @param text - the text.
 * @returns a matcher that `toMatchObject` and `toEqual` accept where a string goes.
 */
export function containing(text: string): string {
  const matcher: unknown = expect.stringContaining(text)
  return matcher as string
}

/**
 * Stand for any number.
 * @returns a matcher that `toMatchObject` and `toEqual` accept where a number goes.
 */
export function anyNumber(): number {
  const matcher: unknown = expect.any(Number)
  return matcher as number
}

/**
 * Stand for an object that has the listed fields.
 * @param fields - the fields.
 * @returns a matcher that `toThrow` accepts as an error.
 */
export function errorWith(fields: { readonly code: string; readonly message?: string }): Error {
  const matcher: unknown = expect.objectContaining(fields)
  return matcher as Error
}
