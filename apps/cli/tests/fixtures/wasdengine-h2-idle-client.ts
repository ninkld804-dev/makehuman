/** Child process of the HTTP/2 idle guard spec: abort a request on an established session, then outlast undici's idle teardown. */

import { setTimeout as delay } from 'node:timers/promises'
import { createRouteDispatcher } from '@deepseek-ai/dsh-http-proxy/src/index.ts'
import { installH2IdleGuard } from '../../src/wasdengine-h2-idle.ts'

/** undici closes a session after it has been idle for its keep-alive timeout, 4 seconds by default. */
const IDLE_TEARDOWN_WAIT_MS = 5_500

const [url, mode] = process.argv.slice(2)
if (url === undefined || (mode !== 'guarded' && mode !== 'unguarded')) {
  throw new Error('HTTP/2 idle fixture requires a URL and guarded or unguarded')
}
if (mode === 'guarded') installH2IdleGuard()
// undici 8 negotiates HTTP/2 on every supported Node, as the fetch that Node 26 bundles does.
const dispatcher = await createRouteDispatcher({ get: () => undefined }, { allowH2: true })
const { origin } = new URL(url)
await (await dispatcher.request({ origin, path: '/', method: 'GET' })).body.text()
const controller = new AbortController()
const aborted = dispatcher.request({ origin, path: '/', method: 'GET', signal: controller.signal })
controller.abort()
await aborted.then(
  () => { throw new Error('the aborted request completed') },
  (_aborted: unknown) => undefined,
)
await delay(IDLE_TEARDOWN_WAIT_MS)
process.stdout.write('survived the idle-session teardown\n')
await dispatcher.close()
