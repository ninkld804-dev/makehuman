/**
 * The failure codes a usage report names: the codes the tools raise for their failures, grouped by what raises them,
 * and `other` for a failure without one of them. A report names only these codes, never a failure's class name or a
 * code outside the list, which counts as `other`, also beside the failure's message (`messages.ts`); the WASD Engine
 * site keeps the same list and counts any other code as `other`.
 * @module @deepseek-ai/dsh-agent-feedback/src/failures
 */

/** Every code a usage report names besides {@link OTHER_FAILURE}. The WASD Engine site's copy lists the same codes. */
export const FAILURE_CODES = [
  // The harness: arguments that fail the tool's schema, the tool's time limit, a tool the agent may not call, the
  // user's approval, and the environment a tool needs.
  'INVALID_ARGS',
  'TOOL_TIMEOUT',
  'UNKNOWN_TOOL',
  'APPROVAL_REJECTED',
  'APPROVAL_CANCELLED',
  'APPROVAL_UNAVAILABLE',
  'TOOL_CONTEXT_UNAVAILABLE',
  'ENVIRONMENT_UNSUPPORTED',
  'ENVIRONMENT_UNAVAILABLE',
  // The MCP client, for a call of an MCP server's tool whose failure names no code of its own.
  'MCP_TOOL_ERROR',
  'MCP_UNSUPPORTED_TASK_EXECUTION',
  'MCP_INVALID_RESULT',
  'MCP_CONNECTION_CLOSED',
  'MCP_TIMEOUT',
  'MCP_SERVER_UNAVAILABLE',
  'MCP_REQUEST_FAILED',
  // The application workers of the Blender, GIMP, and SuperCollider servers, and a computer low on memory.
  'WORKER_START_FAILED',
  'WORKER_EXITED',
  'WORKER_TIMEOUT',
  'WORKER_PROTOCOL',
  'WORKER_REMOTE',
  'LOW_MEMORY',
  // An exception that the agent's own script or code raised, such as in `execute_python` or `godot_eval`.
  'SCRIPT_ERROR',
  // Godot: its runs, the game's answers, the calls' arguments and projects, its scripts, checks, recordings, and
  // exports, and the Godot runtime.
  'GODOT_TOO_MANY_RUNS',
  'GODOT_NOT_RESPONDING',
  'GODOT_BUSY_FRAME',
  'GODOT_REQUEST_TIMEOUT',
  'GODOT_REQUEST_REFUSED',
  'GODOT_GAME_ENDED',
  'GODOT_NOT_RUNNING',
  'GODOT_ARGUMENT',
  'GODOT_PROJECT',
  'GODOT_UNAVAILABLE',
  'GODOT_SCRIPT_NOT_RUN',
  'GODOT_CHECK_FAILED',
  'GODOT_RECORDING_FAILED',
  'GODOT_EXPORT_FAILED',
  'GODOT_EXPORT_TEMPLATE',
  'GODOT_ANDROID_TOOLCHAIN',
  'GODOT_WEB_CHECK_FAILED',
  'RUNTIME_CONFIG',
  'RUNTIME_MANIFEST',
  'RUNTIME_PLATFORM',
  'RUNTIME_DOWNLOAD',
  'RUNTIME_INTEGRITY',
  'RUNTIME_ARCHIVE',
  // Unreal Engine: the calls' arguments and projects, the installed engine, its builds, its editor, and the game.
  'UNREAL_ARGUMENT',
  'UNREAL_UNAVAILABLE',
  'UNREAL_PROJECT',
  'UNREAL_BUILD',
  'UNREAL_EDITOR',
  'UNREAL_NOT_RUNNING',
  // Image generation, by what the WASD Engine site answered.
  'IMAGE_REFUSED',
  'IMAGE_ACCOUNT',
  'IMAGE_USAGE_LIMIT',
  'IMAGE_BUSY',
  'IMAGE_DECLINED',
  'IMAGE_UNAVAILABLE',
  'IMAGE_REQUEST',
  'IMAGE_NOT_SAVED',
  'IMAGE_NOT_MADE',
  'IMAGE_DATA_FOLDER',
  // ElevenLabs voices, sound effects, and music, by what the WASD Engine site answered.
  'ELEVENLABS_ARGUMENT',
  'ELEVENLABS_ACCOUNT',
  'ELEVENLABS_USAGE_LIMIT',
  'ELEVENLABS_BUSY',
  'ELEVENLABS_DECLINED',
  'ELEVENLABS_UNAVAILABLE',
  'ELEVENLABS_REQUEST',
  'ELEVENLABS_GENERATION_TIMEOUT',
  // ambientCG and Poly Haven downloads.
  'AMBIENTCG_ASSET_NOT_FOUND',
  'AMBIENTCG_FILES_NOT_FOUND',
  'AMBIENTCG_TOO_LARGE',
  'AMBIENTCG_ALREADY_EXISTS',
  'AMBIENTCG_DOWNLOAD_CORRUPT',
  'AMBIENTCG_STALE_LISTING',
  'AMBIENTCG_DISK_FAILED',
  'AMBIENTCG_REQUEST_FAILED',
  'POLYHAVEN_ASSET_NOT_FOUND',
  'POLYHAVEN_FILES_NOT_FOUND',
  'POLYHAVEN_TOO_LARGE',
  'POLYHAVEN_ALREADY_EXISTS',
  'POLYHAVEN_DOWNLOAD_CORRUPT',
  'POLYHAVEN_DISK_FAILED',
  'POLYHAVEN_REQUEST_FAILED',
  // Game add-ons.
  'GAME_ADDON_NOT_FOUND',
  'GAME_ADDON_PERMISSION_DENIED',
  'GAME_ADDON_CONFLICT',
  'GAME_ADDON_ALREADY_EXISTS',
  'GAME_ADDON_NOT_INSTALLED',
  'GAME_ADDON_PROJECT_NOT_FOUND',
  'GAME_ADDON_OUTSIDE_PROJECT',
  'GAME_ADDON_NOT_REGULAR_FILE',
  'GAME_ADDON_RECORD_CORRUPT',
  'GAME_ADDON_RECORD_UNREADABLE',
  'GAME_ADDON_DOWNLOAD_FAILED',
  'GAME_ADDON_ARCHIVE_CORRUPT',
  'GAME_ADDON_CATALOG_INVALID',
  'GAME_ADDON_UNDO_INCOMPLETE',
  'GAME_ADDON_BATCH_FAILED',
  'GAME_ADDON_TIMED_OUT',
  // Graphics reviews and devlogs.
  'GRAPHICS_REVIEW_ARGUMENT',
  'GRAPHICS_REVIEW_LIMIT',
  'GRAPHICS_REVIEW_IMAGE',
  'GRAPHICS_REVIEW_FAILED',
  'DEVLOG_ARGUMENT',
  'DEVLOG_PROJECT',
  'DEVLOG_MEDIA',
  'DEVLOG_OUTSIDE_PROJECT',
  'DEVLOG_FILE',
  // A game's art and models, and its sounds.
  'ASSET_OUTSIDE_PROJECT',
  'ASSET_NOT_FOUND',
  'ASSET_FORMAT',
  'ASSET_BLEND_WITHOUT_EXPORT',
  'ASSET_ARGUMENT',
  'ASSET_NO_WINDOW',
  'ASSET_DRAW',
  'ASSET_TOO_LARGE',
  'ASSET_EXISTS',
  'ASSET_UNREADABLE',
  'AUDIO_OUTSIDE_PROJECT',
  'AUDIO_NOT_FOUND',
  'AUDIO_FORMAT',
  'AUDIO_ARGUMENT',
  'AUDIO_NO_WINDOW',
  'AUDIO_MEASURE',
  'AUDIO_UNREADABLE',
  'AUDIO_TOO_LARGE',
  // Online multiplayer.
  'WASD_MULTIPLAYER_OUTSIDE_PROJECT',
  'WASD_MULTIPLAYER_LINK_REFUSED',
  'WASD_MULTIPLAYER_EDITOR_PLUGINS_UNREADABLE',
  // Web search for reference images.
  'WEB_PROVIDER_UNAVAILABLE',
  'WEB_PROVIDER_CONFIGURED_MISSING',
  'WEB_PROVIDER_CONFIGURED_UNAVAILABLE',
  'WEB_PROVIDER_AMBIGUOUS',
  // Files the tools read and write.
  'FS_ABORTED',
  'FS_AMBIGUOUS_EDIT',
  'FS_EDIT_NOT_FOUND',
  'FS_IO_ERROR',
  'FS_NOT_DIRECTORY',
  'FS_NOT_FOUND',
  'FS_NOT_OBSERVED',
  'FS_NOT_REGULAR_FILE',
  'FS_NOT_TEXT',
  'FS_PATCH_MISMATCH',
  'FS_PERMISSION_DENIED',
  'FS_SAME_TARGET',
  'FS_SANDBOX_DENIED',
  'FS_STALE_VERSION',
  'FS_TOO_LARGE',
] as const

/** The code a usage report names for a failure without one of {@link FAILURE_CODES}, such as one with no code. */
export const OTHER_FAILURE = 'other'

/** A code a usage report names. */
export type FailureCode = (typeof FAILURE_CODES)[number] | typeof OTHER_FAILURE

const LISTED: ReadonlySet<string> = new Set(FAILURE_CODES)

function isListed(code: string): code is (typeof FAILURE_CODES)[number] {
  return LISTED.has(code)
}

/**
 * The code a usage report names for one failure.
 * @param code - the failure's own code, such as a `HarnessError`'s, or undefined for a failure without one.
 * @returns the code when {@link FAILURE_CODES} lists it, else {@link OTHER_FAILURE}.
 */
export function failureCode(code: string | undefined): FailureCode {
  return code !== undefined && isListed(code) ? code : OTHER_FAILURE
}
