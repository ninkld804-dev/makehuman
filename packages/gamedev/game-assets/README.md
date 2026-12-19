---
description: "Assets for the agent: the asset_search, asset_sheet, and asset_view tools of every Session and of WASD Engine's MCP server, which list the game project's 2D art and 3D models, draw many of its images on one numbered picture, and have the WASD Engine window draw one asset as the Assets tab shows it, with the details needed to edit it."
kind: "package-reference"
---

# @deepseek-ai/dsh-game-assets

English | [中文](README.zh.md)

## Summary

The asset tools let the agent see the game project's art as the user sees it in the Assets tab. `asset_search` lists the project's images and models by folder. `asset_sheet` draws many images on one numbered picture without a window and saves it. `asset_view` has the WASD Engine window draw one asset with the tab's viewer and reports what it measured: a model from any side, as clay or wireframe, with its skeleton and poses across a clip; an image with its transparency, colors, and animation frames. `show` opens the asset in the Assets tab. Connected agents get them too.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Default composition

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `game-assets` into every Web and Desktop profile, after the Assets tab's row `ui-game-assets`, whose browser half draws the pictures:

```yaml
- id: game-assets
  name: '@deepseek-ai/dsh-game-assets'
```

The plugin needs the `tools` and `workingDirectory` services. With the `attachments` and `llm` services it hands the drawn images to a Session whose model accepts images, with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) it offers its tools to connected agents, and with the `connection` and `fs` services it serves the [project file route](#reading-a-projects-files) that the Assets tab reads through. A profile patch entry `- id: game-assets` with `disabled: true` removes the tools and the route.

| Field | Default | Meaning |
|---|---|---|
| `renderTimeoutMs` | `120000` | Time limit of one `asset_view` call, which waits for the window to read and draw the asset |
| `imageEdge` | `512` | Longest edge in pixels of the returned image when the call names no `size`; each image stays in the agent's context, so the default suits many looks, and a call asks for a larger `size` to see fine detail |
| `maxImageEdge` | `1568` | Largest `size` a call may ask for, and the longest side of a sheet |
| `maxImagePixels` | `1150000` | Largest area in pixels of one returned image or sheet, the bound of the image-capable models |
| `maxPreviewBytes` | `268435456` | Largest file the window reads to draw it, and the project file route serves, 256 MiB |
| `maxFolders` | `2000` | Folders one project walk lists, the project folder included |
| `maxAssets` | `5000` | Assets one project walk collects |
| `maxSheetImages` | `64` | Most images one `asset_sheet` call draws; of more, it draws the first and says how many the paths hold |
| `sheetEnlargeEdge` | `256` | Side in pixels toward which `asset_sheet` enlarges smaller images by whole multiples without smoothing, so small pixel art shows its pixels without filling the picture; larger images are never enlarged |

### The tools

| Tool | What it does |
|---|---|
| `asset_search` | Lists the project's images (PNG, JPEG, WebP, GIF, BMP, SVG, AVIF, ICO, TGA, HDR, EXR) and models (glTF and GLB, OBJ, FBX, DAE, STL, PLY, VOX, and Blender files) with their kind, format, and size, and the folders with how many images and models each holds. `query` keeps the assets whose name or path contains it, best match first, and otherwise those whose path holds its letters in order; `kind` (`2d` or `3d`) and `folder` narrow the list; `limit` (1 to 200, default 50) and `offset` page it. The walk skips hidden folders and `node_modules` like the Assets tab, and follows a link only where its real path stays inside the project |
| `asset_sheet` | Draws the images and folders in `paths` on one numbered picture on the Host, saves it as a new file, and returns it. See below |
| `asset_view` | Draws the asset at `path`, relative to the project folder or absolute inside it, and reports its details. See below |

`asset_view` draws a model in the `views` it names, each a tile of one picture: `iso` from the front right and above in perspective, and `front`, `back`, `right`, `left`, `top`, and `bottom` straight at one side without perspective (front at the +Z side, right from +X, top down from +Y), so proportions can be measured. `shading` is `material` (the default), `solid` clay, or `wireframe`; `skeleton` draws the bones over the model. With `animation`, a clip's name, it draws `frames` poses across the clip (6 by default, at most 16) from the first view, or, with `time`, the views at that second. A Blender file draws the model of the same name exported from it, nearest first, as the Assets tab does; without one the call fails and suggests a GLB export or Blender's `render_preview`. The picture is a JPEG.

`asset_view` draws an image on a checkerboard that shows its transparency, at the largest whole scale that fits `size` for small pixel art and smoothly scaled below its actual size; `region` draws one rectangle of it to see details up close. `grid` reads the image as a sprite sheet of `columns` × `rows` (and `count`) frames: the picture shows the grid with each cell's number, and the details list it as the animation `grid`. With `animation`, the name of one of the image's animations, it draws the animation's frames in order, each labeled with its index and duration, every frame up to 16 or `frames` of them; `fps` sets the speed of a grid or of numbered images. The picture is a PNG, so pixels stay exact. An image whose header states more pixels than the window decodes, the Assets tab's `maxDecodedPixels` (8192 × 8192 by default), fails with `ASSET_TOO_LARGE` before it is decoded.

The details of a model name its format and file size, its size and bounds, its triangles, vertices, meshes, and nodes, each material with its type, color, metalness, roughness, flags, and textures by slot, the textures with their sizes, the bones as a tree, each clip with its length, tracks, and animated bones, the morph targets of each mesh, and the files it names that are missing. The details of an image name its format, file size, size in pixels, transparency (none, cutout, or translucent), number of colors up to 256, and its 2D animations: its own frames (animated GIF, WebP, or PNG), numbered images beside it (`walk_01.png`, `walk_02.png`, …), the SpriteFrames animations and Sprite2D frame grids of the Godot scenes and resources that use it, the frames and tags of a sprite sheet JSON file of the same name (Aseprite or TexturePacker), and the call's grid, each with its frame count, speed, and length. The details list at most 64 clips or 2D animations, 32 meshes with morph targets, and 64 targets of each, and count all of them, so the text says how many more there are. Unless the call passes `details: true`, the text of a model is a summary, so repeated looks at a model with a large skeleton stay short: its format, file size, size, triangles, and meshes; up to eight material names and the clips with their lengths, each list followed by how many more there are; and the textures, bones (with the root bone's name), and morph targets counted. The text of an image lists its first eight animations. The result keeps the full details as JSON either way. The viewer draws a model's own materials and the clips stored in it, which a game may replace with its own shaders, materials, and animation; the description points to `godot_view`, which draws a model inside the running game.

A Session whose model does not accept images gets the details alone, and the window draws nothing. `show` emits the `game-assets/reveal` event, so the windows that may read the Session open it, if it is not on screen, and its Assets tab with the asset selected, the call's `grid` over an image, and `animation` playing when the call names one. A teammate or subagent shows the asset in the Session of the agent that leads its subagent tree, the Session the user watches, and in its own Session when that lead is gone.

`asset_view` reads only files whose real path lies inside the project folder: a path through a link that leads out of it fails with `ASSET_OUTSIDE_PROJECT`, as does a path outside it, and the window loads none of the files a model names whose real path leads out of the folder it reads.

Several agents can look at different assets at the same time: a model's parallel calls, the teammates of an agent team, subagents, and agents connected through the MCP server. Each call reads and draws in the calling agent's own Session and gets its own pictures and details, and the window draws up to three at once ([`ui-game-assets`](../ui-game-assets/README.md#for-the-agent)), a heavy model alone, by what the Host counted it to cost. An agent whose working directory the Host moved into a folder below the project, such as a worktree there, names assets from that folder, and the window reads them from the project folder the Session's header records; the files the result names, such as a Godot resource that animates an image, and a window's failures come back from the agent's own folder.

`asset_sheet` draws on the Host, so it needs no window. `paths`, relative to the project folder or absolute inside it, names images and folders: a folder adds its PNG, JPEG, WebP, and GIF files and those of its folders in name order, skipping hidden folders and `node_modules` like `asset_search` and following a link only where its real path stays inside the project folder, and each image counts once. The sheet draws the first `maxSheetImages` of them, and when the paths hold more, the result says how many and to pass the rest in another call. When folders below the paths cannot be read, the result says how many, since their images are not on the picture, and a folder that the call names and that cannot be read fails with `ASSET_UNREADABLE`. Each image is drawn upright, its first frame only, in a cell numbered from 1 over a gray checkerboard or the `color` the call names (`#rrggbb`). The cells are as large as `maxImageEdge` and `maxImagePixels` allow, at most the largest image's size, or its largest whole multiple within `sheetEnlargeEdge` when it is smaller, and smaller still when that would enlarge another image of the set past its own largest whole multiple within that side; images are enlarged only by whole multiples without smoothing, so an image longer than half of `sheetEnlargeEdge` is never enlarged. The cells take the images' shape when all share one and are square otherwise. `small`, from 16 to 128 pixels, draws each image again in a square of that size under the cells, as the game shows it, also when the cells are smaller than the squares. An image the Host cannot read, such as a TGA file, keeps its number and an empty cell, and the text says why; the call fails with `ASSET_FORMAT` when no image can be drawn, and with `ASSET_TOO_LARGE` when the cells do not fit on one picture.

A sheet is always a new file. `sheet` names a `.jpg` or `.png` file relative to the project folder, and anything at that path, a file, folder, or link, fails the call with `ASSET_EXISTS`. Without it the sheet is a JPEG named after the deepest folder that holds all the images and numbered, such as `icons-1.jpg`, in the `.wasdengine/sheets` folder of the nearest Godot project from that folder up, or of the project folder; the call writes the folder's `.gdignore` and `.gitignore` unless it holds them, so Godot imports none of the sheets and git lists none. A folder is made only where its nearest existing folder lies inside the project by its real path. The result names the saved file and its size and each numbered image with its size and transparency, and the picture comes as an image, as `asset_view`'s do; a Session whose model does not accept images gets the text alone. Because the call writes a file, it runs alone, so a later call of the same turn, such as `graphics_review`, finds the file.

Agents connected through WASD Engine's MCP server reach the tools under the provider `asset`. All three take `project`, the absolute path of the game project's folder, and run in the connected agent's own Session of the registered game project that holds it, which the server creates on first use and every agent of the same product shares, such as Claude Code's subagents; asset paths and `folder` are relative to `project`. `asset_search` and `asset_view` are marked read-only, while `asset_sheet`, which writes its file, is not, so a client runs it in order with the calls around it; `asset_view` keeps its `renderTimeoutMs`, and the drawn pictures arrive as image bytes after the result's text. `search_game_tools` reports the provider ready, adding while no WASD Engine window is open that `asset_view` fails until the user opens one and that `asset_search` and `asset_sheet` work without it.

### Reading a project's files

The Assets tab and the pictures it draws for agents read every file through `GET /api/game-assets.file?root=<folder>&path=<file>`, an exact Connection route that only owner Peers reach; the plugin registers it while the `connection` and `fs` services exist. `root` is the absolute project folder and `path` the file, relative to it or absolute. The route resolves both through the composed filesystem to their real paths, following every link, and answers 403 with the code `outside-project` for a file whose real path lies outside the folder's, so a link inside the project leads no read out of it. It answers 404 for no file, 403 `not-a-file` for a folder, 400 for a malformed request, and 413 `too-large` with the cap for a file larger than `max`, at most `maxPreviewBytes`, before it reads it; `length` reads only the file's first bytes, and `HEAD` answers with the size alone. Each refusal is JSON with `code` and `message`. The file streams in 4 MiB windows with its version in `X-Asset-Version` and its size in `X-Asset-Size`, `Cache-Control: private, no-store`, and a sandboxing Content-Security-Policy; a file whose version changes while it streams ends the response with an error.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`asset_search` walks the project folder on the Host. `asset_view` resolves the path and its format on the Host, finds a Blender file's export with the same walk, and then emits the scoped waterfall `game-assets/render` with the calling Agent, the call's cancellation, and the JSON request: the workspace path, the kind, the options, whether to draw images, the byte and area bounds, and the most entries of each list of the answer's details with the longest name, the longest caption, and the largest image or frame size in pixels (`ANSWER_LIMITS` in [`src/result.ts`](src/result.ts)), to which the window fits its answer. [`api-remotes`](../../api/remotes/README.md) forwards it to the owner windows that may read the Session; the first answer wins, and a window that cannot help, such as one without WebGL for a model, delegates with `next()`. The Assets tab's browser half answers it ([`ui-game-assets`](../ui-game-assets/README.md)): it reads the file through the project file route, measures it, and draws the pictures off screen with the tab's three.js viewer. The request names the folder the window reads inside, `root`: the folder in the Session's header, against which the window resolves the Session's paths, when it holds the calling agent's project folder, and the project folder otherwise; the asset is named relative to it. The Host first checks the asset's real path against the project folder's.

The request carries what the draw costs as the Host counts it ([`src/model-cost.ts`](src/model-cost.ts)), which the window's queue weighs: the file's size, and for a model the files it names that load with it and the memory its loader allocates beyond its files as they state it. The files are found as the window finds them: a glTF or GLB model's buffers and images, from the description as the window's loader reads it, a GLB file's last JSON chunk wherever it lies, read without the file's other chunks, and a `.gltf` file's text of any size; an OBJ file's first material library and its textures, found by reading the file a megabyte at a time; a Collada file's images; and an FBX file's images in files of their own. A name resolves as the window resolves it, and a file counts only when its real path lies inside the folder the window reads; web addresses, other URLs, and names that lead out of the folder count nothing. The memory is that of each texture decoded, from the pixels its PNG, JPEG, GIF, WebP, BMP, or TGA header states, an FBX file's embedded images included; a VOX file's meshes, a byte for each cell of each placed model's box and a quad for each exposed face; and an FBX file's nodes, strings, and arrays, as their records state them. Reading a model file is the expensive part: its findings are kept by path, size, and modification time for the last 64 models, at most two model files are read at once, and a call that ends while one is read stops waiting without stopping the read; the sizes and headers of the files it names are read on every call, 16 at a time, at most 1,024 of them. A glTF or GLB file that names more than 1,024 files, or whose file and the files it names together take more than `maxPreviewBytes`, fails with `ASSET_TOO_LARGE` before any window is asked. The Host gives the files the window's details name, and a window failure's path, from the calling agent's working directory again. While no window is connected to the Host, the call fails at once with `ASSET_NO_WINDOW`, because the gateway would keep the request for a window that connects later; when no connected window can help, the waterfall reaches the plugin's last link with the same failure. A window's own failure, such as a clip name the model lacks, reaches the agent with its message. The Host checks every answer field by field with [`src/result.ts`](src/result.ts) before it stores the images as attachments or sends them over MCP, and the result keeps the details as JSON.

`asset_sheet` reads and draws on the Host with sharp, which loads at the first sheet ([`src/sheet.ts`](src/sheet.ts)). It reads each image's upright size from its header, lays out the cells with `sheetGrid` of [`@deepseek-ai/dsh-game-mcp/kit`](../game-mcp/README.md#helpers-for-game-tool-plugins), and decodes each image at most at the larger of its cell's size and the small copies' square, so a set of large textures holds no full-size copy in memory and each copy is drawn from a picture at least its size; the kit's `drawSheet` places the pictures, the numbers, and the small copies and encodes the sheet. A file is written with one exclusive creation, which fails where a file, folder, or link has the path, so two calls never write one file; an unnamed sheet takes the first free number.

The format table and the Blender export lookup live in [`src/formats.ts`](src/formats.ts), exported as `@deepseek-ai/dsh-game-assets/formats`, and the readers of OBJ material libraries, binary FBX and VOX records, and VOX meshes that the cost estimate shares with the Assets tab's viewer in [`src/model-files.ts`](src/model-files.ts), exported as `@deepseek-ai/dsh-game-assets/model-files`, so the estimate counts what the viewer reads. Neither has Host dependencies; the Assets tab's browser bundle inlines both, the two entries of this package that the client bundle purity gate admits.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, tool registration, the Session's image attachments, the render waterfall, the reveal event, the game MCP provider, and the project file route's registration |
| [`src/files.ts`](src/files.ts) | The project file route |
| [`src/model-cost.ts`](src/model-cost.ts) | What a window's draw of a model costs, and the findings kept of the model files it read |
| [`src/types.ts`](src/types.ts) | The browser-safe request, details, and result types and the two events, exported as `./types` |
| [`src/formats.ts`](src/formats.ts) | The listed formats and the Blender export lookup, exported as `./formats` |
| [`src/model-files.ts`](src/model-files.ts) | The model file readers that the cost estimate shares with the viewer, exported as `./model-files` |
| [`src/scan.ts`](src/scan.ts) | The Host's walk of the project folder, which follows a link only where its real path stays inside the project |
| [`src/sheet.ts`](src/sheet.ts) | `asset_sheet`'s reading, layout, drawing, and saving |
| [`src/tools.ts`](src/tools.ts) | The tool definitions, argument checks, and result content |
| [`src/describe.ts`](src/describe.ts) | The text of search results, sheets, and details |
| [`src/result.ts`](src/result.ts) | Validation of a window's answer |
| [`src/mcp.ts`](src/mcp.ts) | The tools for connected agents and the provider's instructions |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the viewer that draws the pictures, the review that reads sheets, the MCP server, and the event forwarding.

- [ui-game-assets](../ui-game-assets/README.md) — the Assets tab, whose viewer draws for the agent.
- [graphics-review](../graphics-review/README.md) — the review that takes a saved sheet as its image.
- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md#assets-tab) — how the tools and the tab fit with the other game tools.
- [api-remotes](../../api/remotes/README.md) — the forwarded events that reach the windows.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

The Session's agent sees `asset_search`, with the optional `query`, `kind`, `folder`, `limit`, and `offset`, `asset_sheet`, with `paths` and the optional `sheet`, `small`, and `color`, and `asset_view`, with `path` and the optional `views`, `shading`, `skeleton`, `animation`, `frames`, `time`, `grid`, `fps`, `region`, `size`, `show`, and `details`. The descriptions list the formats, say how each view looks, say that the details give what is needed to edit the asset, and say that a sheet shows a set at once and that its saved file goes to `graphics_review`. A connected agent sees the same tools, with `project` required, the provider's line in the server instructions, and, when it searches the plugin, its guide.

#### Token effect

The three declarations come to about 6,200 characters of JSON, `asset_sheet`'s about 1,100 of them, and about 6,800 with the `project` parameter that connected agents see; the provider's line adds about 60 characters to the MCP server's instructions, and its guide, about 960, comes in the result of `search_game_tools` with `plugin` `asset`.

#### KV Cache effect

The declarations are static, so they stay in the cached tool prefix.

### Tool results

#### What the model sees

A search result names the project folder and the number of assets, the folders with their counts, one line per asset with its kind, format, and size, and how to page. A view result is the details as lines of text, a summary of a model unless the call passes `details: true`, which lists the bones as an indented tree, followed by what the picture shows and the picture as an image attachment; a model that does not accept images is told that no picture was drawn. A sheet result says how many images it drew and their sizes and transparency, the saved file and its size, and the numbered names, with a line for each image not drawn and, when the paths hold more images than one sheet draws, a line that says how many they hold and to pass the rest in another call, and, when folders below the paths could not be read, a line that says how many, followed by the picture as an image attachment; a model that does not accept images is told that the picture is not attached. A failure names what went wrong, such as a path outside the project, a format the viewer does not read, the clips or animations the asset has when the call names another, a sheet file that exists, or that no WASD Engine window is open.

#### Token effect

A search result is about 50 characters per asset, for 50 by default and at most 200. A view result is a few hundred characters for an image and up to a few thousand for a model with many bones, at most 160 of them listed, plus one picture of 512 pixels on its longest edge unless the call asks for another `size`, at most about 350 image tokens as Claude counts them, and at most 1,568 pixels on its longest edge and 1,150,000 pixels in all. A sheet result is about 200 characters plus about 20 per image, and its picture is as large as the cells need, at most 1,568 pixels on its longest edge and 1,150,000 pixels in all, about 1,530 image tokens: one picture of 64 icons costs about as much as four or five looks at single images of 512 pixels.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tools offer; they are current package constraints.

- **A window draws** — the pictures and details come from an open WASD Engine window; with none open, `asset_view` fails at once, and an agent can still use Blender's `render_preview` for a model.
- **Calls wait for the window** — a call's `renderTimeoutMs` includes the time its request waits behind other agents' pictures in the window.
- **No Blender files** — a Blender file shows only through a model exported from it, as in the Assets tab.
- **One window answers** — every owner window that may read the Session starts drawing, and the first answer is used.
- **Godot animations by name** — a sprite's `frame` or `frame_coords` track is matched by the node's name, and Godot files over 1 MiB, or beyond the first 400, are not read.
- **Sheets read four formats** — a folder adds only its PNG, JPEG, WebP, and GIF files, an image named in a format the Host does not read, such as TGA, BMP, ICO, HDR, or EXR, keeps an empty cell, and an animation shows its first frame; `asset_view` draws those images and frames.
- **Sheets stay** — each unnamed sheet is a new file in `.wasdengine/sheets`, which nothing deletes; its `.gitignore` keeps them out of git.
- **Estimated costs** — the cost a draw counts leaves out the parse of an OBJ, Collada, STL, or PLY file, which grows with the file, and counts a texture in a format other than PNG, JPEG, GIF, WebP, BMP, or TGA by its file alone; a glTF model's own description is not sized on the Host, which the window checks before its loader allocates.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
