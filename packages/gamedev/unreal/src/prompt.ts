/**
 * How agents make Unreal games with WASD Engine: the guide that the Session's own agent and connected agents share.
 * @module @deepseek-ai/dsh-unreal/src/prompt
 */

/** How to use the tools, in the order of the work. */
const GUIDE = `1. Start a new game with unreal_project: pick the template closest to it. Its level, character, camera, and input work at once, so change them instead of making your own.
2. Change levels, actors, Blueprints, materials, and UI with the editor: unreal_edit runs its own tools, which unreal_tools finds, and unreal_python runs Python with the unreal module, for loops and for what the tools lack. Both save what they changed. Never write .uasset or .umap files yourself: they are binary. Edit Config/*.ini and C++ files as text; the editor starts again with them by itself.
3. Bring in models, textures, and sounds you made or downloaded as .glb, .png, and .wav files, with unreal_python:
task = unreal.AssetImportTask(); task.filename = '/absolute/model.glb'; task.destination_path = '/Game/Models'; task.automated = True; task.save = True
unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task]); list(task.imported_object_paths)
4. Write the game's logic in Blueprints through unreal_edit. C++ needs an Unreal Engine that the user installed from Epic Games, with Xcode or Visual Studio, and unreal_project refuses cpp true without one: in a project made with cpp true, put classes under Source, and the next run or edit compiles them and reports the compiler's errors.
5. Test with unreal_play: it restarts the game when files changed, then plays your steps with keys, mouse, and code, and shows the shots. Test a whole feature per call and fix every error it reports. Its python sets properties by assignment, such as pc.show_mouse_cursor = True: set_editor_property counts as an edit in the editor and resets parts of a running object. unreal_run only starts the game.
Unreal measures in centimeters, with Z up and X forward; rotations are roll, pitch, yaw in degrees. The first start of a project takes minutes while shaders compile; later ones take seconds.
Unreal games cannot yet be shared or released on WASD Engine, use its add-ons or multiplayer servers, or be recorded: unreal_package makes an app on a Mac and a folder with an .exe on Windows.`

/**
 * The guide of the Session's own agent, for its system prompt.
 * @param version - the Unreal Engine release, `major.minor`.
 * @returns the section.
 */
export function unrealPrompt(version: string): string {
  return `# Unreal Engine
The unreal_* tools make, edit, run, and test Unreal Engine ${version} games: a folder with a .uproject file. Everything runs on the user's computer without a window, and the game plays in the Game tab, where the user watches and plays it.
${GUIDE}`
}

/**
 * The guide of connected agents, which name a project by its absolute path.
 * @param version - the Unreal Engine release, `major.minor`.
 * @returns the instructions.
 */
export function unrealInstructions(version: string): string {
  return `Make, edit, run, and test Unreal Engine ${version} games with the unreal_* tools. Everything runs on the user's computer without a window, and the game plays in the WASD Engine window, where the user watches and plays it. Pass project, the absolute path of the folder that holds the .uproject file, to your first call; later calls default to it. For a new game, get an empty folder from create_game_project, and write no project.godot into it.
${GUIDE}
Agents that work at the same time through one connection share a game unless each passes its own session name; they always share the project's editor, whose calls wait for each other.`
}
