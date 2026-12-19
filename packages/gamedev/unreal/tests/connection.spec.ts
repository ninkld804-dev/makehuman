import { once } from 'node:events'
import { connect, type Socket } from 'node:net'
import { describe, expect, it, onTestFinished } from 'vitest'
import { EditorConnection, type EditorMessage } from '../src/connection.ts'
import { until } from './scratch.ts'

const TOKEN = 'the token of this editor'
const HELLO = { type: 'hello', protocol: 3, token: TOKEN, role: 'editor' }

function frame(message: object, kind = 1): Buffer {
  const body = Buffer.from(JSON.stringify(message))
  const head = Buffer.alloc(5)
  head.writeUInt32LE(body.length + 1, 0)
  head.writeUInt8(kind, 4)
  return Buffer.concat([head, body])
}

async function listen(): Promise<{ readonly connection: EditorConnection; readonly seen: (EditorMessage | 'closed')[]; readonly join: () => Promise<Socket> }> {
  const seen: (EditorMessage | 'closed')[] = []
  const connection = await EditorConnection.listen(TOKEN, { message: message => seen.push(message), closed: () => seen.push('closed') })
  onTestFinished(() => { connection.close() })
  return {
    connection,
    seen,
    join: async () => {
      const socket = connect(connection.port, '127.0.0.1')
      socket.on('error', () => {})
      onTestFinished(() => { socket.destroy() })
      await once(socket, 'connect')
      return socket
    },
  }
}

describe('EditorConnection', () => {
  it('passes the messages of the editor that presents the token, in parts and together, and sends it requests', async () => {
    const { connection, seen, join } = await listen()
    expect(connection.send({ type: 'tools', id: 1 })).toBe(false)
    const editor = await join()
    const bytes = Buffer.concat([frame(HELLO), frame({ type: 'status', ready: true, level: '/Game/A' }), frame({ type: 'logs', entries: [{ level: 'error', message: 'é' }] })])
    editor.write(bytes.subarray(0, 3))
    await new Promise(resolve => setTimeout(resolve, 20))
    editor.write(bytes.subarray(3, 40))
    await new Promise(resolve => setTimeout(resolve, 20))
    editor.write(bytes.subarray(40))
    await until(() => seen.length === 2)
    expect(seen).toEqual([{ type: 'status', ready: true, level: '/Game/A' }, { type: 'logs', entries: [{ level: 'error', message: 'é' }] }])
    const received = once(editor, 'data')
    expect(connection.send({ type: 'tools', id: 1 })).toBe(true)
    expect((await received)[0]).toEqual(frame({ type: 'tools', id: 1 }))
    editor.end()
    await until(() => seen.length === 3)
    expect(seen.at(-1)).toBe('closed')
    expect(connection.send({ type: 'tools', id: 2 })).toBe(false)
  })

  it('closes the connection of any other program', async () => {
    const { seen, join } = await listen()
    const strangers = [
      frame({ ...HELLO, token: 'guess' }), frame({ ...HELLO, protocol: 2 }), frame({ type: 'status', ready: true, level: '' }), frame(HELLO, 2),
      Buffer.from([0, 0, 0, 0, 1]), Buffer.from([1, 0, 1, 0, 1]), Buffer.from('GET / HTTP/1.1\r\n\r\n'), Buffer.concat([Buffer.from([2, 0, 0, 0, 1]), Buffer.from('{')]),
    ]
    for (const bytes of strangers) {
      const stranger = await join()
      const closed = once(stranger, 'close')
      stranger.write(bytes)
      await closed
    }
    const editor = await join()
    editor.write(frame(HELLO))
    editor.write(frame({ type: 'busy', frame: 1, ms: 5 }))
    await until(() => seen.length === 1)
    const second = await join()
    const refused = once(second, 'close')
    second.write(frame(HELLO))
    await refused
    expect(seen).toEqual([{ type: 'busy' }])
  })

  it('ends the connection of an editor that breaks the protocol', async () => {
    const { seen, join } = await listen()
    const editor = await join()
    editor.write(Buffer.concat([frame(HELLO), frame({ type: 'riddle' })]))
    await until(() => seen.includes('closed'))
    expect(seen).toEqual(['closed'])
  })

  it('reports the end of an editor whose connection breaks', async () => {
    const { seen, join } = await listen()
    const editor = await join()
    editor.write(Buffer.concat([frame(HELLO), frame({ type: 'busy', frame: 1, ms: 5 })]))
    await until(() => seen.length === 1)
    editor.resetAndDestroy()
    await until(() => seen.length === 2)
    expect(seen.at(-1)).toBe('closed')
  })

  it('reports a port that cannot be had', async () => {
    const { connection } = await listen()
    connection.close()
    expect(() => connection.port).toThrow()
  })
})
