/**
 * Model-facing identity of the Blender MCP server: its name and the instructions that the client adds to the agent's
 * context, and the description that agents connected through WASD Engine's MCP server read.
 */

/**
 * Name of the Blender MCP server: the MCP manager key, the tool namespace (`mcp__wasd_blender__<tool>`), and the heading
 * of the instructions in the system prompt. The `wasd_` prefix keeps it apart from a `blender` server that a user configures.
 */
export const BLENDER_SERVER_NAME = 'wasd_blender'

/**
 * What the Blender tools do and add to the game, as WASD Engine's MCP server instructions list them for connected
 * agents: that the game's 3D models, the pieces of its levels included, come from here rather than from primitives built
 * in code.
 */
export const BLENDER_GAME_MCP_DESCRIPTION = 'Build .glb models from short Python scripts, with shapes, bevels, and baked '
  + 'textures that code-built primitives cannot match. Make every model the player sees here unless downloaded, level pieces included.'

/** How to use the Blender tools, at most 6100 characters. */
export const BLENDER_INSTRUCTIONS = `Blender runs headless: no window, viewport, or screenshot. Paths are absolute. Put .glb files in the game project, under the folder that holds project.godot, and scripts and .blend files in a folder with an empty .gdignore file, such as assets/blend/, so Godot imports only the .glb files.

Make models with build_models:
1. Write one Python script for each model, starting with \`from wasd_model import *\`. A script makes shapes, gives them materials, sets parts and empties, and ends. It does not unwrap, bake, export, save, or render.
2. Build in rounds: first the model most likely to go wrong, alone, then two or three models per call. Before each call, plan only its models; then write their scripts and call build_models with them and sheet set, such as <game project>/.wasdengine/sheets/props.png.
3. Read the measurements (judge colors by the baked hex, not a picture's light) and the pictures, and use what they show in later scripts. Put fixed scripts in the next call, and earlier .glb files in sheet_with.
4. Review the batch's sheet with graphics_review three times, fixing what each lists first and rebuilding those models.
Give each model the parts, empties, and size its line in the plan names; name a difference in your reply, not in the plan. Do not build a model step by step with execute_python or write your own helper library, bake, or render code.

Script rules: meters; -Y is the front (+Z in Godot), +Z is up, the ground is z=0; colors are linear (r, g, b) from 0 to 1 or '#rrggbb'; at is a shape's center, or the origin of a profile or outline; rot is degrees about X, Y, Z. A where function gets N x 3 arrays of positions in the model and of normals. Join the shapes that move together into one part, name it for the game, and set its pivot with part(): a prop's base, a leg's joint, a lid's hinge. Godot animates a model by rotating its named parts, so build a creature from parts that overlap at the joints, not a skeleton; realistic people come from the mpfb add-on in a session, with clips from universal-animation-library. empty() marks a point the game needs. A name ending in -colonly becomes only a collision shape in Godot; -col adds one. Faces of two shapes in one plane flicker and bake black: sink one into the other. Give name= to each material the game looks up; the others share one, named after the model. The import gives bpy, math, and np too. Scripts can import a shared style.py from their folder; options() changes only what it names.

wasd_model (shapes take mat=material):
- box(name, size, at, rot, bevel=None) cylinder(name, r, h, at, rot, r2=None, sides=16) sphere(name, r or (rx, ry, rz), at, rot, sides=16) rock(name, size, at, rot, seed): a rough stone.
- lathe(name, [(radius, z), ...], at, rot, sides=24, staves=0): spun about Z: up the outside and down the inside is a vessel, back to the start a ring or shell; staves makes boards.
- tube(name, points, radius or radii, sides=8) extrude(name, [(x, z), ...], depth, at, rot): an outline given depth along Y, centered on at.
- blob(name, [ball(at, r or (rx, ry, rz), hole=False), *limb(points, radii)], res=0.02): a smooth body of merging balls.
- blocks(name, (w, d, h), at, rot, rows=4, cols=3, sides=2, tile=False, holes=[(x0, z0, x1, z1)], mortar=None): coursed stones on the -Y and +Y faces (a wall), or with sides=4 on all four (a base, a pillar); holes are openings from the left bottom corner.
- planks(name, size, n=4, at, rot, along='x'): boards running along along; the thinnest other side is their thickness.
- scatter(name, on, piece, count, where=None, lean=0, toward=(0, 0, -1)): copies of piece (built upright anywhere, then used up) stood on the surface by its bottom: rivets, studs, pebbles.
- tufts(name, on, count, length, comb=(0, 1, -0.6), clump=4, where=None): fur, bristles, a mane, lying toward comb; join it to on. Each costs 9 triangles; tufts get at most half of tris.
- bevel(ob, width) smooth(ob, levels) shade(ob, angle) cut(ob, cutter) (uses cutter up) dent(ob, amount, size): bumps size m across, amount m deep. warp(ob, fn): fn maps points to new points.
- join(name, [obs]) copy(ob, name, move, mirror=None): mirror='x' reflects across x=0.
- material(kind, color=None, color2=None, scale=1, wear=0.3, dirt=0.5, rough=None, axis='z', name=None): kind is plain, stone, brick, mortar, wood, bark, iron, steel, brass, gold, leather, cloth, bone, fur, skin, meat, gel, or clay. color is the middle tone, or with color2 the dark and light tones; scale above 1 makes the pattern finer; wear marks edges, dirt creases; axis is the grain.
- pbr(folder, scale=1, tint=None, axis=None, name=None): a Poly Haven or ambientCG texture set.
- glow(kind, color, strength=5, name=None): 'embers' or 'flat', glowing in the game. eye(name, at, r, look, color, strength, mat_name='GlowEyes'): a glowing eyeball.
- flat(color, rough=0.5, metal=0, alpha=1, name='Flat'): its own material, untextured; alpha below 1 for glass and liquids.
- paint(ob, mat, where=None) tint(ob, color, where=None, amount=1): soot, a pale belly, moss; where='occluded' fills hollows. smoothstep(a, b, x) makes soft masks.
- part(ob, pivot, parent=None) empty(name, at, parent=None)
- options(density=512, tris=None, tile=None): pixels per meter; a triangle budget, shared by visible area (about 6,000 for a creature); a kit piece's repeat, 4 along x or (4, 4) on a grid.

The other tools work on a Blender session, for rigs, animation, and changes to a downloaded model or a .blend: new_scene and open_blend replace the scene, import_file adds to it, scene_info and object_info inspect it, execute_python changes it (wasd_model's finish(glb, blend) finishes an unrigged model), render_preview shows it, render uses a scene camera, python_api checks API names, undo returns to a checkpoint, and save_blend, export_gltf, and export_file write files (unsaved work is lost when Blender restarts). run_script runs other batch jobs in new Blender processes; edit_video cuts clips into a video. Sessions are few: when done, save, then call close_session. build_models takes no session or project.`
