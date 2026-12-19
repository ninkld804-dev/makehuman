/**
 * A stand-in for the plugin of another engine: its projects are folders that hold `Fake.engineproject`, and its game is
 * the fake game of `fixtures/fake-godot.mjs`, started with the engine's own command line.
 */
import { access, mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GameEngineGame, GameEngineLaunch, GameEngineProvider } from '../src/engines.ts'
import type { EngineOutputLine } from '../src/output.ts'
import type { GodotRunRequest, GodotRuntimeView } from '../src/types.ts'
import { configureFake, type FakeGodotConfig } from './helpers.ts'

const PROJECT_FILE = 'Fake.engineproject'

/** The engine's view once its game can start. */
export const ENGINE_READY: GodotRuntimeView = { kind: 'unreal', state: 'ready', version: '5.9.0', windowless: true, commandModifier: 'meta' }

/**
 * Write a project of the engine for the fake game.
 * @param dir - project folder.
 * @param game - behavior of the fake game.
 * @returns the folder.
 */
export async function writeEngineProject(dir: string, game: FakeGodotConfig['game'] = {}): Promise<string> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, PROJECT_FILE), '')
  await configureFake(dir, { game })
  return dir
}

/**
 * Build how the engine starts its game: the fake game without Godot's runner.
 * @param runner - the fake executable.
 * @param project - project folder.
 * @param overrides - fields to replace.
 * @returns the launch.
 */
export function engineLaunch(runner: string, project: string, overrides: Partial<GameEngineLaunch> = {}): GameEngineLaunch {
  const quote = (text: string): EngineOutputLine[] => text.split('\n').filter(line => line.startsWith('LogFake: '))
    .map(line => ({ level: line.includes('Error: ') ? 'error' : 'stdout', message: line.slice('LogFake: '.length) }))
  return {
    kind: 'unreal',
    title: 'Unreal',
    runTool: 'unreal_run',
    quitCall: 'QuitGame()',
    env: {},
    prepare: async () => [],
    argv: (port, token) => [runner, '--path', project, '--', `--wasd-port=${String(port)}`, `--wasd-token=${token}`],
    parseOutput: quote,
    failureOutput: (text, lines) => quote(text).filter(line => line.level === 'error').slice(-lines).map(line => line.message).join('\n'),
    ...overrides,
  }
}

/** The plugin of the other engine, whose readiness and answers a spec sets. */
export class FakeEngine implements GameEngineProvider {
  readonly kind = 'unreal'
  /** Whether the user builds games with the engine. */
  wanted = true
  /** The view that `view`, `latest`, and `install` answer. */
  current: GodotRuntimeView = ENGINE_READY
  /** The requests that started games. */
  readonly opened: GodotRunRequest[] = []
  /** The listeners that watch the view. */
  readonly listeners = new Set<() => void>()
  /** Fields of the launch that a spec replaces. */
  launch: Partial<GameEngineLaunch> = {}
  /** The stream settings of its games, if it has its own. */
  stream: GameEngineGame['stream']
  /** Fails the next starts. */
  failure: Error | undefined

  /**
   * @param runner - the fake executable.
   * @param workingDirectory - folder that a request's project is relative to.
   */
  constructor(private readonly runner: string, private readonly workingDirectory: string) {}

  offered(): boolean {
    return this.wanted
  }

  async holdsProject(directory: string): Promise<boolean> {
    return await access(join(directory, PROJECT_FILE)).then(() => true, () => false)
  }

  async open(_agent: unknown, request: GodotRunRequest): Promise<GameEngineGame> {
    if (this.failure !== undefined) throw this.failure
    this.opened.push(request)
    const dir = resolve(this.workingDirectory, request.project ?? '.')
    return {
      project: { dir, name: 'Fake world', mainScene: '/Game/Maps/Start' },
      ...request.scene === undefined ? {} : { scene: request.scene },
      ...request.width === undefined || request.height === undefined ? {} : { size: { width: request.width, height: request.height } },
      launch: engineLaunch(this.runner, dir, this.launch),
      ...this.stream === undefined ? {} : { stream: this.stream },
      startTimeoutMs: 10_000,
      stopGraceMs: 1000,
    }
  }

  async view(): Promise<GodotRuntimeView> {
    return this.current
  }

  latest(): GodotRuntimeView {
    return this.current
  }

  watch(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async install(): Promise<GodotRuntimeView> {
    this.publish(ENGINE_READY)
    return this.current
  }

  /**
   * Change the view and tell its watchers.
   * @param view - the new view.
   */
  publish(view: GodotRuntimeView): void {
    this.current = view
    for (const listener of [...this.listeners]) listener()
  }
}
