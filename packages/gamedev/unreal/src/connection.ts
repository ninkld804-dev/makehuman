/**
 * The app's side of the loopback connection that WASD Engine's plugin in a windowless editor opens: frames of one JSON
 * message each, as the harness protocol of games sends them, after a hello that presents the token of the process.
 * @module @deepseek-ai/dsh-unreal/src/connection
 */
import { createServer, type AddressInfo, type Socket } from 'node:net'
import { z } from 'zod'

/** The protocol that the plugin of this release speaks. */
const PROTOCOL = 3

/** The kind of a frame that holds JSON; the editor sends no other. */
const JSON_FRAME = 1

/** Most bytes of a frame before the hello, which any program on this computer could send. */
const HELLO_BYTES = 64 * 1024

/** Most bytes of a frame: the list of the editor's tools has about 4 MiB. */
const FRAME_BYTES = 64 * 1024 * 1024

const Hello = z.object({ type: z.literal('hello'), protocol: z.literal(PROTOCOL), token: z.string(), role: z.literal('editor') })

const LogEntry = z.object({ level: z.string(), message: z.string() })

/** A message of the editor. */
const Message = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), ready: z.boolean(), level: z.string() }),
  z.object({ type: z.literal('logs'), entries: z.array(LogEntry) }),
  z.looseObject({ type: z.literal('result'), id: z.number(), ok: z.boolean(), error: z.string().optional() }),
  z.object({ type: z.literal('busy') }),
  z.object({ type: z.literal('exit') }),
])

/** A message that the editor sends after its hello. */
export type EditorMessage = z.infer<typeof Message>

/** One line of the editor's log. */
export type EditorLogEntry = z.infer<typeof LogEntry>

/** Receives what happens on a connection. */
export interface ConnectionEvents {
  /**
   * The editor sent a message.
   * @param message - the message.
   */
  message(message: EditorMessage): void
  /** The editor closed the connection or broke the protocol. */
  closed(): void
}

/** A loopback server for the one editor process that knows its token. */
export class EditorConnection {
  private socket: Socket | undefined
  private readonly server

  private constructor(private readonly token: string, private readonly events: ConnectionEvents) {
    this.server = createServer((socket) => { this.accept(socket) })
  }

  /**
   * Listen on a free loopback port.
   * @param token - the token that the editor must present.
   * @param events - receives the editor's messages.
   * @returns the server.
   */
  static async listen(token: string, events: ConnectionEvents): Promise<EditorConnection> {
    const connection = new EditorConnection(token, events)
    const { promise, resolve, reject } = Promise.withResolvers<undefined>()
    connection.server.once('error', reject)
    connection.server.listen(0, '127.0.0.1', () => { resolve(undefined) })
    await promise
    return connection
  }

  /**
   * Where the server listens.
   * @returns the port that the editor connects to.
   */
  get port(): number {
    return (this.server.address() as AddressInfo).port
  }

  /**
   * Send a message to the editor.
   * @param message - the message, as JSON.
   * @returns false when no editor is connected.
   */
  send(message: object): boolean {
    if (this.socket === undefined) return false
    const body = Buffer.from(JSON.stringify(message))
    const head = Buffer.alloc(5)
    head.writeUInt32LE(body.length + 1, 0)
    head.writeUInt8(JSON_FRAME, 4)
    this.socket.write(Buffer.concat([head, body]))
    return true
  }

  /** Close the connection and the server. */
  close(): void {
    this.server.close()
    this.socket?.destroy()
  }

  /** Read a program's frames; only the one that presents the token becomes the editor's connection. */
  private accept(socket: Socket): void {
    let waiting = Buffer.alloc(0)
    const read = (): Buffer | undefined => {
      if (waiting.length < 5) return undefined
      const length = waiting.readUInt32LE(0)
      const limit = this.socket === socket ? FRAME_BYTES : HELLO_BYTES
      if (length < 1 || length > limit || waiting.readUInt8(4) !== JSON_FRAME) throw new Error('not a frame of the editor')
      if (waiting.length < length + 4) return undefined
      const body = waiting.subarray(5, length + 4)
      waiting = waiting.subarray(length + 4)
      return body
    }
    const receive = (body: Buffer): void => {
      const message: unknown = JSON.parse(body.toString('utf8'))
      if (this.socket === socket) {
        this.events.message(Message.parse(message))
        return
      }
      if (this.socket !== undefined || Hello.parse(message).token !== this.token) throw new Error('not the editor that WASD Engine started')
      this.socket = socket
    }
    socket.on('data', (chunk) => {
      waiting = waiting.length === 0 ? chunk : Buffer.concat([waiting, chunk])
      try {
        for (let body = read(); body !== undefined; body = read()) receive(body)
      } catch {
        // Bytes that are no message of the editor end the connection, which reports the end of the editor's own.
        socket.destroy()
      }
    })
    // A broken connection closes next.
    socket.on('error', () => {})
    socket.on('close', () => {
      if (this.socket !== socket) return
      this.socket = undefined
      this.events.closed()
    })
  }
}
