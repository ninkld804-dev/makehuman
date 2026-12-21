/** The real downloader with the real unpack: a small runtime archive is downloaded, checked, unpacked with tar, and started. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeBlenderSetupHost, resolveWorkerLaunch } from '../src/environment.ts'
import { BpyRuntimeDownloader, DOWNLOADS_FOLDER } from '../src/runtime-download.ts'
import type { BlenderServerOptions } from '../src/types.ts'

const posix = process.platform === 'win32' ? describe.skip : describe
const sha = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')
let root: string

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'blender-install-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

posix('installing the runtime from its download', () => {
  it('downloads, checks, unpacks, and deletes the archive, then reuses the unpacked runtime without the network', async () => {
    const platform = process.platform
    const arch = process.arch
    const stage = join(root, 'stage')
    await mkdir(join(stage, 'python', 'bin'), { recursive: true })
    await writeFile(join(stage, 'python', 'bin', 'python3'), '#!/bin/sh\n')
    await chmod(join(stage, 'python', 'bin', 'python3'), 0o755)
    await writeFile(join(stage, 'runtime.json'), JSON.stringify({
      format: 1, version: '9.9-test', bpy: '5.2.3', python: '3.13.18', platform, arch, executable: 'python/bin/python3', sha256: {},
    }))
    const archive = join(root, 'runtime.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', stage, 'python', 'runtime.json'])
    const bytes = await readFile(archive)
    const manifest = JSON.stringify({
      format: 1, version: '9.9-test', bpy: '5.2.3',
      artifacts: { [`${platform}-${arch}`]: { url: 'https://example.test/runtime.tar.gz', bytes: bytes.length, sha256: sha(bytes) } },
    })
    const dataRoot = join(root, 'data')
    const options: BlenderServerOptions = {
      dataRoot, backend: 'auto', bpyVersion: '5.2.3', pythonVersion: '3.13', uvPath: '', blenderPath: '', startupTimeoutMs: 30_000, firstStartupTimeoutMs: 180_000,
      requestTimeoutMs: 600_000, toolCallTimeoutMs: 900_000, graceMs: 3000, maxLogBytes: 65_536, maxWorkers: 4, workerMemoryBytes: 0,
      workerCores: 0, minAvailableMemoryBytes: 0, workerIdleTimeoutMs: 600_000, workerReclaimIdleMs: 120_000, addonStore: '', maxScripts: 2,
      scriptMemoryBytes: 0, scriptCores: 0, keptScriptResults: 20, scriptLogBytes: 1024 * 1024, executePreviewEdge: 512,
      executePreviewMaxEdge: 768, modelTimeoutMs: 300_000, modelPictureEdge: 384, sheetMaxPixels: 1_150_000, modelUploads: false,
      runtimeDownload: true, runtimeVersion: '9.9-test', runtimeManifestUrl: 'https://example.test/manifest.json', runtimeManifestSha256: sha(manifest),
    }
    let requests = 0
    let online = true
    const downloader = new BpyRuntimeDownloader(options, {
      runtimes: new Map([[`${platform}-${arch}`, 'python/bin/python3']]),
      host: {
        async fetch(url) {
          requests += 1
          if (!online) throw new TypeError('fetch failed')
          return new Response(url.endsWith('manifest.json') ? manifest : bytes)
        },
        rename: async (from, to) => { await rename(from, to) },
        wait: async () => {},
      },
    })
    const host = nodeBlenderSetupHost(65_536)
    const none = join(root, 'no-runtime')
    const first = await resolveWorkerLaunch(options, '/w.py', none, host, new AbortController().signal, downloader)
    const python = join(dataRoot, 'runtime', '9.9-test', 'python', 'bin', 'python3')
    expect(first).toMatchObject({ backend: 'bpy', argv: [python, '-I', '-X', 'utf8', '-u', '/w.py'] })
    expect(first.notes[0]).toContain('Downloaded the bpy runtime 9.9-test')
    expect(await readdir(join(dataRoot, DOWNLOADS_FOLDER))).toEqual([])
    expect(requests).toBe(2)

    online = false
    const second = await resolveWorkerLaunch(options, '/w.py', none, host, new AbortController().signal, downloader)
    expect(second).toMatchObject({ backend: 'bpy', argv: [python, '-I', '-X', 'utf8', '-u', '/w.py'], notes: [] })
    expect(requests).toBe(2)
  })
})
