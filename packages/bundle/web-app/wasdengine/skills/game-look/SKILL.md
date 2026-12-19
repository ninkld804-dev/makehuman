---
name: game-look
description: Make a 3D Godot game look finished. Plan and check the lighting, materials, scenery, characters, motion and UI.
---

# The look of a 3D game

Use one art direction. Install the packs you need through `game_addons` and read their guides.

## 1. Write the look down first

Five lines in the design document, before any scene:

- Kind: a row of the table below.
- Light: one look of `wasd-look`, and the weather, if any.
- Palette: a main color for the world, a second for shade and distance, and one accent kept for what the player must notice, such as pickups, enemies, the goal, and the one button a screen is about.
- References: two or three pictures from `reference_search`, kept with `reference_save`, and what you take from each.
- Screen look: one look of `wasd-post`, or none.

| Game | Light (`wasd-look`) | Surfaces (`wasd-materials`) | Screen (`wasd-post`) | Interface (`wasd-ui`) |
|---|---|---|---|---|
| Realistic | `golden_hour`, `overcast` | by name, Poly Haven and ambientCG folders | `cinematic` | `clean` |
| Stylized | `noon`, `golden_hour` | by name with `color` | `vivid` | `playful` |
| Toon | `noon` | `toon()` | `comic` or none | `playful` |
| Low-poly | `noon`, `sunset` | plain colors | `miniature` or none | `light` |
| Horror | `night`, `dawn_mist`, `interior` | by name with `wear` | `horror` | `clean`, a red accent |
| Sci-fi | `interior`, `night` | `metal`, `painted_metal`, `glow()` | `cold` | `scifi` |
| Fantasy | `golden_hour`, `dawn_mist` | `stone_blocks`, `planks`, `wood` | `warm` | `fantasy` |
| Retro | `noon` | plain colors | `retro` or `crt` | `pixel` |

Keep characters, textures, lighting and UI in the same style.

For mountain lakes or woodland trails, start with WasdLandscape3D and wasd-water. Read the wasd-look landscape guide. Vary the seed, relief, ruggedness, ground_cover and understory. On High, tune valley_mist and cloud_shadows. Check the trail in sun and shade. Use land.fill_lake(water) for perspective reflections on desktop. Use texture maps with WasdOutdoorMaterials. Frame the path and peak with land.compose() and avoid obstacles with land.camera_position(). For other layouts use WasdComposition.choose().

## 2. Light: `wasd-look`

Start desktop 3D games on Forward+. New WASD games with wasd-look enabled light unlit scenes on first play. Set `visuals/style="cinematic"` or `"natural"` under `[wasd]`. F8 compares styles and quality. An authored environment or sun takes precedence. For a custom sky, clock or dim room, use one WasdLook3D. For manual control use `visuals/enabled=false`. Check a static level’s lightmap bake before switching scenes. Side or backlight the subject. Set view_distance at the level edge. Indoors use interior, WasdHalo3D from wasd-light per lamp, floors and walls above #464646, and white lamps of energy 2 and omni_range 8, at most 4 m up, 8 m apart and 4 m from walls.

## 3. Surfaces: `wasd-materials`

Give every mesh a surface before adding more meshes. `WasdSurface.make("bricks")` and its kin need no textures or UV maps and lay their patterns out in meters; `WasdSurface.from_folder()` does the same for a texture that `polyhaven_download` or `ambientcg_download` saved. Models from Blender keep their own materials; bake those that Godot shows white with `wasd-bake-blender`. `wasd-face` gives an MPFB human its skin, eyes, and hair; call `WasdSurface.human()` on any other human.

Walls and floors are the backdrop: blocks and boards as large as the models', less contrast and relief than the characters and items before them. Beside Blender models, make them in Blender too, two or three versions of each piece in the models' materials.

## 4. Fill the world

- Ground: `lite-terrain` for a landscape, `ant-landscape` for one modelled in Blender; `road-generator` for roads; `simple-dungeons` for rooms and corridors.
- Cover: `simple-grass-textured` for grass, `protonscatter` for rocks, plants, and props, `sapling-tree-gen` for trees, Poly Haven models for the rest. `lite-terrain` grows its own grass and has colliders only near moving bodies: place props and trees on it at its `terrain_height_at()`.
- Water: `wasd-water`, with the preset of the game's kind (`toon`, `low_poly`, `retro` beside `lake` and `ocean`).

Frame the route with large shapes like hills and buildings. Add trees, rocks and furniture, then small details like grass and pebbles. Break up large plain surfaces.

## 5. Characters

Use `mpfb` at native scale, one seed per adult. Call add_face before export. Retarget with `universal-animation-library`. Install `wasd-character`, `wasd-materials` and `wasd-face`. For custom motion use external_motion and drive_motion(). Check posture, fit and gait in profile. Use `wasd-crowd` for crowds, `sofluffy` for fur and WasdBlobShadow3D from `wasd-decals` for contact shadows.

## 6. Motion

Keep two or three things moving per view. Use shared wind from wasd-weather, flags and ropes from wasd-cloth, dust and flickering lamps from wasd-light, smoke from wasd-fx, flocks from wasd-crowd or water.

## 7. Feedback

Every hit, shot, landing, pickup, and death answers at once, in three ways: an effect (`WasdFx.play("impact", at)`, `WasdFx.flash(enemy)`), a mark that stays (`wasd-decals`: bullet holes, scorch, footprints), and a movement of the camera (`shaker`). Add the sounds, all in one `elevenlabs_sound_effect` call.

## 8. Interface

`wasd-ui` with the row's look and the palette's accent (`WasdUi.look`, `WasdUi.accent`) builds the HUD and the title, pause, settings, and end screens in that look's own typefaces and icons; `game-ui` has what to show and where. `wasd-loading` changes scenes behind a loading screen and compiles shaders before the player sees them stall. `controller-icons` shows the button to press for the device in the player's hands.

## 9. One screen look, last: `wasd-post`

The `WasdPost` ties a finished picture together but cannot make a badly lit scene readable: for that, go back to step 2. Lower `amount` when the look shows before the game does.

## Check

1. Run `godot_play` at spawn, on the route and facing the scene's focal point. Pair each shot with a code step `return await WasdShotReview.capture(root.get_camera_3d())` with WASD Look 1.2 or later. Pass key subject positions as the second argument to test framing. Check Web separately when requested.
2. Look for anything left as the engine made it, for walls busier than what stands before them, and for the level's edge against the sky.
3. Read the shot without colors: the player, the way on, and the goal must stand out by brightness alone, and no floor the player fights on reads black.
4. Hold it beside the references of step 1 and name the largest difference; fix that one first. Repeat the same positions and compare the shots and measurements after each change. Keep the better result. Report unresolved defects. A clean numeric report alone cannot establish visual quality.
5. `graphics_review` three times for each batch you made, acting on each before the next, and once for the running game.
6. `godot_performance` checks the frame budget on the target device.

## When it looks wrong

| It looks | Change |
|---|---|
| Flat | the sun to the side and lower; a darker second color in the shade; fog that fades the distance |
| Empty | step 4's middle and small sizes; step 6 |
| Washed out | `exposure` and `ambient_strength` of the look, not the screen look |
| Too dark | step 2, then `exposure` |
| Noisy | calmer walls and floors; fewer colors; keep the accent for what matters; larger plain areas beside the detailed ones |
| Like plastic | rougher surfaces, `wear`, and marks where things are used |
| Unlike its references | the look and the palette before any detail |
