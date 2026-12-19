---
name: wasd-look
description: WASD Look 1.5.1 lights 3D scenes. Use for landscape generation, terrain materials, camera composition, shot review, lighting, probes and baking.
---

# WASD Look 1.5.1

New WASD games install this pack on first play when allowed. The WasdVisuals autoload lights the main viewport once it has a 3D camera. An authored environment, camera environment or directional light takes precedence. To control time or use a custom sky, add one WasdLook3D as below. It owns the environment, sun and bounce light.

## Automatic lighting

Press F8 to compare styles and quality in play. Save the choice in project.godot under `[wasd]`. Set `visuals/style="natural"` or choose cinematic, golden_hour, stylized, cozy, horror or retro. Set `visuals/quality="auto"` for High on desktop Forward+ and Standard elsewhere. High adds TAA and SDFGI. Standard uses 2× MSAA. Use `"standard"` for a slower device and `visuals/ssr=true` for screen reflections on High. Disable individual features with `visuals/gi=false`, `visuals/probes=false`, `visuals/materials=false` or `visuals/menu=false`. Set `visuals/enabled=false` for 2D or manual lighting.

The first camera gets one local probe. For rooms, put up to eight Marker3D nodes in group `wasd_reflection` with Vector3 metadata `probe_size` in meters. Authored probes win. For StandardMaterial3D with a file albedo like `rock_diff_1k.jpg`, place matching _nor_gl, _rough, _metal and _ao maps beside it. The helper fills empty slots on instances. Use group `wasd_manual_material` to opt a mesh out. Call `WasdVisuals.refresh()` after changing camera overrides or rebuilding the level.

## Outdoor scenes

Read [Landscape generation](references/landscape.md) to create terrain, faulted ridges, trails, branching junipers and weathered stone with `WasdLandscape3D`, texture them with `WasdOutdoorMaterials`, use fill_lake() for WASD Water reflections and choose a clear opening view. Natural and Cinematic estimate distance from terrain bounds or `skyline_metres` on a node in group `wasd_landscape`. Set `visuals/adaptive=false` to keep fixed lighting. Supply optional roughness maps. Tune understory density. On Forward+ High, adjust valley_mist and cloud_shadows. Web uses distance fog without FogVolume or the layered sky. For a rendered check use `return await WasdShotReview.capture(root.get_camera_3d())` in a godot_play code step and inspect the shot.

## Polish Lighting

On a finished static level run `godot_script` with script `res://addons/wasd_look/bake.gd` and args `["res://level.tscn", "res://polished.scn", "0.18"]`. The CPU baker unwraps static triangle meshes owned directly by the level, traces sky and one diffuse sun bounce, and writes a new scene with an embedded lightmap. It skips skins and group `wasd_dynamic`. Increase meters per texel if the atlas exceeds 2048. Look for POLISHED and play the new scene before changing the main scene. Rebuild from the source after changing geometry or sun. Use live GI for procedural terrain, moving suns and dynamic worlds.

## Add it

```gdscript
var look := WasdLook3D.new()
look.look = "golden_hour"
add_child(look)
```

In a `.tscn`: a `WorldEnvironment` node with the script `res://addons/wasd_look/look_3d.gd` and `look = "golden_hour"`. Delete the scene's other `WorldEnvironment` and its sun: a scene shows one environment, and a second `DirectionalLight3D` is a second sun.

## Looks

| Look | What it gives |
|---|---|
| `noon` | A clear day, sun high, a few clouds |
| `golden_hour` | Low warm sun, long shadows, orange horizon |
| `sunset` | Sun on the horizon, red light, purple sky behind |
| `overcast` | Gray sky, soft light, faint shadows |
| `dawn_mist` | Pale low sun, mist on the ground |
| `night` | Moon, stars, blue light, bright enough to play in |
| `desert` | Hard sun, dusty horizon, warm bounce |
| `snow` | Cold clear sky, blue shadows |
| `studio` | Even backdrop, key light, strong fill: one model, a menu scene |
| `interior` | No sun, too dim to play in: a room that its lamps light |

`look.fade_to("night", 3.0)` moves everything to another look and returns the `Tween`; setting `look` or `hour`, or another fade, stops it where it is, and its `finished` comes right after. `look.set_values({"sky_top": Color(0.3, 0.2, 0.5), "fog": 0.01})` changes single values of the look that shows; `WasdLookPresets.BASE` in `look_presets.gd` names them all.

## Adjust

Setting `look` also sets the sun's place and `clouds`; change them after it.

- `sun_azimuth`: compass direction the sun shines from, in degrees (0 from -Z, 90 from +X). `sun_elevation`: degrees above the horizon; under 5 the light fades, at 0 it is out. Put the sun beside or behind what the camera looks at, so shadows show its shape.
- `clouds` 0 to 1; `cloud_drift` (1 a light wind, 0 still) and `cloud_heading`.
- `sun_strength`, `ambient_strength`, `fog_strength`, `exposure`: multiply the look's values; 1 keeps them. Dark shadows outdoors: raise `ambient_strength`. Everything too dark or bright: `exposure`.
- `view_distance`: meters at which the world has faded into the sky. Set it to where the terrain or level ends (and the camera's `far` beyond it), or the world's edge shows as a line against the sky.
- Match distant geometry to `look.get_horizon_color()` after the `applied` signal.
- Use `overcast` from 0 to 1 for cloud cover, `added_fog` for denser fog.
- For an authored rig set `shadows` and `quality`. Choose Fast (0), Balanced (1), Best (2), or 3 to keep the viewport settings.

## A day that runs

```gdscript
look.night_changed.connect(func(is_night: bool) -> void: street_lamps.visible = is_night)
look.hour = 8.0          # 0 to 24; -1 (default) is no clock
look.day_minutes = 12.0  # a whole day in 12 minutes; 0 holds the hour
```

Sunrise is at 6, sunset at 18. Set `day_peak_elevation` and `day_peak_azimuth` to position the midday sun.

## A photographed sky

Set a panorama after the look. Use a sky HDRI from Poly Haven or ambientCG.

```gdscript
look.look = "golden_hour"                      # the look nearest the picture: it gives the sun's color, fog, exposure
look.panorama = load("res://skies/kloppenheim_06_2k.hdr")
look.find_sun_in_panorama()                    # the sun takes the place of the picture's brightest spot
```

Use manual sun angles when the sky has no bright spot.

## Lamps

Color scales a light as `light_energy` does: keep the largest channel at 1. An `OmniLight3D` fades to nothing at `omni_range`. Lights without shadows need nothing: set energy as usual. A light that casts shadows goes through the node:

```gdscript
look.set_shadowed_light($Lamp, 3.0, Color(1.0, 0.8, 0.6))   # node, energy, color
```

## What the node owns

The node rewrites its sky, AgX tone mapping, exposure, glow, fog, color adjustments and sun when a property changes. Use the node’s setters.


## Pitfalls

- A black or burnt-out picture after adding the node: another `WorldEnvironment` or sun is still in the scene, or a material is unshaded; after adding lamps, too many lights (see `wasd-light`'s Pitfalls).
- Indoors under an outdoor look the sky's light comes through the ceiling: use `interior` and lamps.

## Check it

`godot_run`, then `godot_screenshot` facing the sun's side and away from it: lit and shaded sides differ clearly, shadows are neither black nor gone, and the far ground meets the sky without a line. Run once with `web: true`: the picture matches the desktop one.
