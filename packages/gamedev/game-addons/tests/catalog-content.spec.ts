/**
 * The add-on catalog that WASD Engine ships, beside the gamedev preset in the Web app bundle: every entry loads, was
 * verified with the shipped runtimes, has a smoke test for the end-to-end suite, an icon for the Add-ons dialog, and a
 * guide whose skill tool result fits under the gamedev preset's tool-result pruner threshold, so a long Session never
 * trims a guide. The system prompt section that lists the entries stays within its budget, and the asset packs and MPFB
 * are the bundled entries, whose archives the Desktop app ships.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderSkillContent } from '@deepseek-ai/dsh-skill'
import { describe, expect, it } from 'vitest'
import { GUIDE_FILE, loadCatalog, parseGuide } from '../src/catalog.ts'
import { sessionPrompt } from '../src/prompt.ts'
import { BUNDLED_SKILLS_DIR, CATALOG_DIR, ICON_NOTICES, SMOKE_DIR, SmokeSpec } from './shipped-catalog.ts'

/**
 * The catalog folder inside the Windows app, which its installer puts under the user's `AppData\Local\Programs`, for a
 * user name of 20 characters, the longest a local Windows account takes: the longest default folder of an installed
 * app, 26 characters longer than the macOS app's in `/Applications`. The skill tool result names it.
 */
const INSTALLED_CATALOG = 'C:\\Users\\abcdefghijklmnopqrst\\AppData\\Local\\Programs\\WASD Engine\\resources\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-web-app\\wasdengine\\addons'
/** `thresholdChars` of the gamedev preset's tool-result pruner (`wasdengine/gamedev.cordis.patch.yml`). */
const PRUNER_THRESHOLD = 8192
/** Longest skill description the Session catalog shows (`dsh-tool-skill`'s `catalogDescriptionMaxLength`). */
const DESCRIPTION_LIMIT = 500
/** Characters of the Game add-ons section that every request carries; a catalog past it needs a shorter listing. */
const SECTION_BUDGET = 8000
/**
 * Entries whose own image may not stand in the dialog: a trademark logo (Extra Import Hints, GdUnit4, YATI), the Kenney
 * wordmark (the three starter kits), listing art without a license (VRM), or a logo under a license that forbids
 * changes, such as scaling it to an icon (Maaack's Menus Template, CC BY-NC-ND).
 */
const NO_USABLE_IMAGE: readonly string[] = [
  'extra-import-hints',
  'gdunit4',
  'maaacks-menus-template',
  'starter-kit-3d-platformer',
  'starter-kit-fps',
  'starter-kit-racing',
  'vrm',
  'yati',
]
/** Entries whose repository holds no icon at the pinned version. */
const NO_IMAGE_PUBLISHED: readonly string[] = [
  'active-ragdoll',
  'mirror3d',
  'simple-grass-textured',
  'trail-renderer',
  'voronoi-shatter',
]

describe('the shipped add-on catalog', () => {
  it('loads, with each entry verified on Godot 4.8 or bpy 5.3.1 and a smoke test of its own', async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    expect(catalog.entries.length).toBeGreaterThan(0)
    const smokes = new Set(await readdir(SMOKE_DIR))
    for (const entry of catalog.entries) {
      if (entry.host === 'godot') expect(entry.verified.godot, entry.id).toBe('4.8')
      else expect(entry.verified.bpy, entry.id).toBe('5.3.1')
      expect(smokes.has(entry.id), `${entry.id} smoke test`).toBe(true)
      const spec = SmokeSpec.parse(JSON.parse(await readFile(join(SMOKE_DIR, entry.id, 'smoke.json'), 'utf8')))
      expect(spec.run === 'blender', `${entry.id} smoke runner`).toBe(entry.host === 'blender')
      expect(spec.expect.join('\n'), `${entry.id} smoke markers`).toContain(`SMOKE_PASS ${entry.id}`)
      if (spec.files !== undefined) expect(smokes.has(spec.files), `${entry.id} smoke files from ${spec.files}`).toBe(true)
      // A smoke test may ask for other add-ons beside its own: Godot ones, since they share its project.
      for (const other of spec.with ?? []) expect([entry.host, other === entry.id ? undefined : catalog.get(other)?.host], `${entry.id} smoke test with ${other}`).toEqual(['godot', 'godot'])
    }
    expect([...smokes].filter(id => catalog.get(id) === undefined), 'smoke tests without an entry').toEqual([])
  })

  it('gives the Add-ons dialog an icon for each entry that may use one, each with its notice in ICONS.md', async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    // The entries of the two lists above show a letter tile; every other entry has an icon.
    expect(catalog.entries.filter(entry => entry.icon === undefined).map(entry => entry.id).sort())
      .toEqual([...NO_USABLE_IMAGE, ...NO_IMAGE_PUBLISHED].sort())
    const withIcons = catalog.entries.filter(entry => entry.icon !== undefined).map(entry => entry.id)
    expect(Object.keys(catalog.icons).sort()).toEqual(withIcons.sort())
    const notices = await readFile(join(CATALOG_DIR, ICON_NOTICES), 'utf8')
    for (const entry of catalog.entries) {
      const icon = entry.icon
      if (icon === undefined) continue
      if (icon.license !== 'CC0-1.0' && icon.license !== 'Unlicense') expect(icon.copyright, `${entry.id} icon copyright`).toBeDefined()
      expect(notices, `${entry.id} icon notice`).toContain(`| ${entry.title} | \`${entry.id}/${icon.file}\` | ${icon.license} | ${icon.copyright ?? '—'} | <${icon.source}> |`)
    }
  })

  it("gives WASD Engine's own add-ons a Lucide icon each, with a stroke color of its own", async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    const own = catalog.entries.filter(entry => entry.id.startsWith('wasd-'))
    expect(own.length).toBeGreaterThan(0)
    // One icon of a released Lucide version, named by the address its file is read from.
    const lucide = /^https:\/\/raw\.githubusercontent\.com\/lucide-icons\/lucide\/\d+\.\d+\.\d+\/icons\/[a-z0-9-]+\.svg$/u
    for (const entry of own) {
      expect(entry.icon, entry.id).toMatchObject({ file: 'icon.svg', license: 'ISC' })
      expect(entry.icon?.source, entry.id).toMatch(lucide)
      // The dialog draws an icon as an image, where currentColor is black and would vanish on the dark theme.
      expect(await readFile(join(catalog.folder(entry.id), 'icon.svg'), 'utf8'), entry.id).toMatch(/stroke="#[0-9a-f]{6}"/u)
    }
    expect(new Set(own.map(entry => entry.icon?.source)).size).toBe(own.length)
  })

  it('returns each guide through the skill tool within the pruner threshold, under a name no bundled skill takes', async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    const bundled = new Set(await readdir(BUNDLED_SKILLS_DIR))
    for (const entry of catalog.entries) {
      expect(bundled.has(entry.id), `${entry.id} is a bundled skill name`).toBe(false)
      const path = join(catalog.folder(entry.id), GUIDE_FILE)
      const guide = parseGuide(await readFile(path, 'utf8'), path)
      expect(guide.description.length, `${entry.id} description`).toBeLessThanOrEqual(DESCRIPTION_LIMIT)
      const result = renderSkillContent({
        name: entry.id,
        provider: 'game-addons',
        resourceBase: { kind: 'directory', path: `${INSTALLED_CATALOG}\\${entry.id}` },
        content: guide.body,
      })
      // The pruner trims only a result longer than the threshold, counted in code points.
      expect(Array.from(result).length, `${entry.id} skill tool result`).toBeLessThanOrEqual(PRUNER_THRESHOLD)
    }
  })

  it('bundles the asset packs and MPFB, whose archives the Desktop app ships, and no other entry', async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    expect(catalog.entries.filter(entry => entry.bundled === true).map(entry => entry.id).sort())
      .toEqual(['mpfb', 'universal-animation-library', 'universal-animation-library-2'])
  })

  it('lists every entry in the system prompt section within its budget', async () => {
    const catalog = await loadCatalog(CATALOG_DIR)
    const section = sessionPrompt(catalog.entries)
    for (const entry of catalog.entries) expect(section, entry.id).toContain(`\n- ${entry.id}${entry.host === 'blender' ? ' (Blender)' : ''}: ${entry.cue}`)
    expect(section.length).toBeLessThanOrEqual(SECTION_BUDGET)
  })
})
