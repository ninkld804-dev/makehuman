/** Loading and searching the add-on catalog. */
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GameAddonCatalogError, guideReferences, loadCatalog, loadGuides, MAX_ICON_BYTES, parseGuide, queryTerms, searchCatalog } from '../src/catalog.ts'
import { editableCatalogEntries, pin, scratch, TREE_ASSETS_ARCHIVE, URLS, writeCatalog, type Scratch } from './fixtures.ts'

let dir: Scratch | undefined

afterEach(async () => {
  await dir?.cleanup()
  dir = undefined
})

async function catalogWith(change: (entries: Record<string, Record<string, unknown>>) => void): Promise<string> {
  dir = await scratch('catalog')
  const entries = editableCatalogEntries()
  change(entries)
  return await writeCatalog(dir.root, entries)
}

describe('loadCatalog', () => {
  it('loads every entry with its guide header, Godot add-ons first and each group by title', async () => {
    const catalog = await loadCatalog(await catalogWith(() => {}))
    expect(catalog.entries.map(entry => entry.id)).toEqual(['other-camera', 'test-camera', 'test-rig', 'test-trees'])
    expect(catalog.get('test-camera')?.godot?.autoloads).toEqual([{ name: 'TestCameraManager', path: 'res://addons/test_camera/manager.gd' }])
    expect(catalog.guide('test-trees')).toEqual({ name: 'test-trees', description: 'test-trees is installed in this project. Load before using it.' })
    expect(catalog.folder('test-trees')).toBe(join(catalog.dir, 'test-trees'))
    expect(catalog.get('missing')).toBeUndefined()
  })

  it('skips folders without addon.json', async () => {
    const path = await catalogWith(() => {})
    await mkdir(join(path, 'references'), { recursive: true })
    expect((await loadCatalog(path)).entries).toHaveLength(4)
  })

  it.each([
    ['an id that differs from its folder', (entries: Record<string, Record<string, unknown>>) => { (entries['test-camera'] as Record<string, unknown>).id = 'camera' }, /must equal its folder name/u],
    ['a malformed SHA-256', (entries: Record<string, Record<string, unknown>>) => { ((entries['test-camera'] as Record<string, unknown>).archive as Record<string, unknown>).sha256 = 'abc' }, /not a valid add-on entry/u],
    ['an archive path with ..', (entries: Record<string, Record<string, unknown>>) => { ((entries['test-camera'] as Record<string, unknown>).archive as Record<string, unknown>).root = 'a/../b' }, /not a valid add-on entry/u],
    ['an unknown field', (entries: Record<string, Record<string, unknown>>) => { (entries['test-camera'] as Record<string, unknown>).extra = 1 }, /not a valid add-on entry/u],
    ['an http archive', (entries: Record<string, Record<string, unknown>>) => { ((entries['test-camera'] as Record<string, unknown>).archive as Record<string, unknown>).url = 'http://example.test/a.zip' }, /not a valid add-on entry/u],
    ['a Godot add-on without an archive or overlay folders', (entries: Record<string, Record<string, unknown>>) => { delete (entries['other-camera'] as Record<string, unknown>).archive }, /needs an archive or overlay folders/u],
    ['an autoload outside the add-on folder', (entries: Record<string, Record<string, unknown>>) => {
      ((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).autoloads = [{ name: 'X', path: 'res://elsewhere/x.gd' }]
    }, /must point inside res:\/\/addons\/test_camera\//u],
    ['setup data without a script', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-trees'] as Record<string, unknown>).blender = { module: 'test_trees', kind: 'extension', setupData: 'art' }
    }, /setupData requires a setup script/u],
    ['setup data outside the add-on', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-trees'] as Record<string, unknown>).blender = { module: 'test_trees', kind: 'extension', setup: 'setup.py', setupData: '../art' }
    }, /not a valid add-on entry/u],
    ['a core Blender add-on with an archive', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-rig'] as Record<string, unknown>).archive = (entries['test-trees'] as Record<string, unknown>).archive
    }, /core add-on has neither/u],
    ['a Blender extension with both an archive and catalog files', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-trees'] as Record<string, unknown>).blender = { module: 'test_trees', kind: 'extension', files: 'test-trees/extension' }
    }, /needs either an archive or blender\.files/u],
    ['a Blender extension whose catalog files have no manifest', (entries: Record<string, Record<string, unknown>>) => {
      const trees = entries['test-trees'] as Record<string, unknown>
      delete trees.archive
      trees.blender = { module: 'test_trees', kind: 'extension', files: 'test-trees/extension' }
    }, /Cannot read the extension manifest of test-trees at .*test-trees\/extension\/blender_manifest\.toml/u],
    ['a conflict with an unknown id', (entries: Record<string, Record<string, unknown>>) => { (entries['test-trees'] as Record<string, unknown>).conflicts = ['nope'] }, /conflict nope is not another catalog add-on/u],
    ['a Godot add-on with an asset pack', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-camera'] as Record<string, unknown>).assets = { ...pin(URLS.treeAssets, TREE_ASSETS_ARCHIVE, ''), license: 'CC0-1.0', homepage: 'https://assets.example.test/' }
    }, /only a Blender add-on has an asset pack/u],
    ['a setup script that is not in the folder', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-trees'] as Record<string, unknown>).blender = { module: 'test_trees', kind: 'extension', setup: 'setup.py' }
    }, /Cannot read the setup script of test-trees/u],
    ['a Blender add-on with a license file', (entries: Record<string, Record<string, unknown>>) => {
      const archive = (entries['test-trees'] as Record<string, unknown>).archive as Record<string, unknown>
      archive.license = 'LICENSE'
    }, /archive\.license applies only to Godot add-ons/u],
    ['a Blender add-on without its bpy version', (entries: Record<string, Record<string, unknown>>) => { (entries['test-trees'] as Record<string, unknown>).verified = { date: '2026-11-11' } }, /verified\.bpy is missing/u],
    ['an overlay folder that the catalog lacks', (entries: Record<string, Record<string, unknown>>) => {
      ((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).overlay = ['test-camera/overlay']
    }, /Cannot read the overlay folder of test-camera at .*test-camera\/overlay/u],
    ['a bundled entry without an archive or asset pack', (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-rig'] as Record<string, unknown>).bundled = true
    }, /bundled needs an archive or an asset pack/u],
    ['bundled set to false', (entries: Record<string, Record<string, unknown>>) => { (entries['test-camera'] as Record<string, unknown>).bundled = false }, /not a valid add-on entry/u],
    ['an overlay path with ..', (entries: Record<string, Record<string, unknown>>) => {
      ((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).overlay = ['../outside']
    }, /not a valid add-on entry/u],
  ])('rejects %s', async (_case, change, message) => {
    await expect(loadCatalog(await catalogWith(change))).rejects.toThrow(message)
  })

  it('rejects missing setup data even when the script exists', async () => {
    const path = await catalogWith((entries) => {
      (entries['test-trees'] as Record<string, unknown>).blender = { module: 'test_trees', kind: 'extension', setup: 'setup.py', setupData: 'art' }
    })
    await writeFile(join(path, 'test-trees', 'setup.py'), 'def setup(module, assets): pass\n')
    await expect(loadCatalog(path)).rejects.toThrow(/Cannot read the setup data of test-trees/u)
  })

  it('loads add-ons that WASD Engine wrote: a Godot one of overlay folders alone and a Blender extension from catalog files', async () => {
    const path = await catalogWith((entries) => {
      const camera = entries['test-camera'] as Record<string, unknown>
      delete camera.archive
      ;(camera.godot as Record<string, unknown>).overlay = ['test-camera/addon']
      const trees = entries['test-trees'] as Record<string, unknown>
      delete trees.archive
      trees.blender = { module: 'test_trees', kind: 'extension', files: 'test-trees/extension' }
    })
    await mkdir(join(path, 'test-camera', 'addon'), { recursive: true })
    await mkdir(join(path, 'test-trees', 'extension'), { recursive: true })
    await writeFile(join(path, 'test-trees', 'extension', 'blender_manifest.toml'), 'schema_version = "1.0.0"\n')
    const catalog = await loadCatalog(path)
    expect(catalog.get('test-camera')?.archive).toBeUndefined()
    expect(catalog.get('test-trees')?.blender).toEqual({ module: 'test_trees', kind: 'extension', files: 'test-trees/extension' })
  })

  it('loads overlay folders, in the entry\'s folder or beside the entries, and rejects one that is a file', async () => {
    const path = await catalogWith((entries) => {
      ((entries['test-camera'] as Record<string, unknown>).godot as Record<string, unknown>).overlay = ['test-camera/overlay', 'shared-overlay']
    })
    await mkdir(join(path, 'test-camera', 'overlay'), { recursive: true })
    await mkdir(join(path, 'shared-overlay'))
    const catalog = await loadCatalog(path)
    expect(catalog.get('test-camera')?.godot?.overlay).toEqual(['test-camera/overlay', 'shared-overlay'])
    expect(catalog.entries).toHaveLength(4)
    await rm(join(path, 'shared-overlay'), { recursive: true })
    await writeFile(join(path, 'shared-overlay'), 'not a folder')
    await expect(loadCatalog(path)).rejects.toThrow(/The overlay .*shared-overlay of test-camera is not a folder/u)
  })

  it('reads an icon as a data URL, and refuses a missing, oversized, or scripted one', async () => {
    const withIcon = (file: string) => (entries: Record<string, Record<string, unknown>>) => {
      (entries['test-camera'] as Record<string, unknown>).icon = { file, source: 'https://example.test/camera.svg', license: 'MIT' }
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>'
    const good = await catalogWith(withIcon('icon.svg'))
    await writeFile(join(good, 'test-camera', 'icon.svg'), svg)
    const catalog = await loadCatalog(good)
    expect(catalog.icons).toEqual({ 'test-camera': `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}` })
    await expect(loadCatalog(await catalogWith(withIcon('icon.png')))).rejects.toThrow(/Cannot read the icon/u)
    const big = await catalogWith(withIcon('icon.png'))
    await writeFile(join(big, 'test-camera', 'icon.png'), new Uint8Array(MAX_ICON_BYTES + 1))
    await expect(loadCatalog(big)).rejects.toThrow(/at most 16384 fit/u)
    for (const bad of ['<svg><script>alert(1)</script></svg>', '<svg onload="x()"></svg>', '<svg><image href="https://example.test/a.png"/></svg>']) {
      const scripted = await catalogWith(withIcon('icon.svg'))
      await writeFile(join(scripted, 'test-camera', 'icon.svg'), bad)
      await expect(loadCatalog(scripted)).rejects.toThrow(/scripts or external references/u)
    }
  })

  it('rejects a guide whose name differs from its add-on id, and a guide without frontmatter', async () => {
    const path = await catalogWith(() => {})
    await writeFile(join(path, 'test-rig', 'SKILL.md'), '---\nname: rig\ndescription: x\n---\nbody\n')
    await expect(loadCatalog(path)).rejects.toThrow(/name rig must equal the add-on id test-rig/u)
    await writeFile(join(path, 'test-rig', 'SKILL.md'), '# no frontmatter\n')
    await expect(loadCatalog(path)).rejects.toThrow(GameAddonCatalogError)
    await expect(loadCatalog(path)).rejects.toMatchObject({ name: 'GameAddonCatalogError', code: 'GAME_ADDON_CATALOG_INVALID' })
  })

  it('rejects an unreadable catalog folder', async () => {
    await expect(loadCatalog('/nonexistent/catalog')).rejects.toThrow(/Cannot read the add-on catalog/u)
  })

  it('rejects a guide that links a file its folder does not have, since its readers would find nothing there', async () => {
    const path = await catalogWith(() => {})
    await writeFile(join(path, 'test-rig', 'SKILL.md'), '---\nname: test-rig\ndescription: x\n---\nNames are in [references/names.md](references/names.md).\n')
    await expect(loadCatalog(path)).rejects.toThrow(/test-rig.SKILL\.md links references\/names\.md, which cannot be read/u)
    await mkdir(join(path, 'test-rig', 'references'))
    await writeFile(join(path, 'test-rig', 'references', 'names.md'), 'rigs\n')
    expect((await loadCatalog(path)).entries).toHaveLength(4)
  })
})

describe('guideReferences', () => {
  it('lists each references/ file a guide names once, in the order of first mention', () => {
    expect(guideReferences('See [references/a.md](references/a.md), then `references/b-2.md` and references/a.md; not references/c.txt or ../references.')).toEqual(['references/a.md', 'references/b-2.md'])
    expect(guideReferences('No links.')).toEqual([])
  })
})

describe('loadGuides', () => {
  async function guideAt(name: string, body = '# Guide\n'): Promise<string> {
    const folder = join(dir!.root, 'guides', name)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: The ${name} guide.\n---\n\n${body}`)
    return join(folder, 'SKILL.md')
  }

  it('loads guides by the name in their frontmatter, in order, with their folders', async () => {
    const catalog = await loadCatalog(await catalogWith(() => {}))
    const look = await guideAt('game-look')
    const sound = await guideAt('game-sound')
    const guides = await loadGuides([look, sound], catalog)
    expect([...guides.keys()]).toEqual(['game-look', 'game-sound'])
    expect(guides.get('game-look')).toEqual({ name: 'game-look', description: 'The game-look guide.', body: '\n# Guide\n', folder: join(dir!.root, 'guides', 'game-look') })
    expect(await loadGuides([], catalog)).toEqual(new Map())
  })

  it('rejects a relative or unreadable path, a name that an add-on or another guide has, and a missing linked file', async () => {
    const catalog = await loadCatalog(await catalogWith(() => {}))
    await expect(loadGuides(['guides/game-look/SKILL.md'], catalog)).rejects.toThrow(/must be absolute/u)
    await expect(loadGuides([join(dir!.root, 'missing.md')], catalog)).rejects.toThrow(/Cannot read the guide/u)
    await expect(loadGuides([await guideAt('test-camera')], catalog)).rejects.toThrow(/name test-camera is a catalog add-on's id/u)
    const look = await guideAt('game-look')
    await expect(loadGuides([look, look], catalog)).rejects.toThrow(/another guide is named game-look/u)
    await expect(loadGuides([await guideAt('Game Look')], catalog)).rejects.toThrow(/must be kebab-case/u)
    await expect(loadGuides([await guideAt('game-feel', 'See references/feel.md.\n')], catalog)).rejects.toThrow(/links references\/feel\.md, which cannot be read/u)
  })
})

describe('parseGuide', () => {
  it('splits frontmatter and body as skill files are read, with CRLF line ends', () => {
    expect(parseGuide('---\r\nname: x\r\ndescription: "Does: things"\r\n---\r\n\r\n# X\r\n', 'x')).toEqual({ name: 'x', description: 'Does: things', body: '\r\n# X\r\n' })
    expect(() => parseGuide('---\nname: x\n', 'x')).toThrow(/does not close/u)
    expect(() => parseGuide('---\nname: [\n---\n', 'x')).toThrow(/invalid YAML/u)
    expect(() => parseGuide('---\nname: x\n---\n', 'x')).toThrow(/needs string name and description/u)
  })
})

describe('searchCatalog', () => {
  it('ranks by id and title over tags over descriptions, filters by host and stage, and lists everything without words', async () => {
    const catalog = await loadCatalog(await catalogWith(() => {}))
    expect(searchCatalog(catalog.entries, { text: 'camera' }).map(entry => entry.id)).toEqual(['other-camera', 'test-camera'])
    expect(searchCatalog(catalog.entries, { text: 'I need a smoothing camera for my game' }).map(entry => entry.id)).toEqual(['test-camera', 'other-camera'])
    expect(searchCatalog(catalog.entries, { text: 'procedural' }).map(entry => entry.id)).toEqual(['test-trees'])
    expect(searchCatalog(catalog.entries, { text: 'rigging characters' }).map(entry => entry.id)).toEqual(['test-rig'])
    expect(searchCatalog(catalog.entries, { text: 'zzz' })).toEqual([])
    expect(searchCatalog(catalog.entries, { host: 'blender' }).map(entry => entry.id)).toEqual(['test-rig', 'test-trees'])
    expect(searchCatalog(catalog.entries, { stage: 'polish' }).map(entry => entry.id)).toEqual(['other-camera', 'test-camera'])
    expect(searchCatalog(catalog.entries, { text: 'the and plugin' })).toHaveLength(4)
  })

  it('keeps to the application that a query names, unless the query names both or host names one', async () => {
    const catalog = await loadCatalog(await catalogWith(() => {}))
    const ids = (text: string, host?: 'godot' | 'blender'): string[] => searchCatalog(catalog.entries, { text, ...host === undefined ? {} : { host } }).map(entry => entry.id)
    for (const text of ['blender', 'Blender add-ons', 'blender addons', 'a blender add on', 'Blender 5 add-ons', 'blender add\u2011ons', 'Blender 5.2 add\u2013ons']) {
      expect(ids(text), text).toEqual(['test-rig', 'test-trees'])
    }
    expect(ids('godot 4.7 plugins')).toEqual(['other-camera', 'test-camera'])
    expect(ids('godot plugins')).toEqual(['other-camera', 'test-camera'])
    expect(ids('blender rigging')).toEqual(['test-rig'])
    expect(ids('blender camera')).toEqual([])
    expect(ids('godot blender')).toHaveLength(4)
    expect(ids('blender', 'godot')).toEqual(['other-camera', 'test-camera'])
    // An id names its add-on within the filter that host sets; outside it, the id's words rank that application's add-ons.
    expect(ids('test-rig', 'blender')).toEqual(['test-rig'])
    expect(ids('test-rig', 'godot')).toEqual(['test-camera', 'other-camera'])
  })
})

describe('queryTerms', () => {
  it('leaves out common words, reads add-ons as one word, and names the one application a query names', () => {
    expect(queryTerms('Blender add-ons for my game')).toEqual({ words: [], host: 'blender' })
    expect(queryTerms('godot-state-charts')).toEqual({ words: ['state', 'charts'], host: 'godot' })
    expect(queryTerms('export from blender to godot')).toEqual({ words: ['export', 'from'] })
    expect(queryTerms('add on top of the addons, an address')).toEqual({ words: ['top', 'address'] })
    // A possessive ending leaves no word of one letter, which would rank every add-on with a word that starts with it.
    expect(queryTerms('Godot\'s dialogue and Blender’s rigs')).toEqual({ words: ['dialogue', 'rigs'] })
    expect(queryTerms('Blender\'s add-ons')).toEqual({ words: [], host: 'blender' })
    // A version ranks nothing, and a dash of any kind joins add-ons into one word; a word of digits and letters ranks.
    expect(queryTerms('Godot 4.7 add\u2011ons')).toEqual({ words: [], host: 'godot' })
    expect(queryTerms('add\u2014ons for a 2d platformer')).toEqual({ words: ['2d', 'platformer'] })
    expect(queryTerms('  ')).toEqual({ words: [] })
  })
})
