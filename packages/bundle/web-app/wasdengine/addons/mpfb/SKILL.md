---
name: mpfb
description: Generate rigged humans, expressions and credited hairstyles in Blender with MPFB 2.0.18. Export Godot characters and crowds.
---

# MPFB 2.0.18 (MakeHuman) on Blender 5.3.1, headless

Run `import wasd_addons; wasd_addons.enable("mpfb")` with `mcp__wasd_blender__execute_python` first and again after worker state loss. It loads the MakeHuman assets and `wasd_mpfb`, survives `new_scene` and is safe to repeat. Set `result` to return values.

## A human

```python
import wasd_addons; wasd_addons.enable("mpfb")
import wasd_mpfb
body = wasd_mpfb.human("female", age=27, eyes="hazel", hair_color="brown")   # the base mesh; body.parent is the rig
wasd_mpfb.add_face(body)                                                     # shapes a game moves, and eye bones
result = wasd_mpfb.export(body, "/abs/path/project/models/anna.glb")
```

`human(gender, age, ethnicity, ...)` takes:

- `gender` `"female"` or `"male"`; `age` in years, 12 to 90; `ethnicity` `"caucasian"`, `"asian"`, or `"african"`, or shares such as `{"asian": 1, "caucasian": 1}`.
- `eyes`: `brown`, `dark`, `hazel`, `green`, `blue`, `gray`. `hair_color`: `black`, `dark`, `brown`, `auburn`, `red`, `blonde`, `gray`, `white`, or an sRGB color `(r, g, b)`.
- High-detail natural adults default to `scan="soft"` or `"defined"` (stubble). Both transfer depth and pigment from one scan.
- `hair` defaults to `cascade` or `crop`, except `african` keeps `afro01` or `short01`. Other grooms include `curls` and `plaits`. Use `False` for bald, `daisy`, `sweep` or `braided_bun` for cards. For CC0 set `scan=False` and `hair="long01"` or `"short02"`.
- `outfit`: clothes by name, such as `("male_worksuit01", "shoes02")`; `()` none. `lashes`: an asset's name or `False`. `brows`: left out, they are painted hair by hair for this face in its hair's color; `eyebrow001` to `eyebrow012` take MakeHuman's thinner pictures, `False` none. Names are in [references/asset-packs.md](references/asset-packs.md).
- Adults use `anatomy="natural"`. Specify `outfit` to retain its original dye. Use `anatomy="legacy"` for the old proportions.
- `looks` (0–1) shapes the face. `makeup` (0–1) colors lids, lips and cheeks.
- Use a different integer `seed` per person to vary frame, limb lengths and face. Zero gives the standard frame.
- `build` overrides MakeHuman controls from 0 to 1, e.g. `{"muscle": 0.7, "weight": 0.4, "height": 0.6}`.
- `detail="low"`: a human for a crowd or the distance on a 1,460-triangle proxy, without brows, lashes, or teeth (12,000 to 24,000 triangles dressed); its face is too coarse for a close view.

The default rig is `game_engine`. Grooms alone add 100k–260k triangles. Use them for close-ups.

The generator shapes lids, eyebrows, hairlines and lips and paints skin, eyes and teeth. Set `looks`, `makeup` and `seed` before generation to keep the textures aligned with the expression shapes.

## A face that moves

`add_face(body)` is the last step before the export. It seats the teeth where an opening mouth shows the upper teeth's edge, and gives the body 15 shape keys, and brows, lashes, teeth, and tongue those that move them: `blink_l`, `blink_r`, `mouth_open`, `mouth_narrow`, `mouth_wide` (an "ah", an "oo", an "ee" as speech shapes them), `smile` (lips together), `grin` (upper teeth), `sad`, `angry`, `surprised`, `afraid`, `disgusted`, `brows_up`, `brows_down`, `squint`. Each is made on this human's own face: the jaw turns about its hinge with the lower teeth and the tongue, and a smile lifts the cheeks and narrows the eyes. It also gives the skin a normal map of the face's folds at no strength, and a second UV map of where they lie: the skin of `wasd-materials` presses them in as the face smiles and frowns. `shapes=[...]` takes fewer. Each eye gets a bone under the head, `eye_l` and `eye_r` (55 bones). Add no modifier afterwards: an export drops the shape keys of a mesh that has one.

## Export

Call `add_face(body)` before `export(body, path)` for 2048 px skin and a denser head. WASD Character 1.3 animates the loose strands and garment folds. WASD Materials 1.6 shades the strands.

Use `texture_size=1024` for a lighter body mesh and maps. Strand counts stay fixed. A proxy defaults to 512 and never subdivides. Set `refine=False` for large maps on the original mesh or `refine=True` to subdivide with smaller textures. Exports report file size, triangles by mesh and bone count.

## In the game

Install `wasd-face` and `wasd-materials`, and for one that walks `universal-animation-library` and `wasd-character`. Once the project has imported the .glb, run that library's `retarget.gd` on it with `godot_script`: it knows this skeleton and names the eye bones `LeftEye` and `RightEye`, and without it the human gets no clips or feet. Then a `WasdCharacter3D` with the .glb as its model, or `WasdFace3D.add_to(model)`, gives the human its face, which WASD Materials dress: skin, eyes, brows, lashes, a hairline. Without those two add-ons the face is not fit to be seen up close: a stock material smears the lashes into a band over each eye.

```gdscript
var hero := WasdCharacter3D.new()
hero.add_child(preload("res://models/anna.glb").instantiate())
add_child(hero)
hero.face.look_target = player_camera
hero.face.feel("smile")
```

A sun to the side of a face shapes it, and a sun overhead blacks out its eyes. Of the `wasd-look` add-on's looks, `golden_hour`, `overcast`, and `studio` flatter a face, and `noon` is the hardest on it. Frame a face from a meter or more with a `fov` of 20 to 30: a wide lens up close swells the nose.

## Check it

- In Blender: `render_preview(objects=["Human.rig"], view="front")`.
- In the game: `godot_screenshot` of the face from 1 m, at rest and after `face.feel("grin")` and `face.mouth = 0.6`. Eyes look at the target, teeth are ivory, and no band lies over the lids. Then `graphics_review` it.

## MPFB's own services

For what `human()` does not offer, use MPFB's Python services (never `bpy.ops.mpfb.*`, which read UI panels):

```python
from bl_ext.wasd.mpfb.services import HumanService, TargetService, RigService
```

- `HumanService.add_mhclo_asset(os.path.join(wasd_addons.assets("mpfb"), "clothes/fedora01/fedora01.mhclo"), body, asset_type="Clothes", subdiv_levels=0)` adds a part to a body that has its rig; do it before `add_face`.
- `TargetService.get_default_macro_info_dict()`, `HumanService.create_human(macro_detail_dict=macro)`, and `HumanService.add_builtin_rig(body, "game_engine")` (also `mixamo`, `default`, `rigify.human`, which `human()` refuses) build a bare human with MakeHuman's own plain face; `wasd_mpfb.add_face` and `export` take it too, and in Godot `WasdSurface.human(model)` dresses it.
- Pose `Human.rig`'s bones directly (`rig.pose.bones["upperarm_l"].rotation_euler`, `keyframe_insert`; `export` writes its action and unmuted one-strip NLA tracks as clips), or `rigify`'s guide for controls.

## Pitfalls

- Include the returned `credit` from GLB `asset.copyright` and list edits. Scan CC BY 3.0. Distribute adapted strand grooms under CC BY-SA 4.0. Cards CC BY 2.5 SE. See [credits](portraits/CREDITS.md).
- The base mesh, targets and system cuts are CC0. The add-on's GPL code stays in Blender.
- Extra humans start at the origin. Export each separately.
- `human()` bakes the shape, disabling MPFB sliders.
