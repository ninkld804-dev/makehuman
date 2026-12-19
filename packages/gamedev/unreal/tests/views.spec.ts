/**
 * The choice of engines shows Epic's license for WASD Engine's own build before and after it is installed, with the
 * download's size and progress; the Game tab shows what keeps a game from starting.
 */
import { describe, expect, it } from 'vitest'
import type { UnrealEngine } from '../src/engine.ts'
import { EPIC_TERMS } from '../src/own-build.ts'
import { engineView, runtimeView } from '../src/views.ts'
import { fakePlatform } from './fake-unreal.ts'

const ENGINE: UnrealEngine = { platform: fakePlatform('mac', '/'), root: '/e', version: '5.9.0', build: '1' }
const OWN: UnrealEngine = {
  ...ENGINE,
  own: { release: '5.9.0-wasd.1', plugins: new Set(), runtimePlugins: new Set(), gamePlugins: new Set(), shaderPlugins: [], developerDirs: { Libraries: '', Source: '' } },
}

describe('the views of the installation', () => {
  it('shows Epic\'s license with WASD Engine\'s own build alone', () => {
    expect(engineView({ state: 'ready', engine: ENGINE, plugin: '/p' }, '5.9')).toEqual({ id: 'unreal', version: '5.9.0', state: 'ready' })
    expect(engineView({ state: 'ready', engine: OWN, plugin: '/p' }, '5.9')).toEqual({ id: 'unreal', version: '5.9.0', state: 'ready', terms: EPIC_TERMS })
    expect(engineView({ state: 'missing', needs: 'agreement' }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'missing', needs: 'agreement', terms: EPIC_TERMS })
    expect(engineView({ state: 'missing', needs: 'agreement', bytes: 4e9 }, '5.9')).toMatchObject({ terms: EPIC_TERMS, downloadBytes: 4e9 })
    expect(engineView({ state: 'missing', needs: 'xcode' }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'missing', needs: 'xcode' })
  })

  it('shows an installation on its way as missing or installing, with its progress', () => {
    expect(engineView({ state: 'downloadable' }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'missing' })
    expect(engineView({ state: 'uncompiled', engine: ENGINE }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'missing' })
    expect(engineView({ state: 'installing', phase: 'downloading', receivedBytes: 1, totalBytes: 2 }, '5.9')).toEqual({
      id: 'unreal', version: '5.9', state: 'installing', progress: { phase: 'downloading', receivedBytes: 1, totalBytes: 2 },
    })
    expect(engineView({ state: 'failed', message: 'why' }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'failed', message: 'why' })
    expect(engineView({ state: 'unsupported' }, '5.9')).toEqual({ id: 'unreal', version: '5.9', state: 'unsupported' })
  })

  it('tells the Game tab what keeps a game from starting', () => {
    expect(runtimeView({ state: 'ready', engine: OWN, plugin: '/p' }, '5.9')).toEqual({ kind: 'unreal', state: 'ready', version: '5.9.0', windowless: true, commandModifier: 'meta' })
    expect(runtimeView({ state: 'downloadable' }, '5.9')).toMatchObject({ kind: 'unreal', state: 'missing', message: expect.stringContaining('about to download') as string })
    expect(runtimeView({ state: 'missing', needs: 'agreement' }, '5.9')).toMatchObject({ state: 'missing', message: expect.stringContaining('Epic\'s license') as string })
    expect(runtimeView({ state: 'installing', phase: 'extracting' }, '5.9')).toMatchObject({ state: 'installing' })
  })
})
