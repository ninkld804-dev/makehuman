/**
 * WASDEngine fork guard for the account copy: the registered dictionaries name WASD Engine
 * in every language, the onboarding introduces game development, the balance and top-up copy
 * speak of the account's AI usage and the plan's upgrade without a monthly refresh, which Free's
 * credits never have, the quota notice offers no way to go on without upgrading, and the upstream
 * dictionaries stay as upstream ships them.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { de, en, es, fr, ja, pt, ru, zh } from '../src/client/locales.ts'
import { WASDENGINE_ACCOUNT_COPY } from '../src/client/locales/wasdengine.ts'
import { WASDENGINE_PRODUCT_NAME, brandAccountDictionaries } from '../src/client/wasdengine-copy.ts'

const dictionaries = { en, zh, ja, es, fr, de, ru, pt }
const branded = brandAccountDictionaries(dictionaries)

describe('WASD Engine account copy', () => {
  it.each(Object.keys(dictionaries))('names WASD Engine instead of DeepSeek Harness or a DeepSeek account in %s', (id) => {
    for (const [key, message] of Object.entries(branded[id as keyof typeof branded])) {
      expect(message, key).not.toMatch(/\bHarness\b/u)
      expect(message, key).not.toMatch(/DeepSeek(?!-V\d)/u)
    }
    expect(branded[id as keyof typeof branded].onboardingBrand).toBe(WASDENGINE_PRODUCT_NAME)
  })

  it.each(Object.keys(dictionaries))('applies the game-development onboarding copy in %s', (id) => {
    const copy = WASDENGINE_ACCOUNT_COPY[id]
    expect(copy, id).toBeDefined()
    for (const [key, message] of Object.entries(copy!)) {
      expect(branded[id as keyof typeof branded][key as keyof typeof en], key).toBe(message)
    }
    expect(copy!.onboardingIntroduction).toContain(WASDENGINE_PRODUCT_NAME)
  })

  it.each(Object.keys(dictionaries))('turns topping up into upgrading the plan in %s', (id) => {
    const upstream = dictionaries[id as keyof typeof dictionaries]
    const messages = branded[id as keyof typeof branded]
    // Settings › Account's balance and Top up, and the notice the gateway's usage limit raises.
    for (const key of ['balance', 'topUp', 'quotaTitle', 'quotaDescription', 'quotaTopUp'] as const) {
      expect(WASDENGINE_ACCOUNT_COPY[id]?.[key], key).toBeDefined()
      expect(messages[key], key).not.toBe(upstream[key])
    }
    expect(messages.quotaDescription).toContain(WASDENGINE_PRODUCT_NAME)
    // The upgrade is the only way on: the notice names no agent the user could connect over MCP instead.
    expect(messages.quotaDescription).not.toContain('MCP')
  })

  /** A month or a refresh, in each language's words. */
  const monthly = {
    en: /month|refresh/iu, zh: /月|刷新/u, ja: /月|リセット/u, es: /\bmes\b|mensual|renuev/iu,
    fr: /mois|mensuel|renouvel/iu, de: /Monat|erneuer/iu, ru: /месяц|месяч|обнов/iu, pt: /mês|mensal|renova/iu,
  } as const

  it.each(Object.keys(dictionaries))('promises no monthly refresh in the balance or the quota notice in %s', (id) => {
    const messages = branded[id as keyof typeof branded]
    // Free's credits never refresh, and the same words serve every plan.
    for (const key of ['balance', 'quotaTitle', 'quotaDescription'] as const) {
      expect(messages[key], key).not.toMatch(monthly[id as keyof typeof monthly])
    }
  })

  it('keeps model names and leaves the upstream dictionaries unchanged', () => {
    // A language without WASD Engine copy gets the name replacement alone.
    expect(brandAccountDictionaries({ 'x-test': { model: 'DeepSeek-V4.1-Flash on your DeepSeek account in DeepSeek Harness' } })['x-test'].model)
      .toBe(`DeepSeek-V4.1-Flash on your ${WASDENGINE_PRODUCT_NAME} account in ${WASDENGINE_PRODUCT_NAME}`)
    expect(en.onboardingBrand).toBe('DeepSeek Harness')
    expect(zh.loginDescription).toContain('DeepSeek')
  })

  it('refuses copy for a message the dictionaries do not have', () => {
    expect(() => brandAccountDictionaries({ en: { onboardingBrand: 'DeepSeek Harness' } }))
      .toThrow('WASD Engine account copy: en has no message loginDescription')
  })

  it('registers the branded dictionaries for the account namespace', () => {
    const plugin = readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8')
    expect(plugin).toContain("ctx.locale.register('settings.account', brandAccountDictionaries({ en, zh, ja, es, fr, de, ru, pt }))")
  })
})
