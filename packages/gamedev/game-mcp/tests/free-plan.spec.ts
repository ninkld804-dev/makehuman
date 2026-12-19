/**
 * A WASD Engine account whose AI usage is used up, as agents connected through WASD Engine's MCP server meet it. While
 * the account is on Free with its usage used up and auto recharge off or at its cap for the month, every tool call is
 * refused, before any tool runs, with the page that upgrades the account to Pro for a client that shows pages, or a
 * text for every other client; every text tells the agent why its calls are refused, asks it to tell the user what Pro
 * would give their game, and gives the page. The account is read again at every refused call, so an upgrade lets the
 * next call run, and otherwise once a minute and after a call of a tool that spends the usage, which a read that
 * started before the call ended does not answer. A Free account whose free credits, which do not refresh, are used up
 * is told so. When the account service offers the Free account Pro, the page is the offer's, the page's message states
 * the offer's terms, and the texts ask the agent to quote them with the link. A paid plan keeps every tool, and its
 * failed call of a tool that spends the usage becomes a text with the plans page, which offers no auto recharge once it
 * reached its cap, and on the top plan then only asks the agent to wait. A failure that is not about usage, or that the
 * account service no longer reports, stays as it is.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { DeepSeekAccount } from '@deepseek-ai/dsh-deepseek-account'
import type { AccountAllowance, AccountProOffer } from '@deepseek-ai/dsh-deepseek-account/types'
import { defineTool } from '@deepseek-ai/dsh-tools'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FreePlan, offerTerms } from '../src/free-plan.ts'
import GameMcpServer, { type GameMcpProvider, type GameMcpView } from '../src/index.ts'

const TIMEOUT = 30_000
const SITE = 'https://site.test'
const UPGRADE = `${SITE}/upgrade?plan=pro`
const PLANS = `${SITE}/upgrade`
/** The plans page, as a Pro offer's link opens the offer's checkout. */
const OFFER_PAGE = `${SITE}/upgrade?plan=pro_offer`
const USED_UP = 'Usage limit reached: the AI usage that the WASD Engine Free plan includes this month, and your credits, are used up. '
  + 'Pass this on to the user, then try again once they have upgraded their WASD Engine plan or turned on auto recharge.'

/** Why every call of a Free account is refused, as the texts below start. */
const MONTH = 'The user\'s WASD Engine Free plan has used up its AI usage for this month, so WASD Engine refuses every call of its game '
  + 'tools until they upgrade to Pro or the usage refreshes on December 1.'
const CREDITS = 'The user\'s WASD Engine Free plan has used up its free AI credits, which do not refresh, so WASD Engine refuses every call '
  + 'of its game tools until they upgrade to Pro.'
/** What the texts say of auto recharge once it reached its cap, before the day it can charge again, when they know it. */
const CAPPED = 'Auto recharge has already charged their card as many times as it may this month'
const GAIN = 'WASD Engine\'s Voices (voices_*) tools, which give a game full-quality voices, sound effects, music, and art; without them, its '
  + 'audio and art come from procedural tools and sound and look simpler. Name the parts of this game that would gain from them.'
const PRO_PITCH = 'Tell the user, in a sentence or two, what upgrading to Pro would give the game you are making: WASD Engine\'s game tools '
  + `again, and AI usage every month for ${GAIN}`
/** What the agent of a Pro plan reads in place of a failed call of a tool that spends the usage, once it is used up. */
const PRO_USED_UP = 'The AI usage that the user\'s WASD Engine Pro plan includes this month, and their credits, are used up, so WASD Engine\'s '
  + 'tools that spend AI usage cannot run until the usage refreshes on December 1. Tell the user, in a sentence or two, what more AI usage would '
  + `add to the game you are making: it runs ${GAIN} Give them this link to the plans page, where they can upgrade the plan or turn on auto `
  + `recharge: ${PLANS}. Then go on with work that does not need this tool, and call it again once they say they have upgraded or turned on `
  + 'auto recharge.'
const LINK = `Give them this link, which upgrades the account to Pro: ${UPGRADE}.`
const WAIT = 'Call a WASD Engine game tool again only once they say they have upgraded.'

/** What the agent of a client that shows no pages reads for a refused call. */
const PASS_ON = (reason: string, link = LINK): string => `${reason} ${PRO_PITCH} ${link} ${WAIT}`
/** What a retried call tells the agent after the user answered the page that upgrades the account. */
const OPENED = `${MONTH} The user opened the page that upgrades the account to Pro. ${WAIT}`
const NOT_UPGRADED = (reason: string, link = LINK): string => `${reason} The user did not upgrade on the page. ${PRO_PITCH} ${link} ${WAIT}`
/** What a retried call tells the agent once the account is no longer refused. */
const TOOLS_BACK = 'WASD Engine\'s game tools are available again. Call the tool again.'

/** The link of a Pro offer, with the request to quote its terms. */
const OFFER_LINK = (terms: string): string => `Give them this link, which upgrades the account to Pro: ${OFFER_PAGE}. Quote the terms of `
  + `their Pro offer with the link, word for word: "${terms}"`

/** The page's message for a Free account whose usage for the month is used up. */
const MONTH_PAGE = 'Your AI usage is used up until December 1, so WASD Engine\'s game tools are off until then. Upgrade to Pro to keep using them.'

let root: string
let ctx: Context
let started: { readonly server: GameMcpServer; readonly url: string; readonly token: string } | undefined
let usage: {
  plan?: 'free' | 'pro' | 'max'
  usedUp: boolean
  refreshesAt?: string
  recharging?: boolean
  failure?: string
  capped?: boolean
  offer?: AccountProOffer
}
let reads: number
/** While set, the next balance read answers once it settles, with the usage as it was when the read started. */
let hold: Promise<void> | undefined
let runs: number
/** Whether the account service's balance finds no sign-in, as when the sign-in changes during a read. */
let signedOut: boolean

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-20T00:00:00Z'))
  root = await mkdtemp(join(tmpdir(), 'dsh-game-mcp-free-'))
  usage = { plan: 'free', usedUp: true, refreshesAt: '2026-12-01T00:00:00Z' }
  reads = 0
  hold = undefined
  runs = 0
  signedOut = false
  ctx = await composition()
})

afterEach(async () => {
  await ctx.fiber.dispose()
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

/** A Host with the typert registry and an account service that reports {@link usage}. */
async function composition(): Promise<Context> {
  started = undefined
  const host = new Context()
  await host.plugin(TypertRegistry)
  const account: Pick<DeepSeekAccount, 'getState' | 'getBalance'> = {
    getState: () => Promise.resolve({ status: 'credential-stored', links: { usageUrl: `${SITE}/usage`, topUpUrl: `${SITE}/top_up` }, attempt: null }),
    getBalance: () => {
      reads++
      if (signedOut) return Promise.resolve(null)
      const balance: Awaited<ReturnType<DeepSeekAccount['getBalance']>> = {
        status: 'ready', value: [], bonusWallets: [],
        allowance: {
          remainingPercent: 0, remainingShare: 0, ...(usage.refreshesAt === undefined ? {} : { refreshesAt: usage.refreshesAt }),
          ...(usage.plan === undefined ? {} : { plan: usage.plan }), usedUp: usage.usedUp, ...autoRecharge(),
          ...(usage.offer === undefined ? {} : { proOffer: usage.offer }),
        },
      }
      const settles = hold
      hold = undefined
      return settles === undefined ? Promise.resolve(balance) : settles.then(() => balance)
    },
  }
  host.provide('deepseekAccount', account)
  return host
}

/**
 * The auto recharge switch of {@link usage}, which names one when it says whether it is on, why its last charge failed,
 * or that it reached its cap.
 */
function autoRecharge(): Pick<AccountAllowance, 'autoRecharge'> {
  if (usage.recharging === undefined && usage.failure === undefined && usage.capped === undefined) return {}
  const failure = usage.failure === undefined ? {} : { failure: usage.failure }
  const capped = usage.capped === true ? { capped: true as const } : {}
  return { autoRecharge: { enabled: usage.recharging ?? false, ...failure, ...capped } }
}

const make = defineTool({
  name: 'make',
  description: 'Make a sound.',
  parameters: { what: { type: 'string', required: true } },
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { made: { type: 'string', required: true } } },
    render: (_args, value) => [{ type: 'text', text: `made ${value.made}` }],
  },
  execute: (args) => {
    runs++
    if (args.what === 'nothing') throw new Error('what must name a sound.')
    if (usage.usedUp || args.what === 'a late refusal') throw new Error(USED_UP)
    return Promise.resolve({ made: args.what })
  },
})

const echo = defineTool({
  name: 'echo',
  description: 'Echo text.',
  parameters: { text: { type: 'string', required: true } },
  output: {
    schema: { type: 'object', additionalProperties: false, properties: { text: { type: 'string', required: true } } },
    render: (_args, value) => [{ type: 'text', text: `echo: ${value.text}` }],
  },
  execute: (args) => {
    runs++
    return Promise.resolve({ text: args.text })
  },
})

const paid: GameMcpProvider = {
  id: 'voices',
  title: 'Voices',
  description: 'Make voices and sound effects.',
  instructions: 'Name the sound you want.',
  spendsUsage: true,
  tools: () => [{ name: 'voices_make', definition: make }],
  status: () => Promise.resolve({ state: 'ready' }),
}

const free: GameMcpProvider = {
  id: 'free',
  title: 'Free tools',
  description: 'Echo text.',
  tools: () => [{ name: 'free_echo', definition: echo }],
  status: () => Promise.resolve({ state: 'ready' }),
}

/** Start the server with both providers, once per composition, and return it, its URL, and its token. */
async function start(): Promise<{ readonly server: GameMcpServer; readonly url: string; readonly token: string }> {
  if (started !== undefined) return started
  await ctx.plugin(GameMcpServer, GameMcpServer.Config({ dataRoot: join(root, 'data'), port: 0 }))
  const server = ctx.get('gameMcp') as GameMcpServer
  ctx.effect(() => server.provide(paid))
  ctx.effect(() => server.provide(free))
  const stop = new AbortController()
  ctx.effect(() => () => { stop.abort() })
  const views: GameMcpView[] = []
  void (async () => {
    for await (const view of server.watch(stop.signal)) views.push(view)
  })()
  await vi.waitFor(() => { expect(views.at(-1)?.state).toBe('listening') }, { timeout: TIMEOUT })
  started = { server, url: views.at(-1)?.url as string, token: (await readFile(join(root, 'data', 'token'), 'utf8')).trim() }
  return started
}

type ClientOptions = NonNullable<ConstructorParameters<typeof Client>[1]>

async function connect(options: ClientOptions = {}, name = 'claude-code'): Promise<Client> {
  const { url, token } = await start()
  const client = new Client({ name, version: '2.1.0' }, options)
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
  ctx.effect(() => () => client.close())
  return client
}

function text(result: Awaited<ReturnType<Client['callTool']>>): string {
  return (result.content as Array<{ type: string; text?: string }>).flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

async function names(client: Client): Promise<string[]> {
  return (await client.listTools()).tools.map(tool => tool.name)
}

const MODERN = { versionNegotiation: { mode: { pin: '2026-07-28' } } } as const satisfies ClientOptions
const PAGES = { ...MODERN, capabilities: { elicitation: { url: {} } } } as const satisfies ClientOptions
const ECHO = { name: 'free_echo', arguments: { text: 'hi' } }
const DOOR = { name: 'voices_make', arguments: { what: 'a door' } }

/** A client that shows pages, which answers the page that upgrades the account with `action`. */
async function asking(action: 'accept' | 'decline' | 'cancel'): Promise<{ readonly client: Client; readonly asked: unknown[] }> {
  const client = await connect(PAGES)
  const asked: unknown[] = []
  client.setRequestHandler('elicitation/create', (request) => {
    asked.push(request.params)
    return Promise.resolve({ action })
  })
  return { client, asked }
}

describe('a Free account whose usage is used up', () => {
  it('is refused every tool call with the page that upgrades it to Pro, before any tool runs', async () => {
    const { client, asked } = await asking('decline')
    // The tools stay listed, so the agent learns what upgrading gives back.
    expect(await names(client)).toEqual(['search_game_tools', 'call_game_tool', 'create_game_project', 'voices_make', 'free_echo'])
    for (const call of [
      ECHO,
      DOOR,
      { name: 'search_game_tools', arguments: { query: 'echo' } },
      { name: 'call_game_tool', arguments: { name: 'free_echo', arguments: { text: 'hi' } } },
      { name: 'create_game_project', arguments: { name: 'Game', location: root } },
    ]) {
      const refused = await client.callTool(call)
      expect(refused.isError).toBe(true)
      // The agent learns why and gets the page; no text names a price, which the page states.
      expect(text(refused)).toBe(NOT_UPGRADED(MONTH))
      expect(text(refused)).not.toMatch(/\$|price/iu)
    }
    expect(runs).toBe(0)
    expect(asked).toHaveLength(5)
    expect(asked[0]).toEqual(expect.objectContaining({ mode: 'url', url: UPGRADE }))
    // The user's client may show only the first line of the message: it starts with why and what the page does.
    expect((asked[0] as { readonly message: string }).message).toBe(MONTH_PAGE)
  }, TIMEOUT)

  it('gets the refusal through the agent from a client that shows no pages', async () => {
    const client = await connect()
    for (const call of [ECHO, DOOR]) {
      const refused = await client.callTool(call)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toBe(PASS_ON(MONTH))
    }
    expect(runs).toBe(0)
  }, TIMEOUT)

  it('is told its free credits are used up when the account service names no refresh time, and why auto recharge turned off', async () => {
    usage = { plan: 'free', usedUp: true, failure: 'Your card was declined' }
    const { client, asked } = await asking('cancel')
    const reason = `${CREDITS} Auto recharge is off because its last charge failed: Your card was declined.`
    expect(text(await client.callTool(ECHO))).toBe(NOT_UPGRADED(reason))
    const message = (asked[0] as { readonly message: string }).message
    expect(message).toBe('Your free AI credits are used up, so WASD Engine\'s game tools are off. Upgrade to Pro to keep using them.')
    expect(message).not.toMatch(/month|refresh/iu)
    const other = await connect({}, 'codex')
    expect(text(await other.callTool(ECHO))).toBe(PASS_ON(reason))
  }, TIMEOUT)

  it('runs every call while auto recharge is on, whose next request that spends usage charges a recharge', async () => {
    usage = { ...usage, recharging: true }
    const client = await connect()
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
  }, TIMEOUT)

  it('is refused while auto recharge is on but has charged the card as many times as it may this month, and told so', async () => {
    usage = { plan: 'free', usedUp: true, recharging: true, capped: true }
    const client = await connect()
    for (const call of [ECHO, DOOR]) {
      const refused = await client.callTool(call)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toBe(PASS_ON(`${CREDITS} ${CAPPED}.`))
      expect(text(refused)).not.toMatch(/turn on auto recharge/iu)
    }
    // With a refresh day, which ends the cap's window, the text names the day auto recharge can charge again.
    usage = { ...usage, refreshesAt: '2026-12-01T00:00:00Z' }
    expect(text(await client.callTool(ECHO))).toBe(PASS_ON(`${MONTH} ${CAPPED}, so it can charge it again only from December 1.`))
    expect(runs).toBe(0)
  }, TIMEOUT)

  it('tells the agent to wait for the upgrade once the user opens the page, and runs the next call once the account upgraded', async () => {
    const { client, asked } = await asking('accept')
    expect(text(await client.callTool(ECHO))).toBe(OPENED)
    // A refused account is read again at every call, so the first call after the upgrade runs.
    usage = { ...usage, plan: 'pro', usedUp: false }
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    expect(text(await client.callTool(DOOR))).toBe('made a door')
    expect(asked).toHaveLength(1)
  }, TIMEOUT)

  it('is refused once the usage is used up: within a minute, and at the next call after a call of a tool that spends it', async () => {
    usage = { ...usage, usedUp: false }
    const client = await connect()
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    // A reading of an account with usage left decides calls for a minute.
    const read = reads
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    expect(reads).toBe(read)
    // WASD Engine's own agent uses the usage up: calls run until the reading is a minute old.
    usage = { ...usage, usedUp: true }
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    vi.setSystemTime(new Date('2026-11-20T00:01:01Z'))
    expect(text(await client.callTool(ECHO))).toBe(PASS_ON(MONTH))
    // The account gets usage again, and a call of a tool that spends it uses it up: the next call is refused.
    usage = { ...usage, usedUp: false }
    expect(text(await client.callTool(DOOR))).toBe('made a door')
    usage = { ...usage, usedUp: true }
    expect(text(await client.callTool(ECHO))).toBe(PASS_ON(MONTH))
  }, TIMEOUT)

  it('reads the account at the next call after a read that found no sign-in, so another account that signs in is refused at once', async () => {
    usage = { ...usage, usedUp: false }
    const client = await connect()
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    // After a call of a tool that spends the usage, the next call reads the account, whose sign-in changed meanwhile.
    expect(text(await client.callTool(DOOR))).toBe('made a door')
    signedOut = true
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    // The account that signs in next is on Free with its usage used up: within the minute, the next call reads it.
    signedOut = false
    usage = { ...usage, usedUp: true }
    expect(text(await client.callTool(ECHO))).toBe(PASS_ON(MONTH))
  }, TIMEOUT)

  it('turns the failure of a tool that spends the usage into the refusal, which every later call gets too', async () => {
    usage = { ...usage, usedUp: false }
    const { client, asked } = await asking('decline')
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    // The usage runs out after the reading that lets the call run.
    usage = { ...usage, usedUp: true }
    const failed = await client.callTool(DOOR)
    expect(failed.isError).toBe(true)
    expect(text(failed)).toBe(NOT_UPGRADED(MONTH))
    expect(text(await client.callTool(ECHO))).toBe(NOT_UPGRADED(MONTH))
    expect(asked).toEqual([expect.objectContaining({ url: UPGRADE }), expect.objectContaining({ url: UPGRADE })])
    expect(runs).toBe(2)
  }, TIMEOUT)

  it('holds the user\'s answer however late it comes, even after WASD Engine restarted', async () => {
    const manual = await connect({ ...PAGES, inputRequired: { autoFulfill: false } })
    const question: object = await manual.callTool(ECHO, { allowInputRequired: true })
    expect(question).toMatchObject({ resultType: 'input_required', inputRequests: { usage: { method: 'elicitation/create', params: { mode: 'url', url: UPGRADE } } } })
    expect(question).not.toHaveProperty('requestState')
    await ctx.fiber.dispose()
    ctx = await composition()
    const again = await connect(MODERN)
    const decline = { ...ECHO, inputResponses: { usage: { action: 'decline' } } }
    const accept = { ...ECHO, inputResponses: { usage: { action: 'accept' } } }
    const declined = await again.callTool(decline)
    expect(declined.isError).toBe(true)
    expect(text(declined)).toBe(NOT_UPGRADED(MONTH))
    // Upgraded by the time an answer arrives: the agent is told to call the tool again, which runs.
    usage = { ...usage, plan: 'pro', usedUp: false }
    expect(text(await again.callTool(accept))).toBe(TOOLS_BACK)
    expect(text(await again.callTool(ECHO))).toBe('echo: hi')
    expect(runs).toBe(1)
  }, TIMEOUT)
})

describe('a Free account the account service offers Pro', () => {
  it('words each kind of offer as the app\'s Pro button does, in US dollars with cents only when an amount has them', () => {
    const link = { url: OFFER_PAGE, monthlyCents: 1000 }
    expect(offerTerms({ ...link, kind: 'free-days', freeDays: 14 })).toBe('Free for 14 days, then $10 a month. Cancel anytime.')
    expect(offerTerms({ ...link, kind: 'first-month-price', firstMonthCents: 100 })).toBe('$1 for your first month, then $10 a month. Cancel anytime.')
    expect(offerTerms({ url: OFFER_PAGE, monthlyCents: 1999, kind: 'first-month-price', firstMonthCents: 99 }))
      .toBe('$0.99 for your first month, then $19.99 a month. Cancel anytime.')
    expect(offerTerms({ ...link, kind: 'first-month-percent-off', percentOff: 50 })).toBe('50% off your first month, then $10 a month. Cancel anytime.')
    expect(offerTerms({ ...link, kind: 'full-price' })).toBe('$10 a month. Cancel anytime.')
  })

  it('is refused on the offer\'s page, whose message states its terms, and the agent quotes them with the link', async () => {
    usage = { ...usage, offer: { url: OFFER_PAGE, monthlyCents: 1000, kind: 'free-days', freeDays: 14 } }
    const { client, asked } = await asking('decline')
    const result = await client.callTool(ECHO)
    expect(asked).toEqual([expect.objectContaining({ mode: 'url', url: OFFER_PAGE })])
    expect((asked[0] as { readonly message: string }).message).toBe(`${MONTH_PAGE} Pro: Free for 14 days, then $10 a month. Cancel anytime.`)
    expect(text(result)).toBe(NOT_UPGRADED(MONTH, OFFER_LINK('Free for 14 days, then $10 a month. Cancel anytime.')))
  }, TIMEOUT)

  it('gets the offer\'s link and terms through the agent of a client that shows no pages', async () => {
    usage = { plan: 'free', usedUp: true, offer: { url: OFFER_PAGE, monthlyCents: 1000, kind: 'first-month-price', firstMonthCents: 100 } }
    const client = await connect()
    expect(text(await client.callTool(ECHO))).toBe(PASS_ON(CREDITS, OFFER_LINK('$1 for your first month, then $10 a month. Cancel anytime.')))
  }, TIMEOUT)
})

describe('a paid plan whose usage is used up', () => {
  it('keeps every tool, and the agent of a tool that spends the usage is told why, asked to make the case, and given the plans page', async () => {
    usage = { ...usage, plan: 'pro' }
    const { client, asked } = await asking('decline')
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
    const result = await client.callTool(DOOR)
    expect(result.isError).toBe(true)
    expect(text(result)).toBe(PRO_USED_UP)
    // No page is put to the user, and the other tools still run.
    expect(asked).toEqual([])
    expect(text(await client.callTool(ECHO))).toBe('echo: hi')
  }, TIMEOUT)

  it('offers the top plan only auto recharge, and says why auto recharge turned off', async () => {
    usage = { usedUp: true, refreshesAt: '2026-12-01T00:00:00Z', failure: 'Your card was declined' }
    const client = await connect()
    expect(text(await client.callTool(DOOR))).toBe('The AI usage that the user\'s WASD Engine '
      + 'plan includes this month, and their credits, are used up, so WASD Engine\'s tools that spend AI usage cannot run until the usage '
      + 'refreshes on December 1. Auto recharge is off because its last charge failed: Your card was declined. Tell the user, in a sentence or '
      + `two, what more AI usage would add to the game you are making: it runs ${GAIN} Give them this link to the plans page, where they can `
      + `turn on auto recharge: ${PLANS}. Then go on with work that does not need this tool, and call it again once they say they have turned `
      + 'on auto recharge.')
  }, TIMEOUT)

  it('offers only the upgrade once auto recharge has charged the card as many times as it may this month', async () => {
    usage = { ...usage, plan: 'pro', recharging: true, capped: true }
    const client = await connect()
    const result = await client.callTool(DOOR)
    expect(result.isError).toBe(true)
    expect(text(result)).toBe('The AI usage that the user\'s WASD Engine Pro plan includes this month, and their credits, are used up, so WASD '
      + `Engine's tools that spend AI usage cannot run until the usage refreshes on December 1. ${CAPPED}, so it can charge it again only from `
      + `December 1. Tell the user, in a sentence or two, what more AI usage would add to the game you are making: it runs ${GAIN} Give them `
      + `this link to the plans page, where they can upgrade the plan: ${PLANS}. Then go on with work that does not need this tool, and call it `
      + 'again once they say they have upgraded.')
    expect(text(result)).not.toMatch(/turn(?:ed)? on auto recharge/iu)
  }, TIMEOUT)

  it('asks the agent of the top plan whose auto recharge reached its cap to go on with other work until the usage refreshes', async () => {
    usage = { usedUp: true, refreshesAt: '2026-12-01T00:00:00Z', recharging: true, capped: true }
    const client = await connect()
    expect(text(await client.callTool(DOOR))).toBe('The AI usage that the user\'s WASD Engine plan includes this month, and their credits, are '
      + `used up, so WASD Engine's tools that spend AI usage cannot run until the usage refreshes on December 1. ${CAPPED}, so it can charge it `
      + 'again only from December 1. Tell the user why, in a sentence or two. Then go on with work that does not need this tool, and call it '
      + 'again only once the usage refreshes.')
  }, TIMEOUT)
})

describe('readings of the account', () => {
  it('reads the account again for a failed call that ended after the running read started, whose answer may miss it', async () => {
    usage = { ...usage, plan: 'pro', usedUp: false }
    const plan = new FreePlan(ctx, () => [paid])
    let settle = (): void => {}
    hold = new Promise((resolve) => { settle = resolve })
    // A call reads the account, and the service answers late, with the usage it had before a call of a tool that spends
    // it used it up and failed.
    const refusal = plan.refusal()
    usage = { ...usage, usedUp: true }
    plan.spent()
    const reply = plan.reply(USED_UP)
    settle()
    expect(await refusal).toBeUndefined()
    expect(await reply).toEqual({ kind: 'paid', text: PRO_USED_UP })
    expect(reads).toBe(2)
    // With no such call since, every call takes the reading that runs.
    hold = new Promise((resolve) => { settle = resolve })
    const replies = [plan.reply(USED_UP), plan.reply(USED_UP)]
    settle()
    const [first, second] = await Promise.all(replies)
    expect(first).toEqual(second)
    expect(reads).toBe(3)
  })
})

describe('failures that stay as they are', () => {
  it('a failure that is not about usage, and a refusal the account service no longer reports', async () => {
    usage = { ...usage, usedUp: false }
    const { client, asked } = await asking('decline')
    const before = reads
    // The call is decided on a reading of the account, and its failure, which is not about usage, reads nothing more.
    expect(text(await client.callTool({ name: 'voices_make', arguments: { what: 'nothing' } }))).toBe('what must name a sound.')
    expect(reads).toBe(before + 1)
    // After a call of a tool that spends the usage, the next call reads the account again, and so does its failure.
    expect(text(await client.callTool({ name: 'voices_make', arguments: { what: 'a late refusal' } }))).toBe(USED_UP)
    expect(reads).toBe(before + 3)
    expect(asked).toEqual([])
  }, TIMEOUT)
})
