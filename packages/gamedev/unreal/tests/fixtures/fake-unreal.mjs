// Stand-in for the programs that the Unreal plugin runs; tests/fake-unreal.ts puts a shell script with this Node in the
// place of each. The command line is `<program> <folder> <the program's own arguments>`, where the folder holds
// `fake.json`, how the programs behave, and `fake.log`, what they were asked: one JSON line for each start and request.
// - `xcode-select`, `xcrun`, and `xcodebuild` answer for an Xcode whose `xcode` is its folder ("" for none) and whose
//   Metal compiler is there (`metal` is "there"), comes with a download ("downloads"), or never works ("missing").
// - `vswhere.exe` lists the installations of Visual Studio in `visualStudio`, or prints it when it is a text.
// - `codesign` signs a game's app as its `codesign` section says.
// - `dotnet` runs Unreal's build tools, which go by the name of their library: `AutomationTool.dll` compiles the plugin
//   (`plugin`) or packages a game (`package`), and `UnrealBuildTool.dll` compiles a project's code (`build`). Each prints
//   its `stdout`, waits `delayMs`, writes what Unreal would unless `makes` is false, and exits with `exitCode`.
// - `UnrealEditor-Cmd` is a game with `-game` and the editor without: each prints its `stdout`, then either exits with
//   `exitBeforeHello` or connects, says hello, and answers requests as its section says.
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { basename, join } from 'node:path'

const [started, folder, ...given] = process.argv.slice(2)
const dotnet = started === 'dotnet' || started === 'dotnet.exe'
const [program, ...args] = dotnet ? [basename(given[0]), ...given.slice(1)] : [started, ...given]
const config = JSON.parse(readFileSync(join(folder, 'fake.json'), 'utf8'))
const record = entry => appendFileSync(join(folder, 'fake.log'), `${JSON.stringify(entry)}\n`)
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))
const print = text => new Promise(resolve => process.stdout.write(text, resolve))
const option = name => args.find(arg => arg.startsWith(`-${name}=`))?.slice(name.length + 2)

const ENV = /^(?:DOTNET_(?:ROOT|ROLL_FORWARD|gcServer)|UBT_EXTRA_ARGS|VSLANG|DEVELOPER_DIR|uebp_\w+)$/u
record({ program, args, ...dotnet ? { env: Object.fromEntries(Object.entries(process.env).filter(([name]) => ENV.test(name))) } : {} })

/** Print, wait, and end as a section of the config says; `make` writes the files of a program that succeeded. */
async function work(section = {}, make) {
  if (section.stdout !== undefined) await print(section.stdout)
  if (section.delayMs !== undefined) await sleep(section.delayMs)
  if (section.makes !== false && (section.exitCode ?? 0) === 0) make()
  process.exit(section.exitCode ?? 0)
}

function write(path, text) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** A connection to the Host that sends and receives frames of one JSON message each, and frames of bytes. */
async function connect() {
  const socket = net.connect(Number(option('WasdPort')), '127.0.0.1')
  socket.on('error', () => {})
  await once(socket, 'connect')
  const send = (kind, payload) => {
    const header = Buffer.alloc(5)
    header.writeUInt32LE(payload.length + 1, 0)
    header[4] = kind
    socket.write(Buffer.concat([header, payload]))
  }
  const listen = (handle) => {
    let waiting = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      waiting = Buffer.concat([waiting, chunk])
      while (waiting.length >= 5 && waiting.length >= waiting.readUInt32LE(0) + 4) {
        const length = waiting.readUInt32LE(0)
        void handle(JSON.parse(waiting.subarray(5, length + 4).toString('utf8')))
        waiting = waiting.subarray(length + 4)
      }
    })
  }
  return { socket, send, listen, json: message => send(1, Buffer.from(JSON.stringify(message), 'utf8')) }
}

/** The reply to Python code or a console command, which the section's `code` names by its text. */
function codeReply(section, message) {
  const text = message.code ?? message.expression
  const known = Object.entries(section.code ?? {}).find(([name]) => text.includes(name))
  return { value: { value: null, output: [], ...known?.[1] }, valueType: 'result' }
}

async function runEditor(section = {}) {
  if (section.stdout !== undefined) await print(section.stdout)
  if (section.exitBeforeHello !== undefined) process.exit(section.exitBeforeHello)
  const { socket, json, listen } = await connect()
  if (section.ignoresQuit !== true) socket.on('close', () => process.exit(0))
  else setInterval(() => {}, 1000)
  json({ type: 'hello', protocol: 3, token: option('WasdToken'), role: 'editor' })
  json({ type: 'status', ready: false, level: '' })
  if (section.neverReady === true) return
  json({ type: 'busy', frame: 1, ms: 1200 })
  json({ type: 'status', ready: true, level: '/Game/Map' })
  if (section.logs !== undefined) json({ type: 'logs', entries: section.logs })
  listen(async (message) => {
    record({ editor: option('WasdPort'), request: message })
    const answer = fields => json({ type: 'result', id: message.id, ok: true, ...fields })
    if (section.closeOn === message.type) return socket.end()
    if (section.silentOn === message.type) return
    switch (message.type) {
      case 'quit':
        json({ type: 'exit', cause: 'host' })
        if (section.ignoresQuit !== true) process.exit(0)
        return
      case 'tools': return answer({ toolsets: section.toolsets ?? [] })
      case 'tool': {
        const reply = section.tools?.[message.tool]
        if (reply?.delayMs !== undefined) await sleep(reply.delayMs)
        if (reply === undefined) return json({ type: 'result', id: message.id, ok: false })
        if (reply.error !== undefined) return json({ type: 'result', id: message.id, ok: false, error: reply.error })
        return answer({ value: typeof reply.value === 'string' ? reply.value : JSON.stringify({ returnValue: reply.value ?? null }) })
      }
      case 'eval': return answer(codeReply(section, message))
    }
  })
}

async function runGame(section = {}) {
  if (section.stdout !== undefined) await print(section.stdout)
  if (section.exitBeforeHello !== undefined) process.exit(section.exitBeforeHello)
  const { socket, send, json, listen } = await connect()
  const size = { width: Number(option('ResX')), height: Number(option('ResY')) }
  const status = () => json({ type: 'status', frame: 1, fps: 60, paused: false, scene: section.scene ?? '/Game/Map', mouseMode: 2, ...size, droppedLogs: 0 })
  json({
    type: 'hello', protocol: 3, token: option('WasdToken'), pid: process.pid, godot: 'Unreal Engine 5.9.0', project: 'Fake', mainScene: '',
    displayServer: 'embedded', renderingDriver: 'Metal', renderingMethod: 'SM6', ...size, layer: { context: 7, scale: 1 },
  })
  status()
  if (section.logs !== undefined) json({ type: 'logs', entries: section.logs })
  listen(async (message) => {
    record({ game: option('WasdPort'), request: message })
    const answer = fields => json({ type: 'result', id: message.id, ok: true, ...fields })
    if (section.exitOn === message.type) {
      await print('LogGame: Error: the game fell over\n')
      process.exit(3)
    }
    if (section.silentOn === message.type) return
    if (section.refuses?.[message.type] !== undefined) return json({ type: 'result', id: message.id, ok: false, error: section.refuses[message.type] })
    if (section.logsOn?.[message.type] !== undefined) json({ type: 'logs', entries: section.logsOn[message.type] })
    switch (message.type) {
      case 'quit':
        json({ type: 'exit', cause: 'host' })
        socket.end()
        return process.exit(0)
      case 'input': return answer({ events: message.events.length, frames: 6, seconds: 0.1, frame: 7, timedOut: section.late === true, cancelled: false })
      case 'wait': return answer({ frames: message.frames ?? 6, seconds: message.seconds ?? 0.1, frame: 13, paused: false, timedOut: section.late === true, cancelled: false })
      case 'eval': return answer(codeReply(section, message))
      case 'screenshot': {
        const picture = readFileSync(join(folder, 'picture.jpg'))
        const id = Buffer.alloc(4)
        id.writeUInt32LE(message.id, 0)
        answer({ format: message.format, width: 64, height: 36, windowWidth: size.width, windowHeight: size.height, frame: 14, paused: false })
        return send(3, Buffer.concat([id, picture]))
      }
      default: return answer({})
    }
  })
}

switch (program) {
  case 'xcode-select':
    if (config.xcode !== '') await print(`${config.xcode}\n`)
    process.exit(config.xcode === '' ? 2 : 0)
    break
  case 'xcodebuild':
    await print(config.metal === 'downloads' ? 'Downloaded\n' : 'error: no network\n')
    if (config.metal === 'downloads') writeFileSync(join(folder, 'metal'), '')
    process.exit(config.metal === 'downloads' ? 0 : 70)
    break
  case 'xcrun':
    process.exit((config.metal ?? 'there') === 'there' || existsSync(join(folder, 'metal')) ? 0 : 72)
    break
  case 'vswhere.exe':
    await print(typeof config.visualStudio === 'string' ? config.visualStudio : JSON.stringify(config.visualStudio, null, 2))
    process.exit(0)
    break
  case 'AutomationTool.dll':
    if (args[0] === 'BuildPlugin') {
      await work(config.plugin, () => {
        write(join(option('Package'), 'WasdEngine.uplugin'), '{}')
        write(join(option('Package'), 'Intermediate', 'object.o'), '')
      })
    } else {
      await work(config.package, () => {
        const staged = option('stagingdirectory')
        write(join(staged, 'notes.txt'), '')
        write(join(staged, 'Empty', 'notes.txt'), '')
        if (option('platform') === 'Mac') {
          write(join(staged, 'Mac', 'Game', 'Content', 'Paks', 'game.pak'), option('clientconfig'))
          write(join(staged, 'Mac', 'Manifest_UFSFiles_Mac.txt'), '')
          return write(join(staged, 'Mac', `Game-Mac-${option('clientconfig')}.app`, 'Contents', 'game'), option('clientconfig'))
        }
        write(join(staged, 'Windows', 'Engine', 'Extras', 'Redist', 'en-us', 'vc_redist.x64.exe'), '')
        write(join(staged, 'Windows', 'Game', 'Content', 'Paks', 'game.pak'), '')
        write(join(staged, 'Windows', 'Game.exe'), option('clientconfig'))
      })
    }
    break
  case 'UnrealBuildTool.dll': await work(config.build, () => {}); break
  case 'codesign': await work(config.codesign, () => {}); break
  case 'UnrealEditor-Cmd':
  case 'UnrealEditor-Cmd.exe': await (args.includes('-game') ? runGame(config.game) : runEditor(config.editor)); break
}
