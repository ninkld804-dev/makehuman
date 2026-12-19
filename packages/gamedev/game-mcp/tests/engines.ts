/** Providers of game engines, as the shipped ones describe how a new game starts. */
import type { GameEngineProvider } from '../src/catalog.ts'
import type { GameMcpEngine } from '../src/provider.ts'

function provider(id: string, title: string, engine: GameMcpEngine): GameEngineProvider {
  return { id, title, description: `Make ${title} games.`, engine, tools: () => [], status: () => Promise.resolve({ state: 'ready' }) }
}

/** The engine for every game that no other is for. */
export const MAIN_ENGINE = provider('main', 'Main', {
  setup: 'write main.project, install the add-ons that fit',
  newProject: 'write its main.project before you install add-ons into it: version=4.',
  modelHint: 'The game\'s page credits the AI model that makes the game: pass model to main_run when you first run the game.',
  runTool: 'main_run',
  playTool: 'main_play',
})

/** An engine for the games that the user wants it for. */
export const OTHER_ENGINE = provider('other', 'Other', {
  when: 'the user asks for Other',
  setup: 'fill it with other_project',
  newProject: 'fill it with other_project, and write no main.project.',
  runTool: 'other_run',
  playTool: 'other_play',
})
