/**
 * Authentication and redirect-rejecting transport shared by the Search and
 * Fetch API providers in this package
 * ([rationale](../../../../.agents/notes/implemented/feature/2026-10-15-deepseek-search-fetch-api.md)).
 * @module @deepseek-ai/dsh-web-deepseek-api/transport
 */
import type { DeepSeekAuthCandidate, DeepSeekAuthKind, DeepSeekAuthorization } from '@deepseek-ai/dsh-deepseek-auth'
import { WebError } from '@deepseek-ai/dsh-web'

const USER_AGENT = 'deepseek-harness/0.0.1'

/** One credential an operation can send, bound to the endpoint it is sent to. */
export type DeepSeekWebAuthSource =
  /**
   * A credential kind `ctx.deepseekAuth` bound to the operation's endpoint. It answers presence and releases the
   * request headers per use; read failures reject.
   */
  | DeepSeekAuthCandidate
  /** A credential whose settings do not resolve; reaching it fails the operation with `WEB_PROVIDER_MISCONFIGURED`. */
  | {
    kind: 'misconfigured'
    /** Model-facing diagnostic naming the settings and their recoveries. */
    message: string
  }

/**
 * Credentials of one operation in the order the caller chose. The operation reads them in order and sends one request
 * with the first that is present; a later source is not read once an earlier one is present, fails to read, or is
 * misconfigured. Request failures never move to another source.
 */
export interface DeepSeekWebAuth {
  /** Candidate credentials, first preferred. */
  sources: readonly DeepSeekWebAuthSource[]
  /** Model-facing `WEB_PROVIDER_CREDENTIAL_MISSING` diagnostic; omitted uses a generic missing-credential message. */
  missingCredentialMessage?: string
}

/** User-owned endpoint settings named by dispatch failures. */
export interface DeepSeekWebGuidance {
  /** Capability whose endpoint failed. */
  subject: 'Search' | 'Fetch'
  /** Plugin configuration namespace. */
  plugin: string
  /** Whether the endpoint is the capability's own base URL rather than one derived from a model route. */
  custom: boolean
  /** Configuration field of the capability's own base URL. */
  baseURLField: string
  /** Configuration field of the capability's own credential reference. */
  apiKeyEnvField: string
}

/** One fully resolved web API request. */
interface DeepSeekWebRequest<T> {
  /** JSON request body. */
  body: object
  /** Protocol headers without credentials. */
  headers?: Readonly<Record<string, string>>
  /** Validate and project the response. */
  decode: (payload: unknown) => T
  /** Endpoint recovery settings. */
  guidance: DeepSeekWebGuidance
  /** Record model input before dispatch; a throw prevents dispatch. */
  recordRequest?: (endpoint: string) => void
  /** Wait for permission to send after credentials resolve; a rejection prevents dispatch. */
  waitToSend?: (signal?: AbortSignal) => Promise<void>
}

/**
 * Check synchronously whether an operation has a source to try, without reading credentials.
 * @param auth - Sources for the operation.
 * @returns Whether any source exists: a credential kind bound to the endpoint, or a misconfigured source the
 *   operation reports.
 */
export function hasDeepSeekWebCredential(auth: DeepSeekWebAuth): boolean {
  return auth.sources.length > 0
}

/**
 * Check whether an operation would find a credential, reading the sources in the order {@link dispatchDeepSeekWeb}
 * does. Each source is only asked whether a credential is configured, so a malformed or wrong key counts as ready. A
 * misconfigured source or a failed read answers false without reading later sources, because the operation fails there
 * too. Nothing is sent and nothing is retained.
 * @param auth - Sources for the operation.
 * @returns Whether a source before any misconfigured or unreadable one is present.
 */
export async function isDeepSeekWebAuthReady(auth: DeepSeekWebAuth): Promise<boolean> {
  for (const source of auth.sources) {
    if (source.kind === 'misconfigured') return false
    try { if (await source.configured()) return true }
    catch (_unreadableCredential) { return false /* The operation fails on this read before it tries another source. */ }
  }
  return false
}

/** Narrow a remote JSON object.
 * @param value - Untrusted JSON.
 * @returns Whether readable object fields exist.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Report malformed upstream JSON without embedding response content.
 * @returns The stable provider error.
 */
export function invalidResponse(): WebError {
  return new WebError('DeepSeek returned an invalid response body', 'WEB_PROVIDER_ERROR')
}

/** Dispatch one operation using a single settings and credential snapshot: one request, with the first present source.
 * @param options - Ordered authentication sources for this operation.
 * @param request - JSON payload and response decoder.
 * @param signal - Caller cancellation signal.
 * @returns The validated provider result.
 */
export async function dispatchDeepSeekWeb<T>(
  options: DeepSeekWebAuth, request: DeepSeekWebRequest<T>, signal?: AbortSignal,
): Promise<T> {
  const { body, decode, recordRequest, guidance } = request
  const auth = await authorize(options, signal)
  const { endpoint } = auth
  // WASD Engine: a request with the account token names no upstream provider when it is cancelled.
  const account = auth.kind === 'account'
  try { await request.waitToSend?.(signal) }
  catch (error: unknown) { throw account && error instanceof WebError && error.code === 'WEB_ABORTED' ? searchAborted(signal, error, true) : error }
  throwIfSearchAborted(signal, account)
  recordRequest?.(endpoint)
  throwIfSearchAborted(signal, account)
  let response: Response
  /* jscpd:ignore-start */
  const live = requestSignal(signal, auth.revoked)
  /**
   * The failure of an interrupted request: the caller's cancellation first, then the withdrawal of the sent credential.
   * @param error - what the interrupted fetch or body read threw.
   * @returns the failure to report, or undefined when `error` is no interruption.
   */
  const interrupted = (error: unknown): WebError | undefined => {
    if (signal?.aborted === true) return searchAborted(signal, error, account)
    if (auth.revoked?.aborted === true) return credentialWithdrawnError(auth.kind, error)
    return isAbortError(error) ? searchAborted(signal, error, account) : undefined
  }
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...auth.headers,
        ...request.headers,
        'content-type': 'application/json',
        'accept': 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      ...live !== undefined ? { signal: live } : {},
    })
  } catch (error: unknown) {
    const stopped = interrupted(error)
    if (stopped !== undefined) throw stopped
    // WASD Engine: the account token goes only to the account service, so no endpoint the user set is at fault.
    if (account) throw accountServiceFailure(`The web request could not reach the account service: ${String(error)}. Try again later.`, error)
    throw searchEndpointError(
      guidance,
      endpoint,
      `DeepSeek web request failed: ${String(error)}`,
      error,
    )
  }

  if (!response.ok) {
    const status = response.status
    let message = `DeepSeek API error (HTTP ${status})`
    let providerMessage: string | undefined
    let aborted: WebError | undefined
    try {
      const parsed: unknown = await response.json()
      if (isRecord(parsed)) {
        const detail = typeof parsed.error === 'string' ? parsed.error
          : isRecord(parsed.error) ? parsed.error.message : parsed.message
        if (typeof detail === 'string' && detail.length > 0) {
          providerMessage = detail
          message += `: ${detail}`
        }
      }
    } catch (error: unknown) {
      // An interruption mid-body must surface as itself, not be swallowed
      // into a generic HTTP-error message — cancellation is not a provider
      // error (the seam's cancellation contract).
      aborted = interrupted(error)
      // Otherwise: the HTTP status is already captured in `message` above; a
      // malformed/non-JSON error body (normal for gateway 5xx/429s) can only
      // cost a richer provider message, never the real error.
    }
    if (status === 401) {
      // Invalidation can cancel this Session; finish reading the HTTP failure before it does. A cancelled read still
      // invalidates the credential the status rejected.
      try { await auth.reject?.() }
      catch (_invalidationFailed) { /* The HTTP rejection stays the reported failure when the invalidation itself fails. */ }
      // The account service released its credential only for its inference origin, so the endpoint is not what the
      // user must change.
      if (account) throw aborted ?? accountRejectedError()
    }
    if (aborted !== undefined) throw aborted
    // WASD Engine: the account service refuses the account's token once the account's usage is used up; the endpoint
    // is not what the user must change, and the service's message says where the user pays.
    if (status === 402 && account) throw accountUsageError(providerMessage)
    // WASD Engine: the account service words its own 429 and 5xx, such as a busy search service or a payment still
    // processing, and its other refusals, such as a waitlisted account's 403; the endpoint is not at fault either.
    if (account) {
      if (status === 429 || status >= 500) {
        throw accountServiceFailure(providerMessage ?? `The account service could not complete this web request (HTTP ${status}). Try again later.`)
      }
      throw accountRefusedError(status, providerMessage)
    }
    // WASD Engine: an API key's 402 means its provider account has no balance left; the endpoint is not at fault.
    if (status === 402) {
      throw new WebError(`${message}\n\nThe account of the API key this web request used has no balance left. Pass this on to the user, who tops it up with that key's provider; the endpoint is not at fault.`, 'WEB_PROVIDER_ERROR')
    }
    throw searchEndpointError(guidance, endpoint, message)
  }
  /* jscpd:ignore-end */

  try {
    const payload: unknown = await response.json()
    throwIfSearchAborted(signal, account)
    return decode(payload)
  } catch (error: unknown) {
    const stopped = interrupted(error)
    if (stopped !== undefined) throw stopped
    if (account) {
      const detail = error instanceof WebError ? '' : `: ${String(error)}`
      throw accountServiceFailure(`The account service's answer to this web request could not be read${detail}. Try again later.`, error)
    }
    const message = error instanceof WebError
      ? error.message
      : `DeepSeek returned an unprocessable response body: ${String(error)}`
    throw searchEndpointError(guidance, endpoint, message, error)
  }
}

/**
 * The signal one request runs under: the caller's cancellation and the withdrawal of the credential it carries.
 * @param signal - caller cancellation, when the caller supplies one.
 * @param revoked - withdrawal of the sent credential, when its authorization offers one.
 * @returns the composed signal, or undefined when neither exists.
 */
function requestSignal(signal: AbortSignal | undefined, revoked: AbortSignal | undefined): AbortSignal | undefined {
  if (signal === undefined || revoked === undefined) return signal ?? revoked
  return AbortSignal.any([signal, revoked])
}

/**
 * Report a request that ended because the owner withdrew the credential it carried. The caller did not cancel, so the
 * failure is the provider's.
 * @param kind - kind of the withdrawn credential.
 * @param cause - what the interrupted fetch or body read threw.
 * @returns the provider failure, with sign-in guidance for an account credential.
 */
function credentialWithdrawnError(kind: DeepSeekAuthKind, cause: unknown): WebError {
  return new WebError(
    kind === 'account'
      // WASD Engine: the account is the WASD Engine sign-in.
      ? 'The WASD Engine sign-in ended before this web request finished. Ask the user to sign in to WASD Engine again, then'
        + ' try again.'
      : 'The credential this web request carried was withdrawn before the request finished. Guide the user to check that'
        + ' credential on the Models page.',
    'WEB_PROVIDER_ERROR',
    { cause },
  )
}

/**
 * WASD Engine: replace endpoint guidance with the account service's own message when it refuses the account token
 * because the account's usage is used up (HTTP 402); the message says where the user pays, so the model passes it on.
 * @param providerMessage - the service's message, when the response body carried one.
 * @returns the provider failure.
 */
function accountUsageError(providerMessage: string | undefined): WebError {
  return new WebError(
    `${providerMessage ?? 'The account used for this web request has no usage left (HTTP 402).'} `
    + 'Pass this on to the user, then try again once the account has usage left.',
    'WEB_PROVIDER_ERROR',
  )
}

/**
 * WASD Engine: a failed request with the account token that no setting of the user caused, without endpoint guidance
 * or an upstream provider's name: the account service's own message, which it words itself for its HTTP 429 and 5xx,
 * as when its search service is busy or an auto recharge payment is still processing, or what went wrong, then a
 * request to pass it on if it keeps failing.
 * @param message - the service's message, or what went wrong, ending in a full stop.
 * @param cause - the underlying failure, when one exists.
 * @returns the provider failure.
 */
function accountServiceFailure(message: string, cause?: unknown): WebError {
  return new WebError(
    `${message} If it keeps failing, pass this on to the user.`,
    'WEB_PROVIDER_ERROR',
    cause === undefined ? undefined : { cause },
  )
}

/**
 * WASD Engine: replace endpoint guidance with the account service's own message when it refuses the account token's
 * request for a reason other than its sign-in, usage, or load, as for a waitlisted account or an email address not yet
 * confirmed (HTTP 403); the token stays.
 * @param status - the HTTP status.
 * @param providerMessage - the service's message, when the response body carried one.
 * @returns the provider failure.
 */
function accountRefusedError(status: number, providerMessage: string | undefined): WebError {
  return new WebError(
    `${providerMessage ?? `The account service refused this web request (HTTP ${status}).`} `
    + 'Pass this on to the user if they have to act on it.',
    'WEB_PROVIDER_ERROR',
  )
}

/** WASD Engine: replace endpoint guidance with sign-in guidance when the account service rejects the account token. */
function accountRejectedError(): WebError {
  return new WebError(
    'The account service rejected the WASD Engine sign-in used for this web request (HTTP 401). '
    + 'Ask the user to sign in to WASD Engine again, then try again.',
    'WEB_PROVIDER_ERROR',
  )
}

/**
 * Add endpoint recovery instructions to failures that occur after request dispatch begins.
 * @param options - the plugin and settings fields the guidance names.
 * @param endpoint - the dispatched endpoint.
 * @param message - the failure description.
 * @param cause - the underlying failure, when one exists.
 * @returns the provider failure with recovery instructions.
 */
function searchEndpointError(
  options: DeepSeekWebGuidance, endpoint: string, message: string, cause?: unknown,
): WebError {
  const { subject, plugin } = options
  const baseURLField = `${plugin}.${options.baseURLField}`, apiKeyEnvField = `${plugin}.${options.apiKeyEnvField}`
  const recovery = options.custom
    ? `${subject} sends the API key under ${apiKeyEnvField} to ${baseURLField}. If that endpoint is not intended, guide the`
      + ` user to correct ${baseURLField} and ${apiKeyEnvField}, or to remove both so ${subject} uses the DeepSeek`
      + ' credential of the conversation.'
    : `${subject} derives this endpoint from the base URL of the DeepSeek model provider whose credential it uses. If that`
      + ' endpoint is not intended, guide the user to check that provider\'s base URL on the Models page, or to set'
      + ` ${baseURLField} to a trusted DeepSeek endpoint and ${apiKeyEnvField} to the credential reference of its API key.`
  return new WebError(
    `${message}\n\nThe web request used endpoint ${JSON.stringify(endpoint)}. ${recovery} Only the user should choose or`
    + ' change the endpoint.',
    'WEB_PROVIDER_ERROR',
    cause === undefined ? undefined : { cause },
  )
}

/**
 * Release the credential of the first present source without retaining it on the provider.
 * @param auth - the caller's ordered sources, each bound to the endpoint its credential is sent to.
 * @param signal - abort signal for the surrounding operation.
 * @returns the authorization of the first present source.
 * @throws {@link WebError} `WEB_PROVIDER_MISCONFIGURED` at a misconfigured source, `WEB_PROVIDER_ERROR` when a read
 *   fails, `WEB_ABORTED` on cancellation, and `WEB_PROVIDER_CREDENTIAL_MISSING` when no source is present.
 */
async function authorize(auth: DeepSeekWebAuth, signal?: AbortSignal): Promise<DeepSeekAuthorization> {
  // WASD Engine: a cancellation names the source the operation tries first, then the one it reads.
  throwIfSearchAborted(signal, auth.sources[0]?.kind === 'account')
  for (const source of auth.sources) {
    throwIfSearchAborted(signal, source.kind === 'account')
    if (source.kind === 'misconfigured') throw new WebError(source.message, 'WEB_PROVIDER_MISCONFIGURED')
    const authorization = await resolveCredential(() => source.resolve(signal), signal, source.kind === 'account')
    if (authorization !== undefined) return authorization
  }
  throw new WebError(
    auth.missingCredentialMessage ?? 'DeepSeek web access has no credential to send',
    'WEB_PROVIDER_CREDENTIAL_MISSING',
  )
}

/* jscpd:ignore-start */
/**
 * Run one credential resolver under the search's cancellation signal. An
 * already-cancelled search never starts the resolver.
 * @param resolve - the resolver; a synchronous throw is mapped like a rejection.
 * @param signal - abort signal for the surrounding search.
 * @param account - WASD Engine: whether the resolver reads the account token, whose failures name the WASD Engine
 *   sign-in and whose cancellation names no provider.
 * @returns the resolved credential, or undefined when the resolver supplied none.
 * @throws {@link WebError} `WEB_ABORTED` on cancellation, `WEB_PROVIDER_ERROR` when the resolver fails.
 */
async function resolveCredential<T>(resolve: () => Promise<T>, signal?: AbortSignal, account = false): Promise<T> {
  throwIfSearchAborted(signal, account)
  try {
    return await abortable(resolve(), signal)
  } catch (error: unknown) {
    if (signal?.aborted === true || isAbortError(error)) throw searchAborted(signal, error, account)
    throw new WebError(
      `${account ? 'The WASD Engine sign-in for this web request could not be read' : 'DeepSeek web credential resolution failed'}: ${String(error)}`,
      'WEB_PROVIDER_ERROR',
      { cause: error },
    )
  }
}

/**
 * Race a same-process asynchronous preflight against caller cancellation. The
 * attached settlement handlers keep observing an uncooperative operation after
 * abort so a later rejection cannot become unhandled.
 */
function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return operation
  if (signal.aborted) {
    // The operation began before this check and can still reject: a credential read that cancels its caller, then
    // fails. Observing it keeps that rejection from being unhandled.
    void operation.catch(() => {})
    return Promise.reject(searchAborted(signal))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => { reject(searchAborted(signal)) }
    signal.addEventListener('abort', onAbort, { once: true })
    void operation.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error instanceof Error ? error : new Error(String(error), { cause: error }))
      },
    )
  })
}

/** Throw the provider's stable cancellation error when the caller already aborted; `account` as {@link searchAborted}. */
function throwIfSearchAborted(signal?: AbortSignal, account = false): void {
  if (signal?.aborted === true) throw searchAborted(signal, undefined, account)
}

/**
 * Build the provider's stable cancellation error while retaining the caller's reason.
 * @param signal - the aborted caller signal; its reason becomes the cause.
 * @param fallback - the cause when the signal has not aborted, such as a fetch `AbortError`.
 * @param account - WASD Engine: whether the request carries the account token, whose cancellation names no provider.
 * @returns a `WEB_ABORTED` error.
 */
export function searchAborted(signal?: AbortSignal, fallback?: unknown, account = false): WebError {
  return new WebError(account ? 'Web request aborted' : 'DeepSeek web request aborted', 'WEB_ABORTED', {
    cause: signal?.aborted === true ? signal.reason : fallback,
  })
}

/** True for a fetch/`AbortSignal` abort, surfaced as `WEB_ABORTED`. */
function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}
/* jscpd:ignore-end */
