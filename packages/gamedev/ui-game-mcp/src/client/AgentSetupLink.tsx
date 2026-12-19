/**
 * The agent status row at the top of the sidebar foot, while the user builds games with another agent. It
 * shows a green check and Connected to the agent once an agent has called WASD Engine with its current token, also
 * before a restart of the Host; until then, a prompt to reconnect the agent; a warning to set the agent up again once it
 * sent an earlier token; and while the server starts, stops, or the window loses the Host, that state. In the rail it
 * shows the icon alone, named by a tooltip. A click opens a dialog with the setup prompt, its copy button, and the
 * server's status, which also says how to reconnect while no agent is connected.
 */
import { useCallback, useState, type ReactNode } from 'react'
import {
  IconCheckCircleFillRegular, IconLoadingOutlineRegular, IconRefreshOutlineRegular, IconWarningTriangleOutlineRegular, Modal,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarFooterActionOwnerProps } from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PromptBox, type AgentSetupInjected } from './AgentSetup.tsx'
import type { NS } from './locales.ts'
import { agentName, type ServerSnapshot } from './source.ts'
import css from './AgentSetupLink.module.css'

/** Props of {@link AgentSetupLink}: the sidebar foot's column state, the followed server, the clipboard, and copy. */
export type AgentSetupLinkProps = SidebarFooterActionOwnerProps & PropsLocale<typeof NS> & InjectFace<AgentSetupInjected>

/**
 * What the row shows: an agent connected, by its name, or null for one that named itself in none of its requests; an
 * agent that sent an earlier token, named the same way; none connected with the current token; the server starting; or
 * the server stopped.
 */
export type AgentLinkState =
  | { readonly kind: 'connected'; readonly name: string | null }
  | { readonly kind: 'outdated'; readonly name: string | null }
  | { readonly kind: 'reconnect' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'failed' }

/**
 * Read the row's state from the followed server.
 * @param snapshot - the followed server.
 * @returns the state; a window that lost the Host, or a server still starting, reads as starting, and a server on
 *   standby, whose agents another WASD Engine serves with the same token, as a listening one.
 */
export function agentLinkState(snapshot: ServerSnapshot): AgentLinkState {
  const view = snapshot.view
  if (snapshot.disconnected || view === null || view.state === 'starting') return { kind: 'starting' }
  if (view.state === 'failed') return { kind: 'failed' }
  const outdated = view.outdated[0]
  if (outdated !== undefined) return { kind: 'outdated', name: agentName(outdated) }
  const client = view.clients[0]
  return client === undefined ? { kind: 'reconnect' } : { kind: 'connected', name: agentName(client) }
}

/**
 * Render the row and its dialog.
 * @param props - the column state, the followed server, the clipboard write, and copy.
 * @returns the row, and the dialog while it is open.
 */
export function AgentSetupLink({ wide, useServer, copyText, t }: AgentSetupLinkProps) {
  const snapshot = useServer(value => value)
  const [open, setOpen] = useState(false)
  const close = useCallback((): void => { setOpen(false) }, [])
  const state = agentLinkState(snapshot)
  const size = wide ? 16 : 18
  let label: string
  let icon: ReactNode
  let title = t('link.reconnect')
  let description = t('link.reconnectHint')
  switch (state.kind) {
    case 'connected':
      label = state.name === null ? t('link.connectedAgent') : t('link.connected', { name: state.name })
      icon = <IconCheckCircleFillRegular size={size} />
      title = t('projects.setup')
      description = t('link.connectedHint')
      break
    case 'outdated':
      label = state.name === null ? t('link.outdatedAgent') : t('link.outdated', { name: state.name })
      icon = <IconWarningTriangleOutlineRegular size={size} />
      title = label
      description = t('description')
      break
    case 'reconnect':
      label = t('link.reconnect')
      icon = <IconRefreshOutlineRegular size={size} />
      break
    case 'starting':
      label = t('link.starting')
      icon = <IconLoadingOutlineRegular size={size} className={css.spinner} />
      break
    case 'failed':
      label = t('link.failed')
      icon = <IconWarningTriangleOutlineRegular size={size} />
      break
  }
  return <>
    <Tooltip label={label} delayMs={500} disabled={wide}>
      <button type="button" className={css.link} data-collapsed={!wide} data-state={state.kind} aria-label={label}
        aria-haspopup="dialog" onClick={() => { setOpen(true) }}>
        <span className={css.icon}>{icon}</span>
        {wide && <span className={css.label}>{label}</span>}
      </button>
    </Tooltip>
    <Modal open={open} onClose={close} title={title} closeLabel={t('close')} description={description} className={css.dialog ?? ''}>
      <PromptBox snapshot={snapshot} copyText={copyText} t={t} />
    </Modal>
  </>
}
