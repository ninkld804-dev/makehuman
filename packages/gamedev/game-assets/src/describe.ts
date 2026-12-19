/**
 * The model-facing text of the asset tools: the project's art as `asset_search` lists it, and one asset's details as
 * `asset_view` reports them, from the details a window measured.
 * @module @deepseek-ai/dsh-game-assets/src/describe
 */
import type {
  AssetDetails, ImageAssetDetails, ModelAssetDetails, ModelBoneDetails, ModelMaterialDetails, SpriteAnimationDetails,
} from './types.ts'

/** Bone names `asset_view` lists before it summarizes the rest. */
export const LISTED_BONES = 160

/** Names of materials, clips, or animations that an `asset_view` summary lists before it counts the rest. */
export const SUMMARY_NAMES = 8

/** Kinds as the tools name them. */
const KIND_NAME = { image: '2D', model: '3D' } as const

const INTEGER = new Intl.NumberFormat('en-US')

/**
 * A byte count for people.
 * @param bytes - size in bytes.
 * @returns the size, such as `34 KB` or `2.4 MB`.
 */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kilobytes = bytes / 1024
  if (kilobytes < 1024) return `${kilobytes < 10 ? kilobytes.toFixed(1) : Math.round(kilobytes)} KB`
  const megabytes = kilobytes / 1024
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`
}

/**
 * A length or coordinate with at most four significant decimals.
 * @param value - the number.
 * @returns its text, without a trailing zero or a negative zero.
 */
export function numberText(value: number): string {
  const rounded = Number(value.toPrecision(4))
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

/**
 * Seconds for people.
 * @param seconds - a duration.
 * @returns the duration with two decimals, such as `1.07 s`.
 */
export function secondsText(seconds: number): string {
  return `${seconds.toFixed(2)} s`
}

function plural(count: number, one: string, other: string): string {
  return `${INTEGER.format(count)} ${count === 1 ? one : other}`
}

/** One asset as `asset_search` lists it. */
export interface ListedAsset {
  readonly path: string
  readonly kind: 'image' | 'model'
  readonly format: string
  readonly bytes: number
}

/** One folder's asset counts. */
export interface ListedFolder {
  /** Workspace path; empty for the project folder. */
  readonly path: string
  readonly images: number
  readonly models: number
}

/** What `asset_search` found. */
export interface SearchValue {
  readonly project: string
  readonly query: string
  readonly kind?: '2d' | '3d'
  readonly folder?: string
  readonly total: number
  readonly offset: number
  readonly assets: readonly ListedAsset[]
  readonly folders: readonly ListedFolder[]
  readonly truncated: boolean
  readonly unreadable: number
}

/**
 * The text of an `asset_search` result.
 * @param value - the result.
 * @returns the listing.
 */
export function describeSearch(value: SearchValue): string {
  const kind = value.kind === undefined ? '' : `${value.kind.toUpperCase()} `
  const filters = [
    value.query === '' ? undefined : ` matching "${value.query}"`,
    value.folder === undefined ? undefined : ` under ${value.folder === '' ? 'the project folder' : `${value.folder}/`}`,
  ].filter(part => part !== undefined).join('')
  const lines: string[] = [value.total === 0
    ? `No ${kind}assets${filters} in ${value.project}.`
    : `${plural(value.total, `${kind}asset`, `${kind}assets`)}${filters} in ${value.project}.`]
  if (value.folders.length > 0) {
    const folders = value.folders.map((folder) => {
      const counts = [
        folder.images > 0 ? `${INTEGER.format(folder.images)} ${KIND_NAME.image}` : undefined,
        folder.models > 0 ? `${INTEGER.format(folder.models)} ${KIND_NAME.model}` : undefined,
      ].filter(count => count !== undefined).join(', ')
      return `${folder.path === '' ? '(project folder)' : `${folder.path}/`} ${counts}`
    })
    lines.push(`Folders: ${folders.join('; ')}.`)
  }
  for (const asset of value.assets) lines.push(`- ${asset.path} (${KIND_NAME[asset.kind]} ${asset.format}, ${sizeText(asset.bytes)})`)
  if (value.assets.length > 0 && value.assets.length < value.total) {
    const first = value.offset + 1
    lines.push(`Showing ${INTEGER.format(first)}–${INTEGER.format(value.offset + value.assets.length)} of ${INTEGER.format(value.total)}; pass offset to list more.`)
  }
  if (value.truncated) lines.push('The project has more files than one search reads, so some assets are missing; narrow it with folder.')
  if (value.unreadable > 0) lines.push(`${plural(value.unreadable, 'folder', 'folders')} could not be read, so their assets are missing.`)
  if (value.total > 0) lines.push('Pass a path to asset_view to look at an asset.')
  return lines.join('\n')
}

/** One numbered image of an `asset_sheet` result. */
export interface SheetListedImage {
  /** `/`-separated path relative to the project folder. */
  readonly path: string
  /** Its upright width; absent when it was not drawn. */
  readonly width?: number | undefined
  /** Its upright height; absent when it was not drawn. */
  readonly height?: number | undefined
  /** Whether any of its pixels is not fully opaque; absent when it was not drawn. */
  readonly transparent?: boolean | undefined
  /** Why it was not drawn, completing "<number> <path> ..."; absent when it was drawn. */
  readonly notDrawn?: string | undefined
}

/** What one `asset_sheet` call drew. */
export interface SheetValue {
  /** Absolute project folder. */
  readonly project: string
  /** Absolute path of the saved picture. */
  readonly sheet: string
  readonly width: number
  readonly height: number
  /** Side of the small copies under the cells, when the call asked for them. */
  readonly small?: number | undefined
  /** The deepest folder that holds every image, relative to the project folder; empty for the project folder. */
  readonly folder: string
  /** Images the paths hold, when more than the picture draws. */
  readonly found?: number | undefined
  /** Folders below the paths that could not be read, so their images are not on the picture; absent when none. */
  readonly unreadable?: number | undefined
  /** The images in number order. */
  readonly entries: readonly SheetListedImage[]
  /** The caller's model does not accept images, so the picture is not attached. */
  readonly imagesOmitted?: boolean | undefined
}

/** A size in pixels. */
interface Pixels {
  readonly width: number
  readonly height: number
}

/**
 * A size as a sheet's result names it.
 * @param size - width and height in pixels.
 * @returns the size, such as `256×256`.
 */
function pixels(size: Pixels): string {
  return `${String(size.width)}×${String(size.height)}`
}

/**
 * Whether a size comes before another in the order of a sheet's first line: by area, then width, then height.
 * @param size - the size.
 * @param other - the other size.
 * @returns true when `size` comes first.
 */
function beforeSize(size: Pixels, other: Pixels): boolean {
  const area = size.width * size.height
  const otherArea = other.width * other.height
  if (area !== otherArea) return area < otherArea
  return size.width === other.width ? size.height < other.height : size.width < other.width
}

/**
 * The sizes of the drawn images of a sheet, as its first line names them.
 * @param sizes - the drawn images' sizes, at least one.
 * @returns the text, such as `all 256×256`, `from 64×64 to 512×256`, or, for two sizes of one area, `from 32×64 to
 * 64×32`, and whether every image has the same size.
 */
function sheetSizes(sizes: readonly Pixels[]): { readonly text: string; readonly same: boolean } {
  let smallest = sizes[0] ?? { width: 0, height: 0 }
  let largest = smallest
  for (const size of sizes) {
    if (beforeSize(size, smallest)) smallest = size
    if (beforeSize(largest, size)) largest = size
  }
  const same = sizes.every(size => size.width === smallest.width && size.height === smallest.height)
  if (sizes.length === 1) return { text: pixels(smallest), same }
  return { text: same ? `all ${pixels(smallest)}` : `from ${pixels(smallest)} to ${pixels(largest)}`, same }
}

/**
 * The text of an `asset_sheet` result: what it drew, with the images' sizes and transparency, and where it saved the
 * picture; each image's number and path from the folder that holds them all, with its size when the sizes differ and
 * the fewer of transparent or opaque marked when both occur; why the images it could not draw were left empty; and,
 * when the paths hold more images than the picture draws, how to draw the rest.
 * @param value - the result.
 * @returns the text.
 */
export function describeSheet(value: SheetValue): string {
  const drawn = value.entries.flatMap(entry => entry.width === undefined || entry.height === undefined
    ? []
    : [{ width: entry.width, height: entry.height, transparent: entry.transparent === true }])
  const total = value.entries.length
  const images = plural(total, 'image', 'images')
  const sizes = sheetSizes(drawn)
  const transparent = drawn.filter(size => size.transparent).length
  const transparency = transparent === drawn.length
    ? ' with transparency'
    : transparent === 0 ? ' without transparency' : `, ${INTEGER.format(transparent)} of them with transparency`
  // Of mixed images, the fewer carry their mark: transparent ones among opaque ones, or the other way round.
  const marked = transparent > 0 && transparent < drawn.length ? transparent * 2 <= drawn.length : undefined
  const small = value.small === undefined ? '' : `, each again at ${String(value.small)} px below`
  const count = drawn.length === total ? images : `${INTEGER.format(drawn.length)} of ${images}`
  const lines = [`Drew ${count} of ${value.project}, ${sizes.text}${transparency}, on ${value.sheet} (${pixels(value)})${small}.`]
  const names = value.entries.map((entry, index) => {
    const name = value.folder === '' ? entry.path : entry.path.slice(value.folder.length + 1)
    const size = sizes.same || entry.width === undefined || entry.height === undefined
      ? undefined
      : pixels({ width: entry.width, height: entry.height })
    const mark = marked === undefined || entry.notDrawn !== undefined || (entry.transparent === true) !== marked
      ? undefined
      : marked ? 'transparent' : 'opaque'
    const notes = [size, mark].filter(note => note !== undefined)
    return `${String(index + 1)} ${name}${notes.length === 0 ? '' : ` (${notes.join(', ')})`}`
  })
  lines.push(`In ${value.folder === '' ? 'the project folder' : value.folder}: ${names.join(', ')}`)
  for (const [index, entry] of value.entries.entries()) {
    if (entry.notDrawn !== undefined) lines.push(`Not drawn: ${String(index + 1)} ${entry.path} ${entry.notDrawn}`)
  }
  if (value.found !== undefined && value.found > total) {
    lines.push(`The picture holds the first ${INTEGER.format(total)} of ${INTEGER.format(value.found)} images; pass the rest, or folders below these, in another call.`)
  }
  if (value.unreadable !== undefined && value.unreadable > 0) {
    lines.push(`${plural(value.unreadable, 'folder', 'folders')} could not be read, so ${value.unreadable === 1 ? 'its' : 'their'} images are not on the picture.`)
  }
  if (value.imagesOmitted === true) lines.push('Your model does not accept images, so the picture is not attached.')
  return lines.join('\n')
}

function animationLine(animation: SpriteAnimationDetails): string {
  const source = {
    frames: 'the image\'s own frames',
    sequence: `numbered images${animation.definedIn === undefined ? '' : ` from ${animation.definedIn}`}`,
    godot: `Godot animation in ${animation.definedIn ?? 'the project'}`,
    sheet: `sprite sheet data in ${animation.definedIn ?? 'a JSON file'}`,
    grid: 'the given grid',
  }[animation.source]
  const size = animation.frameWidth === undefined || animation.frameHeight === undefined ? '' : ` of ${animation.frameWidth} × ${animation.frameHeight}`
  return `- ${animation.name}: ${source}, ${plural(animation.frames, 'frame', 'frames')}${size} at ${numberText(animation.fps)} fps (${secondsText(animation.seconds)})${animation.loop ? ', loops' : ''}`
}

function describeImage(path: string, details: ImageAssetDetails): string[] {
  const transparency = {
    opaque: 'no transparency',
    cutout: 'cutout transparency (every pixel fully transparent or opaque)',
    translucent: 'translucent pixels',
  }[details.transparency]
  const colors = details.colors > 256 ? 'more than 256 colors' : plural(details.colors, 'color', 'colors')
  const lines = [`Image ${path} (${details.format}, ${sizeText(details.bytes)}): ${details.width} × ${details.height} pixels, ${transparency}, ${colors}.`]
  const animations = details.animationCount ?? details.animations.length
  if (animations === 0) {
    lines.push('No animations use it. Pass grid to read it as a sprite sheet.')
  } else {
    lines.push(`Animations (${animations}); pass one's name as animation to see its frames:`)
    for (const animation of details.animations) lines.push(animationLine(animation))
    if (details.animations.length < animations) lines.push(`- and ${plural(animations - details.animations.length, 'more animation', 'more animations')}`)
  }
  return lines
}

function materialLine(material: ModelMaterialDetails): string {
  const facts = [
    material.type,
    material.color === undefined ? undefined : `color ${material.color}`,
    material.metalness === undefined ? undefined : `metalness ${numberText(material.metalness)}`,
    material.roughness === undefined ? undefined : `roughness ${numberText(material.roughness)}`,
    material.vertexColors ? 'vertex colors' : undefined,
    material.transparent ? 'transparent' : undefined,
    material.doubleSided ? 'double-sided' : undefined,
  ].filter(fact => fact !== undefined)
  const maps = material.maps.map(map => `${map.slot} ${map.texture}`)
  return `- ${material.name === '' ? '(unnamed)' : material.name}: ${facts.join(', ')}${maps.length === 0 ? '' : `; ${maps.join(', ')}`}`
}

/**
 * The bones as an indented tree, children under their parent.
 * @param bones - bones in depth-first order with parent indices.
 * @param limit - names listed before the rest are counted.
 * @returns one line per bone, then a line counting the bones not listed.
 */
export function boneLines(bones: readonly ModelBoneDetails[], limit = LISTED_BONES): string[] {
  const depths: number[] = []
  const lines: string[] = []
  for (const [index, bone] of bones.entries()) {
    const depth = bone.parent === undefined ? 0 : (depths[bone.parent] ?? 0) + 1
    depths[index] = depth
    if (index < limit) lines.push(`${'  '.repeat(Math.min(depth, 24))}${bone.name === '' ? '(unnamed)' : bone.name}`)
  }
  return lines
}

function describeModel(path: string, details: ModelAssetDetails): string[] {
  const size = details.max.map((value, axis) => numberText(value - (details.min[axis] ?? 0)))
  const lines = [
    `Model ${path} (${details.format}, ${sizeText(details.bytes)}).`,
    `Size ${size.join(' × ')} (x × y × z, y up), from (${details.min.map(numberText).join(', ')}) to (${details.max.map(numberText).join(', ')}).`,
    `Geometry: ${plural(details.triangles, 'triangle', 'triangles')} and ${plural(details.vertices, 'vertex', 'vertices')} in ${plural(details.meshes, 'mesh', 'meshes')}; ${plural(details.nodes, 'node', 'nodes')}.`,
  ]
  if (details.materialCount > 0) {
    lines.push(`Materials (${details.materialCount}):`, ...details.materials.map(materialLine))
    if (details.materials.length < details.materialCount) lines.push(`- and ${plural(details.materialCount - details.materials.length, 'more material', 'more materials')}`)
  }
  if (details.textureCount > 0) {
    const textures = details.textures.map(texture => `${texture.name === '' ? '(unnamed)' : texture.name} ${texture.width} × ${texture.height}`)
    const more = details.textures.length < details.textureCount ? `, and ${details.textureCount - details.textures.length} more` : ''
    lines.push(`Textures (${details.textureCount}): ${textures.join(', ')}${more}.`)
  }
  if (details.boneCount > 0) {
    lines.push(`Skeleton: ${plural(details.boneCount, 'bone', 'bones')}, each under its parent:`, ...boneLines(details.bones))
    const listed = Math.min(details.bones.length, LISTED_BONES)
    if (listed < details.boneCount) lines.push(`(and ${plural(details.boneCount - listed, 'more bone', 'more bones')})`)
  } else {
    lines.push('No skeleton.')
  }
  const clips = details.animationCount ?? details.animations.length
  if (clips === 0) {
    lines.push('No animation clips.')
  } else {
    lines.push(`Animation clips (${clips}); pass one's name as animation to see frames across it:`)
    for (const clip of details.animations) {
      const targets = clip.targets.length === 0 ? '' : `: ${clip.targets.join(', ')}${clip.targets.length < clip.targetCount ? ', …' : ''}`
      lines.push(`- ${clip.name === '' ? '(unnamed)' : clip.name}: ${secondsText(clip.seconds)}, ${plural(clip.tracks, 'track', 'tracks')} on ${plural(clip.targetCount, 'bone or node', 'bones or nodes')}${targets}`)
    }
    if (details.animations.length < clips) lines.push(`- and ${plural(clips - details.animations.length, 'more clip', 'more clips')}`)
  }
  if (details.morphTargets.length > 0) {
    const meshes = details.morphMeshCount ?? details.morphTargets.length
    const morphs = details.morphTargets.map((morph) => {
      const more = (morph.targetCount ?? morph.targets.length) - morph.targets.length
      return `${morph.mesh === '' ? '(unnamed mesh)' : morph.mesh}: ${morph.targets.join(', ')}${more > 0 ? `, and ${String(more)} more` : ''}`
    })
    const moreMeshes = meshes - details.morphTargets.length
    lines.push(`Morph targets: ${morphs.join('; ')}${moreMeshes > 0 ? `; and ${plural(moreMeshes, 'more mesh', 'more meshes')} with morph targets` : ''}.`)
  }
  if (details.missing.length > 0) lines.push(`Files the model names that are missing or unreadable: ${details.missing.join(', ')}.`)
  return lines
}

/**
 * The details of one drawn asset.
 * @param path - workspace path of the drawn asset.
 * @param details - what the window measured.
 * @returns the lines.
 */
export function describeDetails(path: string, details: AssetDetails): string[] {
  return details.kind === 'image' ? describeImage(path, details) : describeModel(path, details)
}

/** Up to {@link SUMMARY_NAMES} names, then how many more there are. */
function someNames(names: readonly string[], total: number): string {
  const listed = names.slice(0, SUMMARY_NAMES).map(name => name === '' ? '(unnamed)' : name)
  const more = total - listed.length
  return more > 0 ? `${listed.join(', ')}, and ${INTEGER.format(more)} more` : listed.join(', ')
}

/**
 * The short description of one drawn asset, which `asset_view` gives unless the call asks for the details: an image's
 * details with its first {@link SUMMARY_NAMES} animations; or a model's size, geometry, and the names of its materials
 * and clips, with its textures, bones, and morph targets counted.
 * @param path - workspace path of the drawn asset.
 * @param details - what the window measured.
 * @returns the lines.
 */
export function describeSummary(path: string, details: AssetDetails): string[] {
  if (details.kind === 'image') {
    const total = details.animationCount ?? details.animations.length
    if (details.animations.length <= SUMMARY_NAMES) return describeImage(path, details)
    const lines = describeImage(path, { ...details, animations: details.animations.slice(0, SUMMARY_NAMES), animationCount: total })
    lines.push('Pass details: true to list every animation.')
    return lines
  }
  const size = details.max.map((value, axis) => numberText(value - (details.min[axis] ?? 0)))
  const lines = [`Model ${path} (${details.format}, ${sizeText(details.bytes)}): ${size.join(' × ')} (x × y × z, y up), ${plural(details.triangles, 'triangle', 'triangles')} in ${plural(details.meshes, 'mesh', 'meshes')}.`]
  const facts: string[] = []
  if (details.materialCount > 0) facts.push(`Materials (${details.materialCount}): ${someNames(details.materials.map(material => material.name), details.materialCount)}.`)
  if (details.textureCount > 0) facts.push(`${plural(details.textureCount, 'texture', 'textures')}.`)
  const root = details.bones.find(bone => bone.parent === undefined)
  facts.push(details.boneCount > 0 ? `Skeleton: ${plural(details.boneCount, 'bone', 'bones')}${root === undefined ? '' : ` from ${root.name === '' ? '(unnamed)' : root.name}`}.` : 'No skeleton.')
  const clips = details.animationCount ?? details.animations.length
  facts.push(clips === 0
    ? 'No animation clips.'
    : `Animation clips (${clips}): ${someNames(details.animations.map(clip => `${clip.name === '' ? '(unnamed)' : clip.name} (${secondsText(clip.seconds)})`), clips)}.`)
  if (details.morphTargets.length > 0) {
    const targets = details.morphTargets.reduce((total, morph) => total + (morph.targetCount ?? morph.targets.length), 0)
    facts.push(`${plural(targets, 'morph target', 'morph targets')}.`)
  }
  if (details.missing.length > 0) facts.push(`Missing files: ${someNames(details.missing, details.missing.length)}.`)
  lines.push(facts.join(' '), 'Pass details: true for the bounds, every material and its textures, the bone tree, each clip\'s animated bones, and the morph target names.')
  return lines
}
