/** Types shared by the Blender Host plugin and its MCP server process. */
import type { AppServerOptions } from '@deepseek-ai/dsh-app-mcp'

/**
 * Which Blender runs the tools: `bpy` (the Python module that the Desktop app ships or uv installs), `app` (an installed
 * Blender), or `auto`.
 */
export type BlenderBackend = 'auto' | 'bpy' | 'app'

/** Options the Host plugin passes to the MCP server process; each field mirrors the plugin Config field of the same name. */
export interface BlenderServerOptions extends AppServerOptions {
  readonly backend: BlenderBackend
  readonly bpyVersion: string
  readonly pythonVersion: string
  readonly uvPath: string
  readonly blenderPath: string
  readonly startupTimeoutMs: number
  readonly firstStartupTimeoutMs: number
  /** Absolute folder of the game add-on store, or empty. */
  readonly addonStore: string
  readonly maxScripts: number
  readonly scriptMemoryBytes: number
  readonly scriptCores: number
  readonly keptScriptResults: number
  readonly scriptLogBytes: number
  readonly executePreviewEdge: number
  readonly executePreviewMaxEdge: number
  readonly modelTimeoutMs: number
  readonly modelPictureEdge: number
  readonly sheetMaxPixels: number
  readonly modelUploads: boolean
  /** Whether a platform whose app ships no runtime downloads it on first use. */
  readonly runtimeDownload: boolean
  /** Version of the runtime release that is downloaded, such as `5.3.1-wasd.1`. */
  readonly runtimeVersion: string
  /** Manifest of that release; an https URL, or http from this computer. */
  readonly runtimeManifestUrl: string
  /** SHA-256 that the manifest's bytes must have, in lowercase hex; empty accepts any manifest. */
  readonly runtimeManifestSha256: string
}
