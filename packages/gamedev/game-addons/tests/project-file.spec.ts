/**
 * Enabling and disabling add-ons in `project.godot` while every other line stays as it was, and undoing an edit later
 * while keeping what others changed meanwhile.
 */
import { describe, expect, it } from 'vitest'
import { GameAddonError } from '../src/errors.ts'
import { dictionaryEntries, dictionaryLiteral, godotString, packedStrings, projectChanges, ProjectFile, revertEdit } from '../src/project-file.ts'
import { PROJECT_GODOT } from './fixtures.ts'

/** Apply an edit to a text. */
function edited(text: string, edit: (file: ProjectFile) => void): string {
  const file = new ProjectFile(text)
  edit(file)
  return file.toString()
}

/** Enable a camera add-on the way the installer does. */
function enableCamera(file: ProjectFile): void {
  file.enablePlugin('res://addons/cam/plugin.cfg')
  file.addAutoload('Cam', 'res://addons/cam/cam.gd')
  file.set('cam', 'general/smoothing', 'true')
}

describe('ProjectFile', () => {
  it('adds a plugin, an autoload, and a setting in new sections at the end, and removes them back to the original text', () => {
    const file = new ProjectFile(PROJECT_GODOT)
    expect(file.enablePlugin('res://addons/a/plugin.cfg')).toBe(true)
    expect(file.enablePlugin('res://addons/a/plugin.cfg')).toBe(false)
    file.addAutoload('Manager', 'res://addons/a/manager.gd')
    file.set('a_plugin', 'general/speed', '3')
    expect(file.toString()).toBe(`${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/a/plugin.cfg")\n\n[autoload]\n\nManager="*res://addons/a/manager.gd"\n\n[a_plugin]\n\ngeneral/speed=3\n`)
    expect(file.editorPlugins()).toEqual(['res://addons/a/plugin.cfg'])
    expect(file.autoload('Manager')).toBe('res://addons/a/manager.gd')
    expect(file.get('a_plugin', 'general/speed')).toBe('3')
    expect(file.disablePlugin('res://addons/a/plugin.cfg')).toBe(true)
    expect(file.disablePlugin('res://addons/a/plugin.cfg')).toBe(false)
    expect(file.remove('autoload', 'Manager')).toBe(true)
    expect(file.remove('a_plugin', 'general/speed')).toBe(true)
    expect(file.remove('a_plugin', 'general/speed')).toBe(false)
    expect(file.toString()).toBe(PROJECT_GODOT)
  })

  it('keeps other plugins and appends to existing sections, after values that span lines', () => {
    const text = `${PROJECT_GODOT}\n[autoload]\n\nGame="*res://game.gd"\n\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/x/plugin.cfg")\n`
    const file = new ProjectFile(text)
    file.enablePlugin('res://addons/y/plugin.cfg')
    file.addAutoload('Y', 'res://addons/y/y.gd')
    file.set('input', 'dash', '{\n"deadzone": 0.5\n}'.replaceAll('\n', ' '))
    expect(file.toString()).toContain('Game="*res://game.gd"\nY="*res://addons/y/y.gd"\n')
    expect(file.toString()).toContain('enabled=PackedStringArray("res://addons/x/plugin.cfg", "res://addons/y/plugin.cfg")')
    expect(file.toString()).toContain('"events": [Object(InputEventKey,"keycode":32)]\n}\ndash={ "deadzone": 0.5 }\n')
    expect(file.get('input', 'jump')).toBe('{\n"deadzone": 0.5,\n"events": [Object(InputEventKey,"keycode":32)]\n}')
    file.disablePlugin('res://addons/y/plugin.cfg')
    expect(file.editorPlugins()).toEqual(['res://addons/x/plugin.cfg'])
  })

  it('keeps the other plugins of every list form that Godot reads, and writes the list as the editor does', () => {
    const forms = [
      'PackedStringArray("res://addons/x/plugin.cfg")', 'PackedStringArray(\n"res://addons/x/plugin.cfg",\n)', 'PoolStringArray( "res://addons/x/plugin.cfg" )',
      'StringArray("res://addons/x/plugin.cfg")', '["res://addons/x/plugin.cfg"]', '[ "res://addons/x/plugin.cfg", ]', 'Array[String](["res://addons/x/plugin.cfg"])',
    ]
    for (const form of forms) {
      const file = new ProjectFile(`${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=${form}\n`)
      expect(file.enablePlugin('res://addons/y/plugin.cfg')).toBe(true)
      expect(file.get('editor_plugins', 'enabled')).toBe('PackedStringArray("res://addons/x/plugin.cfg", "res://addons/y/plugin.cfg")')
    }
  })

  it('refuses to change, or to undo a change of, a plugin list that it cannot read, which an edit would lose', () => {
    const unreadable = `${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/x/plugin.cfg" "res://addons/z/plugin.cfg")\n`
    const refusal = new GameAddonError(
      '[editor_plugins] enabled in project.godot is not a list of plugin paths that WASD Engine reads, so it cannot change without losing '
        + 'the editor plugins it enables; write it as a PackedStringArray of their plugin.cfg paths, as Godot\'s editor does, and try again.',
      'GAME_ADDON_CONFLICT',
    )
    const file = new ProjectFile(unreadable)
    expect(() => file.enablePlugin('res://addons/y/plugin.cfg')).toThrow(refusal)
    expect(() => file.disablePlugin('res://addons/x/plugin.cfg')).toThrow(refusal)
    expect(() => file.editorPlugins()).toThrow(expect.objectContaining({ name: 'GameAddonError', code: 'GAME_ADDON_CONFLICT' }))
    expect(file.toString()).toBe(unreadable)
    // Someone wrote such a list after an installation enabled its plugin: undoing the installation leaves the list alone.
    const enabled = edited(PROJECT_GODOT, (edit) => { edit.enablePlugin('res://addons/y/plugin.cfg') })
    const theirs = enabled.replace('enabled=PackedStringArray("res://addons/y/plugin.cfg")', 'enabled=PackedStringArray("res://addons/y/plugin.cfg" "res://addons/z/plugin.cfg")')
    expect(() => revertEdit(theirs, PROJECT_GODOT, enabled)).toThrow(refusal)
  })

  it('replaces a key\'s value in place and keeps CRLF line ends', () => {
    const file = new ProjectFile('config_version=5\r\n\r\n[a]\r\n\r\nkey=1\r\nother=2\r\n')
    file.set('a', 'key', '7')
    expect(file.toString()).toBe('config_version=5\r\n\r\n[a]\r\n\r\nkey=7\r\nother=2\r\n')
  })

  it('reads an autoload without the singleton mark and treats a section that names a value as a key, not a header', () => {
    const file = new ProjectFile('[autoload]\n\nPlain="res://plain.gd"\nOdd=[1, 2]\n\n[x]\nv="[not]"\n')
    expect(file.autoload('Plain')).toBe('res://plain.gd')
    expect(file.autoload('Odd')).toBeUndefined()
    expect(file.autoload('Missing')).toBeUndefined()
    expect(file.get('x', 'v')).toBe('"[not]"')
  })

  it('keeps a section that still holds a comment when its last key goes', () => {
    const file = new ProjectFile('[a]\n\n; keep me\nkey=1\n')
    file.remove('a', 'key')
    expect(file.toString()).toBe('[a]\n\n; keep me\n')
  })

  it('writes an empty file\'s first section without leading blank lines', () => {
    const file = new ProjectFile('')
    file.set('s', 'k', '1')
    expect(file.toString()).toBe('[s]\n\nk=1\n')
  })
})

describe('Undoing an edit', () => {
  const start = `${PROJECT_GODOT}\n[editor_plugins]\n\nenabled=PackedStringArray("res://addons/mine/plugin.cfg")\n\n[cam]\n\ngeneral/smoothing=false\n`

  it('lists the keys an edit added, changed, and removed, with both values', () => {
    const after = edited(start, (file) => {
      enableCamera(file)
      file.remove('application', 'config/name')
    })
    expect(projectChanges(start, after)).toEqual([
      { section: 'application', key: 'config/name', before: '"Test Game"', after: undefined },
      { section: 'editor_plugins', key: 'enabled', before: 'PackedStringArray("res://addons/mine/plugin.cfg")', after: 'PackedStringArray("res://addons/mine/plugin.cfg", "res://addons/cam/plugin.cfg")' },
      { section: 'cam', key: 'general/smoothing', before: 'false', after: 'true' },
      { section: 'autoload', key: 'Cam', before: undefined, after: '"*res://addons/cam/cam.gd"' },
    ])
    expect(projectChanges(start, start)).toEqual([])
    expect(new ProjectFile('a=1\n[s]\nk=2\nk=3\n').keys()).toEqual([{ section: '', key: 'a', value: '1' }, { section: 's', key: 'k', value: '2' }])
  })

  it('brings the text before the edit back byte for byte when nobody changed the file since', () => {
    const disabled = edited(edited(start, enableCamera), file => file.remove('cam', 'general/smoothing'))
    const enabled = edited(start, enableCamera)
    expect(revertEdit(enabled, start, enabled)).toBe(start)
    // The keys that a removal took out come back in their places, not at the end of the file.
    expect(revertEdit(disabled, enabled, disabled)).toBe(enabled)
  })

  it('keeps what others changed after the edit, in other keys, in the same keys, and in the plugin list', () => {
    const enabled = edited(start, enableCamera)
    const theirs = edited(enabled, (file) => {
      file.set('display', 'window/size/viewport_width', '1920')
      file.enablePlugin('res://addons/theirs/plugin.cfg')
      file.set('cam', 'general/smoothing', '"theirs"')
    })
    const reverted = new ProjectFile(revertEdit(theirs, start, enabled))
    expect(reverted.editorPlugins()).toEqual(['res://addons/mine/plugin.cfg', 'res://addons/theirs/plugin.cfg'])
    expect(reverted.autoload('Cam')).toBeUndefined()
    expect(reverted.get('cam', 'general/smoothing')).toBe('"theirs"')
    expect(reverted.get('display', 'window/size/viewport_width')).toBe('1920')
  })

  it('puts back a value that spans lines, with the file\'s CRLF line ends', () => {
    const before = 'config_version=5\r\n\r\n[importer_defaults]\r\n\r\nscene={\r\n"nodes/root_type": "Node3D"\r\n}\r\n'
    const after = edited(before, (file) => { file.set('importer_defaults', 'scene', '{"import_script/path": "res://x.gd"}') })
    expect(after).toBe('config_version=5\r\n\r\n[importer_defaults]\r\n\r\nscene={"import_script/path": "res://x.gd"}\r\n')
    const theirs = `${after}\r\n[display]\r\n\r\nwindow/vsync=false\r\n`
    expect(revertEdit(theirs, before, after)).toBe(`${before}\r\n[display]\r\n\r\nwindow/vsync=false\r\n`)
  })
})

describe('Godot literals', () => {
  it('quotes strings and reads the string lists that Godot reads as a PackedStringArray, with escapes', () => {
    expect(godotString('a "b" \\c')).toBe('"a \\"b\\" \\\\c"')
    expect(packedStrings('PackedStringArray("a", "b \\"q\\"")')).toEqual(['a', 'b "q"'])
    expect(packedStrings('PackedStringArray("a, (b)", )')).toEqual(['a, (b)'])
    expect(packedStrings(' PackedStringArray() ')).toEqual([])
    expect(packedStrings('PoolStringArray("a")')).toEqual(['a'])
    expect(packedStrings('["a", "b"]')).toEqual(['a', 'b'])
    expect(packedStrings('[]')).toEqual([])
    expect(packedStrings('Array[ String ]( [ "a" ] )')).toEqual(['a'])
    expect(packedStrings('["a\\tb", "c\\\\u", "\\q"]')).toEqual(['a\tb', 'c\\u', 'q'])
    // Godot reads none of these as a list of strings, so they hold no plugin list that an edit could keep.
    for (const value of ['', '"a"', 'PackedStringArray("a" "b")', 'PackedStringArray("a",, "b")', 'PackedStringArray(,)', '[1]', '[&"a"]', 'Array[StringName]([&"a"])', 'PackedInt32Array(1)']) {
      expect(packedStrings(value)).toBeUndefined()
    }
    // A character named by its code, with `\u` or `\U`, is refused rather than written back as other text.
    expect(packedStrings('PackedStringArray("res://addons/\\u00e9/plugin.cfg")')).toBeUndefined()
    expect(packedStrings('["\\U0000e9"]')).toBeUndefined()
  })

  it('reads a Dictionary\'s entries on one line or several, past commas and colons inside strings and brackets', () => {
    expect(dictionaryEntries('{"import_script/path": "res://a.gd"}')).toEqual([{ key: '"import_script/path"', value: '"res://a.gd"' }])
    const text = '{\n"nodes/root_type": "Node3D",\n"note": "a, b: \\"c\\"",\n"list": [1, {"x": 2}],\n"v": Vector3(1, 2, 3),\n}'
    expect(dictionaryEntries(text)).toEqual([
      { key: '"nodes/root_type"', value: '"Node3D"' },
      { key: '"note"', value: '"a, b: \\"c\\""' },
      { key: '"list"', value: '[1, {"x": 2}]' },
      { key: '"v"', value: 'Vector3(1, 2, 3)' },
    ])
    expect(dictionaryEntries('{}')).toEqual([])
    expect(dictionaryEntries('true')).toBeUndefined()
    expect(dictionaryEntries('{"no colon"}')).toBeUndefined()
    expect(dictionaryLiteral([{ key: '"a"', value: '1' }, { key: '"b"', value: '"x"' }])).toBe('{\n"a": 1,\n"b": "x"\n}')
    expect(dictionaryLiteral([])).toBe('{}')
  })
})
