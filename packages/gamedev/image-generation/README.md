---
description: "Image generation for the agent: the image_generate tool of every Session and of WASD Engine's MCP server, which makes game art, UI pieces, and textures with Google's Nano Banana 3, a whole set in one call, on a transparent background and at an exact size when asked, saves the files into the game project, and returns one numbered picture of the set, made by the WASD Engine API and charged to the signed-in account's plan."
kind: "package-reference"
---

# @deepseek-ai/dsh-image-generation

English | [中文](README.zh.md)

## Summary

The image generation plugin lets the agent make a game's 2D art, UI pieces, concept art, and textures with Google's Nano Banana 3. One call makes a whole set, such as every item icon, several images at a time: the tool gives the art a transparent background and an exact pixel size when asked, saves each file into the game project, and returns one numbered picture of the set. The WASD Engine API makes each image and charges it to the signed-in account's plan. Agents connected through WASD Engine's MCP server get the same tool.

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

The WASDEngine overlay [`game-tools.cordis.patch.yml`](../../bundle/web-app/wasdengine/game-tools.cordis.patch.yml) inserts the row `image-generation` into every Web and Desktop profile, with the WASDEngine API origin, the same expression as the account sign-in's `inferenceOrigin` in [`gateway.cordis.patch.yml`](../../bundle/base/wasdengine/gateway.cordis.patch.yml), and its data folder in the WASD Engine home:

```yaml
- id: image-generation
  name: '@deepseek-ai/dsh-image-generation'
  config:
    apiOrigin: !!js >-
      ctx.get('launchEnvironment')?.getFrom('WASDENGINE_ORIGIN', ['process', 'user-env'])?.value || 'https://api.wasdengine.com'
    dataRoot: !!js dshHomePath('image-generation')
```

The Plugins page's Game tools tab lists the row as Nano Banana, and its switch turns it off with `- id: image-generation` and `disabled: true` in the profile patch. Activation makes no request; it deletes what the data folder kept longer than `keepDays`. A relative `dataRoot` fails the plugin load, as does a `batchTimeoutMs` that does not exceed `generationTimeoutMs` by more than 30 s. The plugin needs the `tools` and `workingDirectory` services; each call reads the account token of the `deepseekAccount` service, a result's picture goes to the caller's model through the `attachments` service when the model accepts images, and with the `gameMcp` service of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md) it offers its tool to connected agents.

| Field | Default | Meaning |
|---|---|---|
| `apiOrigin` | `https://api.wasdengine.com` | Origin of the WASD Engine API; the account sign-in releases its token only to its `inferenceOrigin`, so the two must match |
| `dataRoot` | required | Absolute data folder: in `raw/<time>/`, the images as generated of the images the tool changed and the images that were made but could not be saved; in `sheets/`, the pictures of sets outside a game project |
| `generationTimeoutMs` | `330000` | Time limit of one generation: how long a request waits for the API's answer, not for the image's download; the API waits up to 300 s for Google |
| `batchTimeoutMs` | `900000` | Time limit of one call; no image starts later than this less `generationTimeoutMs` and 30 s, and no image's download runs past this less 30 s |
| `maxItems` | `48` | Most images of one set, from 1 to 64 |
| `maxConcurrent` | `4` | Most generations at once across every call of the plugin, the Session's and connected agents' alike |
| `busyRetries` | `5` | Busy answers (HTTP 429) one image may meet before its set ends |
| `busyWaitMs` | `120000` | Most time one call waits on busy answers |
| `keepDays` | `7` | Days the data folder keeps what it holds |
| `previewEdge` | `1024` | Longest side of the preview that a single image's result shows, from 256 to 1568 |
| `sheetEnlargeEdge` | `256` | Side toward which the picture of a set enlarges images of a smaller exact size by whole multiples, without smoothing; at least 1 |

### The tool

`image_generate` takes either `items`, a set, or `prompt` and `path`, a single image. A path's extension picks the file type: `.png`, `.jpg` or `.jpeg`, or `.webp`. The call's settings apply to every image, and an item may set its own `images`, `aspect_ratio`, `size`, `transparent`, `width`, `height`, and `margin`.

| Argument | Meaning |
|---|---|
| `items` | 1 to `maxItems` images, each with `path` and `prompt`, what this one image shows |
| `folder` | Folder that the items' paths start from; an absolute item path stands alone |
| `style` | Text put before every prompt, followed by a blank line and the item's prompt; the whole prompt, with the tool's own sentences, holds at most 10,000 characters, counted as the API counts them, an emoji as one |
| `prompt` and `path` | A single image: what to make or to change, and the file to write |
| `images` | Up to 14 images with an item's own, to edit or to match a character, an object, or an art style; a folder stands for its `.png`, `.jpg`, `.jpeg`, `.webp`, and `.gif` files in name order, and a file named twice for one image is sent once. Nano Banana 3 keeps up to 4 characters and 10 objects consistent |
| `match_first` | Make the first item alone, then send it first with every other item, with a sentence that asks to match its art style, line weight, lighting, and framing and to show a different subject |
| `aspect_ratio` | `1:1`, `2:3`, `3:2`, `3:4`, `4:3`, `4:5`, `5:4`, `9:16`, `16:9`, `21:9`, `1:4`, `4:1`, `1:8`, or `8:1`; without it, the shape closest to `width` and `height`, else the first item's in a `match_first` set, else the first image's, else `1:1` |
| `size` | `1K` (about 1 megapixel, the default), `2K` (about 4), or `4K` (about 16) |
| `transparent` | Make the image on a transparent background, saved as `.png` or `.webp` |
| `width` and `height` | Exact pixel size of the saved file, each from 16 to 4096; a size larger than the image's `size` makes is refused before the request |
| `margin` | Transparent pixels left around fitted art; default 4% of the smaller side for thin or sparse art up to 8% for art that fills its rectangle |
| `sheet` | A new `.jpg` file for the picture of the set |
| `sheet_small` | Draw every image again under the cells in a square of this many pixels, from 16 to 128 |
| `sheet_color` | Color behind the images in the picture, as `#rrggbb`; default a gray checkerboard |
| `replace` | Overwrite files that exist; without it, a set whose files exist is refused with the list of them |

Paths are relative to the Session's working directory or absolute; a network path, such as `\\host\share\a.png` or `//host/share/a.png`, is refused on every platform, since Windows would connect to that computer with the user's credentials. Before the first paid request a call checks every argument and item, refuses two items, or an item and `sheet`, that name one file, also when their paths differ only in `.`, `..`, or doubled separators, or in case on macOS and Windows, a file that exists without `replace`, an existing `sheet`, and a missing or unreadable image, and reads and fits every image once; each refusal ends with "Nothing was made." A file that one image's request names twice, as in `images` and in an item's own, or in a folder and by its own path, is counted and sent once, where it is first named. The call then takes every path it writes, the picture's included: without `replace`, as a new empty file, so of two calls that write one path only one is charged and neither overwrites a file. A path the call did not write is given up at the end, with any folder made for it; an empty file at a path is refused as one that another call may still be making. An image is sent as it is when it is a PNG, JPEG, or WebP file that is upright, one frame, at most 2,048 pixels on its longest side, and at most 7 MB; any other image sharp reads, such as a GIF, a TIFF, an SVG, or a larger photo, is turned upright, scaled down, and sent as PNG, JPEG, or WebP. The images of one request may hold 14 MB in all. With `match_first`, the first image goes to the others as generated when it is at most 2,048 pixels on its longer side and 2 MB, else as a JPEG scaled down to fit both, so the other items' own images may hold 12 MB.

The call sends one request per image in item order, at most `maxConcurrent` at once across all of the plugin's calls, and saves each image as it arrives, through a temporary file beside its path, so a file appears complete or not at all; on Windows, a rename that another program's hold refuses, as an antivirus scan's, is tried again for about 3 s. An image that still cannot be saved, which the API already charged, is kept in `dataRoot/raw/<time>/` when the data folder takes it, and the line that lists it as made but not saved names that file. A busy answer waits the `retry-after` it names (2 s without one, at most 30 s), runs the call one image narrower, and tries the image again, up to `busyRetries` times an image and `busyWaitMs` of waiting a call; past either, the set ends and lists the images it did not start. A connection that never sent its request (refused, a host name that does not resolve, or no connection in time), a 502 or 504 that the API made itself, and the API's refusal of an answer without an image (422) are tried once more after 2 s, a 503 once more after 5 s; a second 503, a refused sign-in, a signed-out app, and the usage limit (402) stop the set, and the requests in flight finish and keep their images. Any other refusal, such as Google's safety filters, fails that image alone. So does a request that may have reached the API without an image coming back, because its connection failed after it opened, a server between this computer and the API, such as a proxy, answered a 502 or 504 in the API's place, or the answer had no image file: trying it again could pay for the image twice. Each request waits `generationTimeoutMs` for the API's answer, and an image without an answer by then fails alone; the image's download, which the API charged when it answered, may run until the call has 30 s of its `batchTimeoutMs` left, and an image whose download breaks off or is cut off then is made but not saved; an image that would start too late for the call to save it is not started. The requests go through the process's HTTP dispatcher, which follows the proxy settings, and wait up to `generationTimeoutMs` and 60 s more for the answer and for each part of the image, so that the time limit, and not undici's own limits of 300 s, ends the wait for an answer, and a download stops when no part of it arrives for that long. A cancelled call ends with its cancellation: the requests in flight stop, the images already saved stay, and every other path the call took is given up.

With `transparent`, the API asks Nano Banana for a transparent background, which it draws with soft edges and partly transparent glass, glow, and smoke, and the prompt gains the sentence "The subject touches no edge of the image." With `width` and `height`, the tool then trims the image to its art, the pixels more than 3% opaque, scales the art with Lanczos to fit inside the size less the margin, and centers it. Without `transparent`, `width` and `height` crop the image around its center to that shape and scale it, so 2752×1536 becomes 2560×1440. An image the tool fitted or cropped is also kept as generated in `dataRoot/raw/<time>/` for `keepDays`, so a later edit by hand needs no new generation. A transparent image gets a note when its art covers more than 1% of an edge, and is saved as generated, with a note, when it came back without a transparent pixel or with nothing on it.

The picture of a set is one JPEG within 1568 pixels a side and 1,150,000 pixels, the limits of what the graphics reviewer takes and what Claude reads unscaled: a cell for every item in item order, each image fitted to its cell with its number at the top left, an image not made as an empty numbered cell, and with `sheet_small` every image again under the cells. An image whose exact size is at most half of `sheetEnlargeEdge` on its longer side, such as an icon of 32 pixels, is drawn enlarged by a whole multiple without smoothing, never past that side, in cells large enough for its number; the small copies are enlarged the same way when they fit their square at least twice, else drawn at their own size, which the result then gives as "up to" that size. Cells too narrow for one small copy are made as wide as one, and a `sheet_small` that leaves the cells no room on the picture is refused before any request. Without `sheet`, the picture is a new file `<project>/.wasdengine/sheets/<folder name>-<n>.jpg` when the set's folder lies in a Godot project, and the tool gives that folder an empty `.gdignore`, which leaves it out of the game, and a `.gitignore` of its pictures, each when it writes a picture there and the folder lacks it; else the picture is in `dataRoot/sheets/`. A set's result is lines of text: what was made, in how long and how many at a time, the busy waits, and what the tool did to the images; every file by number; the images to check with their notes; the images not made with their reasons, those not started, and those made but not saved; and the picture's path and size. The picture follows the text as an image for a model that accepts images. A set of which no image was made fails with the reason. A single image's result is one line, with its notes, followed by the image itself at most `previewEdge` pixels on its longer side, or by nothing when the saved file cannot be decoded for it; a caller that makes a second single image within a minute of its last is told to pass a set instead. Nano Banana answers an opaque image as a JPEG file and a transparent one as a PNG file with an alpha channel; a file is saved unchanged when its path names its type and converted otherwise. Every image carries Google's invisible SynthID watermark.

Agents connected through WASD Engine's MCP server reach the tool under the provider `image`, titled Nano Banana, without a Session: `folder`, `path`, `sheet`, every image, and every item path without `folder` must be absolute paths. The result's picture, or a single image's preview, comes after the text as an image. Their images are charged to the account WASD Engine is signed in to, and the server refuses every call while it is signed out. The provider's description in the overview of the server instructions, and its guide, ask the agent to prefer it to drawing 2D art itself, in GIMP or in code. The provider spends the account's AI usage (`spendsUsage`), so after each of its calls the server reads the account again, and while the account is on Free with its usage used up, the server refuses every call ([Free accounts whose usage is used up](../game-mcp/README.md#free-accounts-whose-usage-is-used-up)).

### Prices and the account

The WASD Engine API charges each image to the AI usage of the account's plan at Google's API prices for Nano Banana 3, by the tokens Google reports: a 2K image costs half again as much as a 1K image and a 4K image more than three times as much, plus a little for the prompt, the images sent, and thinking; a transparent background costs nothing more. A set costs what its images cost; one call adds nothing. A request the API refuses, such as one Google's safety filters block, and one that was never sent cost nothing, and a set lists such images as not made with no charge; an image whose request may have reached the API without an image coming back, because the connection failed, a server on the way answered a 502 or 504 in the API's place, the answer had no image file, or no answer came within `generationTimeoutMs`, is listed as not made and may have been charged, and so is a single image's failure; an image the API returned that could not be saved, or whose download broke off, is listed as made but not saved, and one that could not be saved stays in the data folder for `keepDays`, its line naming the file. Once the plan's AI usage is used up, a single image fails with the API's "Usage limit reached" message and asks the agent to have the user upgrade or turn on auto recharge, and a set stops with the same message, keeps the images already made, and lists the rest to make later. While WASD Engine is signed out, every call asks the agent to have the user sign in; a token the API refuses (HTTP 401) is reported to the account service, which signs the account out when it is still the stored one.

<a id="plugin-icon"></a>
### Plugin icon

The Game tools tabs ([`ui-game-tools`](../ui-game-tools/README.md)) show the package's [`icon.svg`](icon.svg), which `package.json` names as `icon`. Google marks Nano Banana with the banana emoji, as on the Gemini app's Create images button, and has no other Nano Banana logo, so the file embeds Google's own drawing of that emoji unaltered in a 36 × 36 canvas: `2D/svg/emoji_u1f34c.svg` of [Noto Emoji](https://github.com/googlefonts/noto-emoji), at the commit that the file's comment names, © 2013 Google, under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), which also covers `icon.svg`. Nano Banana and Gemini are trademarks of Google LLC. WASD Engine is not affiliated with, made by, or endorsed by Google.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Each image is one JSON object posted to `POST /v1/images/generate` on `apiOrigin`: `prompt`, `images` as `{ mime_type, data }` with the file in base64, `aspect_ratio`, `size`, and, for an image on a transparent background, `transparent: true`, left out otherwise so that an API that predates the field still makes opaque images, with the token that `deepseekAccount.resolveRequestCredential` releases for that URL in its `x-dsh-auth-token` header, and never following redirects. The answer is the image file (`image/png`, `image/jpeg`, or `image/webp`) with its pixel size in `x-image-width` and `x-image-height`; the client reads at most 64 MiB. An error answer that the API makes itself is JSON with `type` `error` and an `error` object of `type` and `message`, with an `x-request-id` header, and the client words its message for the agent by status; a 502 or 504 without that JSON, or one whose body broke off without that header, came from a server on the way. The client's wait for the answer ends at `generationTimeoutMs`, and `src/run.ts` ends each image's download at the call's time limit less 30 s. A failed call ends with a `HarnessError` whose code says what failed: an `ImageRequestError` of `src/api.ts` for a single image the API refused or could not finish, else an `ImageGenerationError` of `src/errors.ts`, with `IMAGE_REFUSED` for a refusal before any request, `IMAGE_ACCOUNT`, `IMAGE_USAGE_LIMIT`, `IMAGE_BUSY`, `IMAGE_DECLINED` for an image the API declined to make (422), `IMAGE_UNAVAILABLE` for a server error (5xx), `IMAGE_REQUEST` for any other failed request, `IMAGE_NOT_SAVED`, `IMAGE_NOT_MADE`, or `IMAGE_DATA_FOLDER`; a cancelled call ends with its cancellation. The set runner and the picture's grid and drawing are the kit of [`@deepseek-ai/dsh-game-mcp`](../game-mcp/README.md); one limiter, made when the plugin starts, serves both surfaces. Sharp loads at the first call that reads or converts an image.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Config, the account token, the limiter, tool registration, the game MCP provider, and the sweep of the data folder |
| [`src/api.ts`](src/api.ts) | The API client, its error wording, and what each failure means for the set runner |
| [`src/errors.ts`](src/errors.ts) | The tool's error class and the codes of its failures |
| [`src/spec.ts`](src/spec.ts) | The parameters and the step that turns a call's arguments into its items, or refuses the call before any request |
| [`src/reserve.ts`](src/reserve.ts) | Taking each path before any request, and giving up the paths not written |
| [`src/run.ts`](src/run.ts) | Running a call's requests, saving each image, and building the value |
| [`src/art.ts`](src/art.ts) | The art of an image on a transparent background: its rectangle, how much of it the art fills, and the edges it touches |
| [`src/files.ts`](src/files.ts) | Fitting each image to what the API takes, and encoding, fitting, and cropping what it returns |
| [`src/picture.ts`](src/picture.ts) | The numbered picture of a set, its grid, the files of a game project's folder of pictures, and the preview of a single image |
| [`src/data.ts`](src/data.ts) | The data folder and its sweep |
| [`src/result.ts`](src/result.ts) | The value's schema and the result text |
| [`src/tools.ts`](src/tools.ts) | The tool definition and its description |
| [`src/mcp.ts`](src/mcp.ts) | The tool for connected agents and the provider's guide |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the MCP server that offers the tool to other agents and how the game tools connect.

- [game-mcp](../game-mcp/README.md) — the MCP server for agents on this computer, and the kit with the set runner and the picture helpers.
- [Game tools subsystem page](../../../docs/subsystems/gamedev.md) — the game tools, their rows, and the MCP server.
- [Gemini image generation](https://ai.google.dev/gemini-api/docs/image-generation) — Nano Banana's prompts, editing, and reference images.

-----

<a id="model-experience"></a>
## Model Experience

### Tool declarations

#### What the model sees

The Session's agent sees `image_generate` with `items`, `folder`, `style`, `prompt`, `path`, `images`, `match_first`, `aspect_ratio`, `size`, `transparent`, `width`, `height`, `margin`, `sheet`, `sheet_small`, `sheet_color`, and `replace`, none of them required. The description names the model and the kinds of game art, UI art, and textures it makes, says to make every image of a set in one call with the shared look in `style` and references in `images`, how many it makes at a time, that it returns one numbered picture, never to send one call per image, that `transparent`, `width`, and `height` leave icons, sprites, and UI pieces no GIMP work, how to ask for a texture and make it seamless with GIMP, and to judge the images from the picture and make again only those that fall short. The `items` text says how many images a set holds and about how many seconds an image takes. A connected agent sees the same tool, with its files named by absolute path, the provider's line in the server instructions, and, when it searches the plugin, its guide, which repeats that a set is one call, names the folder `reference_save` fills, says when to use `match_first`, `sheet_small`, and `sheet_color`, to look at the picture and make again only what falls short before giving the picture's file to `graphics_review`, and to use GIMP only for edits the tool does not do. No text the model sees says what an image costs, so the agent makes what the game needs; only the failure once the account's AI usage is used up asks it to pass on the upgrade to the user.

#### Token effect

The Session's declaration comes to about 5,200 characters of JSON: a 1,035-character description and about 4,100 characters of parameters. The provider's line adds about 120 characters to the MCP server's instructions, and its guide, about 1,100, comes in the result of `search_game_tools` with `plugin` `image`.

#### KV Cache effect

The declaration holds `maxItems` and `maxConcurrent` and is otherwise static, so it stays in the cached tool prefix.

### Tool results

#### What the model sees

A set's result is its lines of text: the first says what was made, in how long and how many at a time, the busy waits, and what the tool did to every image, such as "Each has a transparent background, with its art fitted to 256×256."; then every file by number, with "(as generated)" after an image that came back without art on a transparent background, the images to check with their notes, the images not made with their reasons, under "no charge" or "may have been charged", those not started, those made but not saved with the data folder's copy of each that arrived whole, a set stopped at the usage limit with the API's message and the images to make once the user has upgraded, and the picture's path and size. The picture follows as an image for a model that accepts images. A single image's result is one line: the file, its pixel size and file size, whether it replaced a file, whether it has a transparent background, the model, size, and shape, what the tool did to the image, how many images it was made from, and its notes, followed by the image itself. A failure says what to change: an argument out of range, a path that exists, an image that is missing or not an image, a refusal by Google's safety filters, a used-up plan, whose message from the WASD Engine API names the account page where the user upgrades or turns on auto recharge and which the agent is asked to pass on to the user, or a signed-out app; a refusal before any request ends with "Nothing was made."

#### Token effect

A set's text takes about 25 characters an image plus a line for each note and each image not made. Its picture, within 1568 pixels a side and 1,150,000 pixels, costs a model that reads images at most about 1,550 tokens: 46 icons of 256 pixels with `sheet_small` 48 come to 988×1156 pixels. A single image's preview at the default `previewEdge` costs about 1,400 tokens for a square image and about 790 for a 16:9 one.

#### KV Cache effect

Append-only in the conversation.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define what the tool offers; they are current package constraints.

- **Alpha as Nano Banana draws it** — the tool keeps the alpha channel it gets and cleans none of it, so a halo or a soft shadow that the model adds stays, and a faint glow more than 3% opaque widens the rectangle the art is fitted by; the images as generated stay in the data folder for a GIMP pass.
- **JPEG output for opaque images** — the Gemini API's `generateContent` answers an opaque image as JPEG and offers no output type, so a `.png` of an opaque image keeps JPEG artifacts; Gemini's Interactions API, whose `response_format` can ask for PNG, would avoid them. A transparent image comes as PNG.
- **No 8K** — Nano Banana 3 also makes 8K images, which neither the tool nor the API offers.
- **No guaranteed tiling** — a texture is not seamless until GIMP makes it so; the API offers no tiling mode.
- **No true pixel art** — pixel-art styles come out on an uneven grid with more colors than a palette; downscale them with nearest-neighbor sampling in GIMP and reduce their colors.
- **One request per image** — the API takes one image a request, so a set is as many requests, each priced and checked on its own, and `maxConcurrent` must stay within what the API allows one account at once.
- **Long calls** — a set of 46 images takes three to five minutes; an MCP client that stops waiting for a call earlier gets the result only when the call ends, so an agent that reviews the picture in the same message would find no file.
- **The text alone for a model without image input** — such a model gets the picture's path and no picture.
- **Generic conversation rows** — the Web UI shows the tool call in the generic tool row; the picture appears with the result.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The API's image route pins the model, `gemini-nano-banana-3`, image-only output, and the background, transparent only when the request asks, refuses images whose headers do not match their type, reads the size of the image it returns, and bills the tokens Google reports. The request fields are those of one image under the tool's names; `aspect_ratio` is always sent, so an edit keeps its image's shape. The art's alpha threshold, 3%, keeps the faint edges of glow and smoke that Nano Banana 3 draws in the fitted rectangle: on its transparent fireball and smoke at 1024 pixels, a threshold of 25% left up to 42 pixels of them outside the rectangle.

</details>
