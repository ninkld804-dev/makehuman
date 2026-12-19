---
name: godot-web
description: Make a Godot game look right and run smoothly in browsers, where WASD Engine releases with a Web build play it with the Compatibility renderer (WebGL 2). Load for a requested browser target, Web export, or a problem reported in a browser or Web check.
---

# Godot games on the Web

WASD Engine releases are Windows and macOS builds that players install with the WASD Engine app; one with `web` true also plays in browsers, where Godot draws with the Compatibility renderer (WebGL 2) whatever renderer the project uses on desktop, and runs scripts and drawing on one thread. `game-look` has the order in which to build a 3D game's look with the add-ons that draw the same there.

## Choose the renderer

Use Forward+ for new desktop 3D games. For a Web-first project, put `renderer/rendering_method="gl_compatibility"` under `[rendering]` and `"GL Compatibility"` after the release in `config/features`. With either renderer, put `limits/opengl/max_renderable_lights=128` under `[rendering]` too. For optional Web builds keep the desktop renderer and test the fallback with `godot_run` and `web: true`.

## Write for the Compatibility renderer

- Shaders read `source_color` textures as sRGB values there, because Godot converts `ALBEDO` to linear after the shader runs; math that mixes such a sample with linear values, such as dividing it by a linear average, comes out too bright.
- Depth from `hint_depth_texture` maps to normalized device coordinates with `vec3(SCREEN_UV, depth) * 2.0 - 1.0` there, instead of Forward+'s `vec3(SCREEN_UV * 2.0 - 1.0, depth)`. A shader for both renderers branches with `#if CURRENT_RENDERER == RENDERER_COMPATIBILITY`.
- There is no RenderingDevice: `RenderingServer.get_rendering_device()` and `create_local_rendering_device()` return null, so compute shaders, RenderingDevice textures such as `Texture2DRD`, and `CompositorEffect`s do nothing or fail. Give such work a path that runs on the CPU or in ordinary shaders: cloth as `SoftBody3D` sheets on Jolt, such as the `wasd-cloth` add-on's, and particles with `GPUParticles3D` process shaders or `CPUParticles3D`.
- SSR, SSIL, SDFGI, VoxelGI, volumetric fog, FogVolume shaders, depth of field, Decal nodes, light projector textures, subsurface scattering, particle trails and sub-emitters, TAA, FSR, FXAA, SMAA, and `GPUParticles3D.emit_particle()` do nothing there, most of them without a warning, and a shader that reads `hint_normal_roughness_texture` does not compile. Give each particle effect its own one-shot `CPUParticles3D` or `GPUParticles3D` node and `restart()` it.
- Glow, depth and height fog, color adjustments, MSAA, and SSAO do draw there; SSAO only as thin contact shading in creases, glow only as a tight halo, and only while glow is on does anything brighter than white survive to the tone curve.
- Light adds up differently there. Each light that casts shadows is drawn as a picture of its own and added to the rest, which shows it brighter than its energy says, by day several times; a sky lights the scene too darkly, and at night not at all; and see-through layers blend as color values, so an added glow over a lit wall comes out too bright. The `wasd-look` add-on sets a scene's sky, sun, and lamps, and `wasd-light` its glows, so they show the same on every renderer.
- At most 32 omni and 32 spot lights shine in a frame there, or 128 of each with the setting above (set no higher); past that, whole views can go black: hide lamps far from the player, behind walls too. Each mesh takes at most 8: build floors and walls of pieces of 8 m or less.
- The `SOFT_VERY_LOW` shadow filter takes a single shadow sample there, so shadows look blocky without Forward+'s softening; use `SOFT_LOW` or better.

## Stand in for desktop-only effects

A game that keeps Forward+ on desktop switches to these stand-ins where `RenderingServer.get_current_rendering_method()` is `"gl_compatibility"`:

- Fog: the Environment's depth and height fog work. Fog that fills a place, such as mist in a valley, haze in a hall, or smoke in a room: the `wasd-light` add-on's fog bank.
- Light shafts, such as a lantern's beam or sun through a window, and dust in the air: the `wasd-light` add-on's shaft and dust.
- Glow: emission brighter than 1 with the Environment's glow gives a tight halo; a wide soft one round a lamp is the `wasd-light` add-on's halo.
- Edges: MSAA (`rendering/anti_aliasing/quality/msaa_3d`) works where TAA, FSR, FXAA, and SMAA do not.
- Ambient occlusion: bake broad occlusion into textures or vertex colors, for example in Blender.
- Reflections: a `ReflectionProbe` for rough and curved surfaces, and a planar mirror, such as the `mirror3d` add-on's, for flat shiny ones.
- Light through leaves or bars, which light projectors would give: the `wasd-light` add-on's shadow card.
- Marks on surfaces, such as bullet holes, scorch marks, and puddles, and blob shadows: flat meshes with a transparent material a few millimetres above the surface, such as the `wasd-decals` add-on's.
- Trails: a ribbon mesh that follows the object, such as the `trail-renderer` add-on's.
- Cloth: `SoftBody3D` sheets on Jolt.

Light, fog, and color values can look different in the two renderers: tune the browser's look from what `godot_run` with `web: true` and the Web check's screenshot show, never from the numbers alone.

## Keep the browser tab responsive and fast

- No frame may run for seconds, or the tab freezes and the browser offers to close it: build levels in chunks with `await get_tree().process_frame` between them, and show a progress screen while they build.
- Each new material, light setup, or particle effect compiles shaders the first time it is drawn, which stalls the frame; avoid showing many at once, for example at nightfall.
- Keep draw calls under about 1,500 per frame: merge static meshes, draw repeated objects with `MultiMeshInstance3D`, and give small distant objects visibility ranges.
- Players download the whole pack before the game starts: keep it under about 100 MB, with textures at 2048 px or less and music as Ogg Vorbis.
- Capture the mouse (`Input.MOUSE_MODE_CAPTURED`) only when the player clicks or presses a key, never in `_ready`: a browser refuses to lock the pointer without such a gesture and prints an error, which stops a release.
- Bind no game action to a Ctrl or Cmd chord: browsers keep Ctrl+W, Ctrl+T, Ctrl+N, and Ctrl+Shift+W for themselves, and Ctrl+W closes the game's tab.
- Keep `physics/common/physics_ticks_per_second` at 60 unless the game needs more, and `physics/common/max_physics_steps_per_frame` low, so a slow frame does not run many physics steps.

## Check the Web build

`wasd_export_web`, and `wasd_release_game` with `web` true, run a Web check: a browser opens the build, watches it start and run without input, and reports its start time, freezes, frame rate, draw calls, and the errors it printed, with findings that say what to fix and a screenshot. The export's result also names the project files that use what Web builds lack. While you build the game, fix what they report, look at the screenshot, and export again to check.

When the user asks to release, export, or share the game, do only that: release or export the game as it is and change none of its files in that turn. `wasd_release_game` with `web` true checks the Web build before it uploads anything and publishes nothing when the game does not start, crashes, stops answering, or prints errors in the browser. Then tell the user what the check found and change the game only when they ask; to publish the build as it is, which only the user decides, call it again with `check` set to false.
