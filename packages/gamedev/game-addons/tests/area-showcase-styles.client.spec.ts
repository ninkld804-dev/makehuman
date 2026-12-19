/**
 * The Your games slides' stylesheet as the client build minifies it: with hover, the prompts take the place of the part's
 * name, pitch, and add-ons at once while the pointer is anywhere on the slide.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { expect, it } from 'vitest'

const file = fileURLToPath(new URL('../src/client/AreaShowcase.module.css', import.meta.url))

/** A style rule as minification writes it, with the prelude of the at-rule block that holds it, if any. */
interface StyleRule {
  readonly block: string | undefined
  readonly selectors: string
  readonly declarations: ReadonlyMap<string, string>
}

/**
 * The stylesheet's style rules, minified with the client build's options.
 * @returns the rules, in order.
 */
function styleRules(): StyleRule[] {
  const css = transform({ filename: file, code: readFileSync(file), minify: true, cssModules: { pattern: '[local]' } }).code.toString()
  const rules: StyleRule[] = []
  const blocks: string[] = []
  for (const [, selectors, body = '', opening] of css.matchAll(/([^{}]+)\{([^{}]*)\}|([^{}]+)\{|\}/g)) {
    if (selectors !== undefined) {
      rules.push({
        block: blocks.at(-1),
        selectors,
        declarations: new Map(body.split(';').filter(Boolean).map((declaration) => {
          const colon = declaration.indexOf(':')
          return [declaration.slice(0, colon), declaration.slice(colon + 1)] as const
        })),
      })
    } else if (opening !== undefined) {
      blocks.push(opening)
    } else {
      blocks.pop()
    }
  }
  return rules
}

it('shows the prompts while the pointer is anywhere on the slide, unless a key moved the focus into the rest', () => {
  const shown = styleRules().filter(rule => rule.declarations.get('--area-prompts') === '1')
  expect(shown.map(rule => [rule.block, rule.selectors])).toEqual([
    ['@media (hover:hover)', '.slideBody:hover>.below:not(:has(.about :focus-visible)),.below:has(.prompts :focus-visible)'],
  ])
})

it('switches between the prompts and the rest without a transition', () => {
  const fading = styleRules().filter(rule => /\.(?:prompts|about)\b/.test(rule.selectors)
    && Array.from(rule.declarations.keys()).some(property => property.startsWith('transition')))
  expect(fading).toEqual([])
})
