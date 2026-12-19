---
name: wasd-materials
description: WASD Materials 1.6.0 gives meshes procedural or textured surfaces, skin, hair, eyes, woven clothing, outlines, glass and glow. Load before dressing characters or scenery.
---

# WASD Materials 1.6.0

`res://addons/wasd_materials/` (CC0, written by WASD Engine; a global class, no plugin to enable). `WasdSurface`'s static functions return materials that draw the same on Forward+, Mobile, and in Web builds.

On MPFB humans, `WasdSurface.human(model)` shades named outfits. For other opaque cloth use `WasdSurface.garment(material)`, or pass `true` second for leather.

## Surfaces by name

```gdscript
var bricks := WasdSurface.make("bricks")
$Wall.material_override = bricks            # a MeshInstance3D
$Tower.material = bricks                    # a CSG shape
WasdSurface.paint($Level/Houses, bricks)    # every mesh and CSG shape under a node
```

| Kind | Names |
|---|---|
| Built | `concrete`, `plaster`, `asphalt`, `bricks`, `stone_blocks`, `tiles`, `planks`, `wood` |
| Metal | `metal` (steel; with a color any bare metal), `painted_metal` (paint with chips), `rust` |
| Ground | `rock`, `sand`, `dirt`, `grass`, `snow` |
| Made | `plastic`, `rubber`, `fabric` |
| Blocking out | `grid`: a line every meter, a stronger one every five |

One shader lays every pattern out in meters of the world, from three sides, so a brick is 24 by 7.5 cm on any wall, floor, or boulder, and generated or CSG geometry looks finished. Nothing is downloaded, and in a Web build a street of 24 houses in 11 surfaces runs at 60 fps. Make each material once and give it to every mesh of that surface.

Options, in a dictionary after the name:

- `color`: recolors the surface and keeps its character. `WasdSurface.make("metal", {"color": Color(1.0, 0.77, 0.34)})` is gold; `painted_metal` and `plastic` take any color.
- `size`: the pattern that many times larger. `roughness`: its own. `bump`: multiplies the relief.
- `with_object: true`: lays the pattern out in the object's own meters. Use it on everything that moves or turns, such as crates, doors, and vehicles, or the pattern stands still while the object slides through it.
- Any shader value by name: `piece` (a brick's or plank's length and height in meters), `gap`, `gap_color`, `wear` (0 to 1) and `wear_color`, `spots`, `specks`.

## From downloaded textures

```gdscript
var cobbles := WasdSurface.from_folder("res://assets/polyhaven/cobblestone_floor_02", {"size": 2.0})
```

Give it the folder that `polyhaven_download` or `ambientcg_download` filled. It tells the pictures apart by their names (color, OpenGL normal map, roughness, metal, ambient occlusion, or the packed `arm` picture) and lays them out from three sides like the surfaces above, with no UV map. `size` is the meters across one repeat, which the download's result gives ("2 × 2 m"). `uv: true` uses the mesh's own UV map instead; `with_object` as above. For the Web, download 1k jpg.

`WasdSurface.cutout("res://assets/ambientcg/LeafSet030", {"region": Rect2(0, 0, 0.5, 0.5)})` cuts out a folder that also has an opacity picture, such as an ambientCG atlas or decal, where that picture is light, on the mesh's UV map and from both sides: a quad becomes a leaf or a fence. `region`: one piece of an atlas, in shares of the picture; `shine_through` (0 to 1): light through leaves; `soft: true` blends instead, for stains and road lines on a quad 2 mm above a surface, under snow and decal marks.

`WasdSurface.from_picture(load("res://art/wall.png"), {"size": 1.5, "bump": 1.0})` makes a surface of one picture, such as a photograph or one from `image_generate`: its relief is worked out from the picture's light and dark.

Beside stylized models, a surface at real size is busier than all before it. Give a named one the models' block size as `piece`, `bump` 1 at most. Two or three times a download's `size` hardly calms it: pick one of large stones with dark joints and set its material's `normal_scale` to 0.4. Walls and floors from Blender in the models' materials fit best.

## Looks

- `WasdSurface.toon(Color(0.9, 0.45, 0.2), {"steps": 2, "outline": 2.0})`: light in flat steps with a rim and an outline in pixels. More options: `soft`, `rim`, `shine` (a hard highlight), `outline_color`, `picture` (a texture on the mesh's UV map). The outline opens at the corners of a mesh with hard edges, such as a plain box: set `outline` to 0 there or bevel the mesh.
- `WasdSurface.glass(Color(0.8, 0.9, 1.0), {"clear": 0.85, "roughness": 0.04})`: clear seen straight on, a mirror of the sky seen along it; a higher roughness frosts it.
- `WasdSurface.glow(Color(1.0, 0.7, 0.3), 4.0)`: a lamp's bulb, a screen, neon, lava. With an energy above 2 it gets a halo under WASD Look.

## Humans

A character from MPFB, like many .glb characters, comes into Godot with every material see-through and none made for a face: eyes, teeth, and hair show through the skin, lashes smear into a band, and teeth turn sky blue.

```gdscript
var human := preload("res://characters/human.glb").instantiate()
add_child(human)
WasdSurface.human(human)
```

puts that right and returns what it took each mesh for. A `WasdFace3D` of `wasd-face`, so also a `WasdCharacter3D`, calls it for a human that the `mpfb` guide's `wasd_mpfb` made; call it yourself for any other. It tells each surface by its material's or mesh's name, the rest by whether its picture has holes:

- **Skin** (`body`, `skin`): light wraps into the shade and turns warm there, for subsurface scattering, so a face's shaded side is neither black nor flat; it shines in patches and through pores; the picture's lines, such as wrinkles, are pressed in. It reads a glTF material's roughness and occlusion pictures, which `wasd_mpfb` makes for the head, and takes a normal map of no strength for the face's folds, as those humans bring them: a `WasdFace3D` presses them in as the face smiles and frowns.
- **Eyes** (`eye`): shaded under the lids and in their corners, wet, with one small catchlight as bright as the scene wherever the lights stand, and pink inner corners where one mesh holds both eyes.
- **Teeth and tongue** (`teeth`, `tongue`): they take little of the sun and none of the sky's color, and fall dark toward the back of the mouth.
- **Brows and lashes** (`brow`, `lash`): each lash thin and dark from any side, brows a soft band of hairs, and no shadow of their cards on the lids.
- **Hair** (`hair`): MPFB strand cards get two-sided coverage, highlights along the fibers and a shaded cap. Other hair keeps its original shading.
- Cloth with holes is cut out; everything else is made solid.

Keep `WASD_hair_fibers_*` material names, UVs and vertex colors for strand lighting. Include the MPFB export credit.

For a character of another make: `WasdSurface.skin(picture, {"relief": normal_map, "gloss": roughness_picture, "shade": occlusion_picture})`, `WasdSurface.eye(picture, 1.0, WasdSurface.eye_middles(mesh))`, `WasdSurface.mouth(picture)`, `WasdSurface.lashes(picture)` (brows: `lashes(picture, Color.WHITE, 0.5, 0.0)`), and `WasdSurface.hair(picture, tint)`. Hair thins out where the alpha of its vertices' color says so; `{"straight": 0.0}` drops its band of light, for curls, as `human()` does for hair named "curl".

## Pitfalls

- Use a ReflectionProbe indoors to keep metal from reflecting the sky.
- Bricks, tiles, and planks work best on flat surfaces. Use `rock` or `metal` for round ones.
- Keep glass panes separate to avoid sorting errors.
- On a GridMap set materials on the MeshLibrary meshes.
- `paint()` skips other WASD add-ons and their children. Paint `hero.model` directly.

## Check it

`godot_run`, then `godot_screenshot` near a wall with a character or a door in view: bricks and planks as large as the models' own and calmer than what stands before them, relief that shows where light rakes across. Run once with `web: true`.
