/**
 * The native extensions as `wasdengine/voice-extensions/package.py` lays them out, for the specs: `addons/wasd_native/`
 * with an extension file for TwoVoip and one for webrtc-native, each naming a macOS framework and a Windows DLL in its
 * `[libraries]` section, those libraries, and a README.md whose text tells one copy from another.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NATIVE_DIR } from '../src/native-extensions.ts'

/** Each extension's folder in `addons/wasd_native/`, which names its `.gdextension` file, and its libraries' prefix. */
const COMPONENTS = [['twovoip', 'libtwovoip'], ['webrtc', 'libwebrtc_native']] as const

/**
 * The paths in `addons/wasd_native/` of the libraries that an extension file names.
 * @param folder - the extension's folder, `twovoip` or `webrtc`.
 * @returns the macOS framework, a folder, and the Windows DLL.
 */
export function nativeLibraries(folder: (typeof COMPONENTS)[number][0]): readonly [string, string] {
  const prefix = COMPONENTS.find(([name]) => name === folder)?.[1] ?? folder
  return [`${folder}/lib/${prefix}.macos.template_release.universal.framework`, `${folder}/lib/${prefix}.windows.template_release.x86_64.dll`]
}

/**
 * Write `addons/wasd_native/` into a folder.
 * @param root - absolute folder that gets `addons/`.
 * @param marker - the README.md's text.
 */
export async function writeNativeExtensions(root: string, marker = 'v1'): Promise<void> {
  const dir = join(root, NATIVE_DIR)
  for (const [folder, prefix] of COMPONENTS) {
    const [framework, dll] = nativeLibraries(folder)
    await mkdir(join(dir, framework, 'Resources'), { recursive: true })
    await writeFile(join(dir, framework, `${prefix}.macos.template_release.universal.dylib`), 'mach-o')
    await writeFile(join(dir, dll), 'pe')
    await writeFile(join(dir, `${folder}.gdextension`), [
      '[configuration]', '', `entry_symbol = "${folder}_init"`, 'compatibility_minimum = "4.5"', 'reloadable = false', '',
      '[libraries]', '', `macos.release = "${framework}"`, `windows.release.x86_64 = "${dll}"`, '',
    ].join('\n'))
  }
  await writeFile(join(dir, 'README.md'), marker)
}
