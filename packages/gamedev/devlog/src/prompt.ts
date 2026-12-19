/**
 * What the agents read about the devlog: the Session's `devlog` system prompt section, and the MCP provider's
 * description and guide. Both ask for one short entry for each substantive change to the game, once it works, and for a
 * new game one entry when it first plays from start to end, none while it is built; and for one short video of each
 * change that shows on screen or in play, recorded once with `godot_record` while the agent has it, with no script,
 * scene, or cheat added to the game for it. Both leave out small tweaks, refactors, and setup, leave the devlog to the
 * agent that took the user's request rather than its helpers, and skip it when the user or the project's instructions
 * say not to keep one.
 * @module @deepseek-ai/dsh-devlog/src/prompt
 */

/** Name of the tool. */
export const TOOL_NAME = 'devlog_add'

/** Name of the Session's system prompt section. */
export const PROMPT_SECTION = 'devlog'

/** What the devlog is and what the tool does with an entry. */
const WHAT = 'Keep the game\'s devlog, from which the user makes devlogs later: devlog/DEVLOG.md in the project folder, where devlog_add '
  + 'puts each entry under the date it was added and files its videos and images beside it.'

/** Which changes get an entry: a new game gets one, once it plays, not one for each feature built on the way. */
const WHEN = 'After each substantive change to the game, once it works, add an entry with devlog_add: a new or changed mechanic, control, '
  + 'level, character, enemy, item, menu, HUD, art, animation, lighting, effect, sound, or music; a fix that players would notice; a '
  + 'performance gain; or a release. The parts of one feature make one entry, and separate features one entry each. A new game is one '
  + 'change: add one entry for it when the whole game first plays from start to end, and none while you build it.'

/** Which changes get none, and which agent adds the entries. */
const SKIP = 'Leave out what a devlog would not tell: small tweaks, refactors, setup, fixes of problems you caused earlier in the same task, '
  + 'and attempts you undid. When another agent gave you your task, leave the devlog to that agent.'

/** What an entry holds. */
const SHORT = 'Keep each entry short: a title of a few words that names the change, and two to six lines of details on what changed and why, '
  + 'with the specifics worth telling, such as how it plays, tuning values, the tools and assets used, and the problem it solved.'

/**
 * How a change that shows on screen gets its video, while the agent has `godot_record`: one recording of ordinary play
 * for each entry, taken once, whose events or code play the game, so the game gets no script, scene, or cheat for it.
 * @param paths - how the text names the video's path.
 * @returns the instruction.
 */
function record(paths: string): string {
  return 'Show each change that can be seen on screen or in play: once the game runs it, record 5 to 15 seconds of ordinary play with '
    + 'godot_record at max_width 1280, one recording for each entry, with events or code that show the change in action, such as the new '
    + `jump or the boss's attack, and pass the video's ${paths} in media. Take each recording once, and add no script, scene, or cheat to `
    + 'the game for it: godot_record takes the code that plays the game while it records. When recording fails, pass a screenshot that a '
    + 'Godot tool saved with save instead. Recordings have no sound, so name the sound and music files in details.'
}

/** How a change that shows on screen gets its picture without `godot_record`. */
const CAPTURE = 'Show each change that can be seen on screen or in play: when you can capture it, pass a video or screenshot of it in media.'

/** When the devlog is not kept. */
const OFF = 'Skip the devlog when the user or the project\'s instructions say not to keep one.'

/**
 * The Session's `devlog` system prompt section.
 * @param godot - whether the Session has `godot_record`, which records the videos.
 * @returns the section text.
 */
export function sessionPrompt(godot: boolean): string {
  const when = `${WHEN} Add it before you end your turn; when you keep a todo list, make the devlog its last item.`
  const steps = [when, SKIP, SHORT, godot ? record('path') : CAPTURE, OFF]
  return `# Devlog\n\n${WHAT}\n\n${steps.map(step => `- ${step}`).join('\n')}`
}

/**
 * What the plugin adds, as WASD Engine's MCP server instructions list it: one entry for a new game once it plays, not
 * one for each of its features, and one for each change after that. The instructions have to fit in the 4,096 characters
 * that Claude Code passes to its model, so this line stays short; the guide says the rest.
 */
export const MCP_DESCRIPTION = 'Log a new game once it plays and each later change, with a short video.'

/** The plugin's guide for connected agents, which name every file by absolute path. */
export const MCP_INSTRUCTIONS = `${WHAT} Pass project, the game project's folder as an absolute path. ${WHEN} ${SKIP} ${SHORT} `
  + `${record('absolute path')} ${OFF}`
