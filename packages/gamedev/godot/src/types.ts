/**
 * Browser-safe Remote types of the Godot plugin: run views, logs, input events, and the follow stream; it re-exports
 * the forwarded `godot/record` request, which a WASD Engine window answers by encoding a recording into a video.
 */

/**
 * What runs a game: `libgodot`, the patched LibGodot runner, the only Godot that the plugin starts, or `unreal`, the
 * user's Unreal Engine, whose plugin registers its games with this one.
 */
export type GodotRuntimeKind = 'libgodot' | 'unreal'

/** Install or download progress of the managed LibGodot runtime. */
export interface GodotRuntimeInstallProgress {
  /** Current step. */
  readonly phase: 'downloading' | 'verifying' | 'extracting' | 'preparing'
  /** Bytes received so far while downloading. */
  readonly completedBytes: number
  /** Expected archive size in bytes, from the runtime manifest. */
  readonly totalBytes: number
}

/** Runtime availability as the Game tab shows it. */
export interface GodotRuntimeView {
  /**
   * `ready`: a runtime resolves; `missing`: nothing resolves and the managed runtime can be installed; `installing`: an install
   * runs; `failed`: the last install failed or a configured runtime path is unusable; `unsupported`: the engine has no
   * build for this computer.
   */
  readonly state: 'ready' | 'missing' | 'installing' | 'failed' | 'unsupported'
  /** Resolved runtime kind while `ready`; the view of another engine than Godot names it in every state. */
  readonly kind?: GodotRuntimeKind
  /** Godot version string of the resolved runtime (for example `4.8-stable`), when known. */
  readonly version?: string
  /** Whether runs render without a window (macOS LibGodot embedded mode). */
  readonly windowless?: boolean
  /**
   * While `ready`, the modifier of Godot's Command-or-Control shortcuts, such as Paste, on the Host that runs the games:
   * `meta` on a Mac and `ctrl` otherwise.
   */
  readonly commandModifier?: 'meta' | 'ctrl'
  /** Install progress while `installing`. */
  readonly progress?: GodotRuntimeInstallProgress
  /** Human-readable reason while `missing`, `failed`, or `unsupported`. */
  readonly message?: string
}

/** Lifecycle phase of a run. */
export type GodotRunPhase = 'preparing' | 'importing' | 'starting' | 'running' | 'paused' | 'exited' | 'crashed' | 'failed'

/** Who started a run. */
export type GodotRunStarter = 'agent' | 'user'

/** Scene, window size, and launch options that a run was started with; the Game tab's Restart passes them again. */
export interface GodotRunLaunch {
  /** `res://` or `uid://` scene that the run opened instead of the main scene; absent for the main scene. */
  readonly scene?: string
  /** Requested window width in pixels; absent, with `height`, for the project's window size. */
  readonly width?: number
  /** Requested window height in pixels; absent, with `width`, for the project's window size. */
  readonly height?: number
  /** True when the run renders with the Compatibility renderer, as the game's Web build does; absent otherwise. */
  readonly web?: true
  /**
   * The whole factor by which the window grew from the project's window size, for a run that named no size and whose
   * project window is small; absent otherwise, with `width` and `height`.
   */
  readonly scale?: number
  /** Arguments the game read with `OS.get_cmdline_user_args()`, before the harness's own; absent for none. */
  readonly args?: readonly string[]
  /** Godot command-line options the run started with, such as `--fixed-fps 60`; absent for none. */
  readonly engineArgs?: readonly string[]
}

/**
 * The Core Animation layer that a windowless macOS run draws into. A process of the same login session displays it
 * with a CALayerHost whose `contextId` is `context`; the layer is the game window's size divided by `scale`, in points.
 */
export interface GodotRunLayer {
  /** CAContext id of the layer. */
  readonly context: number
  /** Game window pixels per layer point. */
  readonly scale: number
}

/** One run of a Session's game, as tools and the Game tab see it. */
export interface GodotRunView {
  /** Opaque run id, unique within the Host process. */
  readonly runId: string
  /** Current phase. */
  readonly phase: GodotRunPhase
  /** Who started the run. */
  readonly startedBy: GodotRunStarter
  /** Absolute project directory (the folder holding `project.godot`). */
  readonly projectDir: string
  /** Project name from `application/config/name`, when known. */
  readonly projectName?: string
  /** Scene and window size of the start request. */
  readonly launch: GodotRunLaunch
  /** `res://` path of the running scene, when known. */
  readonly scene?: string
  /** Game window width in pixels, once the game reports it. */
  readonly width?: number
  /** Game window height in pixels, once the game reports it. */
  readonly height?: number
  /** Frames per second the game reports. */
  readonly fps?: number
  /** Game frame counter. */
  readonly frame?: number
  /** Godot mouse mode (`Input.MouseMode`): 0 visible, 1 hidden, 2 captured, 3 confined, 4 confined hidden. */
  readonly mouseMode?: number
  /** Rendering driver and method, for example `metal / forward_plus`. */
  readonly renderer?: string
  /** Whether audio is muted (the Dummy audio driver). */
  readonly muted: boolean
  /** Whether the run renders without a window. */
  readonly windowless: boolean
  /** The layer a windowless macOS run draws into, once the game reports it, when the runtime publishes it. */
  readonly layer?: GodotRunLayer
  /** Runtime kind used by this run. */
  readonly runtime: GodotRuntimeKind
  /** Process exit code after `exited` or `crashed`. */
  readonly exitCode?: number | null
  /** Terminating signal after `crashed`. */
  readonly signal?: string | null
  /** Failure or crash explanation after `failed` or `crashed`. */
  readonly message?: string
  /** Number of error-level log entries (errors, script errors, shader errors) in this run. */
  readonly errorCount: number
  /** Number of warnings in this run. */
  readonly warningCount: number
  /** Start time in milliseconds since the epoch. */
  readonly startedAt: number
}

/** Severity or stream of a log entry. */
export type GodotLogLevel = 'stdout' | 'stderr' | 'warning' | 'error' | 'script_error' | 'shader_error'

/** One frame of a script backtrace. */
export interface GodotBacktraceFrame {
  /** Function name. */
  readonly function: string
  /** `res://` file path. */
  readonly file: string
  /** 1-based line. */
  readonly line: number
}

/** One log entry of a run. */
export interface GodotLogEntry {
  /** Monotonic sequence number within the Host process; cursors compare against it. */
  readonly seq: number
  /** Run that logged the entry. */
  readonly runId: string
  /** Where the entry came from: the in-game harness logger, the runner process output, or the import step. */
  readonly source: 'game' | 'process' | 'import' | 'check'
  /** Severity or stream. */
  readonly level: GodotLogLevel
  /** Message text. */
  readonly message: string
  /** Source file (`res://` path) for errors and warnings, when known. */
  readonly file?: string
  /** 1-based source line, when known. */
  readonly line?: number
  /** Function name, when known. */
  readonly function?: string
  /** Script backtrace, most recent call first, when known. */
  readonly backtrace?: readonly GodotBacktraceFrame[]
  /** Host receive time in milliseconds since the epoch. */
  readonly time: number
}

/** Godot mouse button names accepted in input events. */
export type GodotMouseButton = 'left' | 'right' | 'middle' | 'wheel_up' | 'wheel_down' | 'wheel_left' | 'wheel_right'

/** Modifier flags shared by key and mouse events. */
export interface GodotInputModifiers {
  readonly shift?: boolean
  readonly ctrl?: boolean
  readonly alt?: boolean
  readonly meta?: boolean
}

/** One input event for the game; coordinates are game window pixels. */
export type GodotInputEvent =
  | ({ readonly kind: 'key'; readonly key?: string; readonly keycode?: number; readonly pressed: boolean; readonly echo?: boolean; readonly unicode?: number; readonly hold?: number } & GodotInputModifiers)
  | { readonly kind: 'text'; readonly text: string }
  | ({ readonly kind: 'mouse_button'; readonly button: GodotMouseButton; readonly pressed: boolean; readonly x: number; readonly y: number; readonly double?: boolean; readonly factor?: number; readonly hold?: number } & GodotInputModifiers)
  | ({ readonly kind: 'mouse_motion'; readonly x: number; readonly y: number; readonly dx?: number; readonly dy?: number } & GodotInputModifiers)
  | { readonly kind: 'action'; readonly action: string; readonly pressed: boolean; readonly strength?: number; readonly hold?: number }
  | { readonly kind: 'joy_button'; readonly device?: number; readonly button: number; readonly pressed: boolean }
  | { readonly kind: 'joy_axis'; readonly device?: number; readonly axis: number; readonly value: number }
  | { readonly kind: 'focus'; readonly focused: boolean }
  | { readonly wait: number }

/** Request to start or restart the Session's game. */
export interface GodotRunRequest {
  /** Project directory relative to the Session working directory; the nearest `project.godot` when omitted. */
  readonly project?: string
  /** `res://` scene to run instead of the main scene. */
  readonly scene?: string
  /** Game window width in pixels. */
  readonly width?: number
  /** Game window height in pixels. */
  readonly height?: number
  /** Run with the Dummy audio driver. */
  readonly muted?: boolean
  /** Render with the Compatibility renderer, which the game's Web build uses, instead of the project's renderer. */
  readonly web?: boolean
  /** Arguments after `--`, which the game reads with `OS.get_cmdline_user_args()`. */
  readonly args?: readonly string[]
  /** Godot command-line options among those that `GODOT_ENGINE_OPTIONS` lists, each option followed by its value. */
  readonly engineArgs?: readonly string[]
}

/** Pause, resume, or step the running game. */
export interface GodotControlRequest {
  /** Requested action. */
  readonly action: 'pause' | 'resume' | 'step'
  /** Frames to advance for `step` (default 1). */
  readonly frames?: number
}

/** Items of the Game tab's follow stream. */
export type GodotFollowItem =
  | { readonly type: 'snapshot'; readonly run: GodotRunView | null; readonly runtime: GodotRuntimeView; readonly logs: readonly GodotLogEntry[]; readonly cursor: number }
  | { readonly type: 'run'; readonly run: GodotRunView | null }
  | { readonly type: 'logs'; readonly entries: readonly GodotLogEntry[]; readonly cursor: number }
  | { readonly type: 'runtime'; readonly runtime: GodotRuntimeView }

/** The item of a view stream: the view of the run counts until the stream ends. */
export interface GodotViewItem {
  readonly type: 'shown'
}

/** Where a run's layer shows in the page: a rectangle with the layer's aspect ratio, in CSS pixels of the layout viewport. */
export interface DesktopGameLayerPlacement {
  /** CAContext id of the layer, {@link GodotRunLayer.context}. */
  readonly context: number
  /** Left edge from the viewport's left edge. */
  readonly x: number
  /** Top edge from the viewport's top edge. */
  readonly y: number
  /** Width of the rectangle. */
  readonly width: number
  /** Height of the rectangle. */
  readonly height: number
  /** Width of the layer in points: the game window's width divided by {@link GodotRunLayer.scale}. */
  readonly layerWidth: number
  /** Height of the layer in points. */
  readonly layerHeight: number
}

/**
 * The macOS Desktop shell's display of run layers, at `dshDesktop.gameLayer` of the application page. The shell shows
 * each layer behind the page, which must leave the layer's rectangle transparent, and composites the game at the
 * display's refresh rate with no copy through the page.
 */
export interface DesktopGameLayerBridge {
  /**
   * Show a layer, or move one already shown.
   * @param id - the page's name for the layer, unique within the page, at most 128 characters.
   * @param placement - the layer and its rectangle.
   * @returns whether the shell shows the layer; false when it cannot host layers.
   */
  show(id: string, placement: DesktopGameLayerPlacement): Promise<boolean>
  /**
   * Stop showing a layer; an id the shell does not show is ignored.
   * @param id - the name `show` received.
   */
  hide(id: string): void
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** No `project.godot` was found for the Session. */
    'godot/no-project': { readonly directory: string }
    /** No Godot runtime resolves. */
    'godot/runtime-unavailable': { readonly message: string }
    /** The Session has no run, or its game does not accept requests. */
    'godot/not-running': Record<string, never>
    /** The run id does not name the Session's current run. */
    'godot/stale-run': { readonly runId: string }
    /** As many games run as this computer runs at once. */
    'godot/too-many-runs': { readonly limit: number }
    /** The computer has less memory available than starting a game needs. */
    'godot/low-memory': { readonly availableBytes: number; readonly requiredBytes: number }
    /** The running game refused a request or did not answer in time, or its engine could not do what was asked. */
    'godot/request-failed': { readonly message: string }
  }
}

/** What a Web export reads and writes. */
export interface GodotWebExportRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** Absolute folder the export empties and fills with the Web build. */
  readonly outputDir: string
}

/** One file of an export. */
export interface GodotExportFile {
  /** Name inside the output folder. */
  readonly path: string
  /** Size in bytes. */
  readonly bytes: number
}

/** One file of a Web export. */
export type GodotWebExportFile = GodotExportFile

/** A finished Web export: a folder a static web server can serve, with `entry` as its page. */
export interface GodotWebExport {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** Absolute folder holding the exported files. */
  readonly outputDir: string
  /** The page that starts the game, `index.html`. */
  readonly entry: string
  /** Every exported file, by name. */
  readonly files: readonly GodotWebExportFile[]
  /** Sum of the files' sizes in bytes. */
  readonly totalBytes: number
  /**
   * The game's name as the files of its desktop and Android builds take it, such as `Tiny Farm`, for files such as an
   * archive of the Web build.
   */
  readonly fileName: string
  /** How the Web build differs from desktop runs, then Godot's export warnings; at most 10. */
  readonly warnings: readonly string[]
}

/** A Web build to check: a folder a Web export filled. */
export interface GodotWebCheckRequest {
  /** Absolute folder holding the exported files. */
  readonly outputDir: string
  /** The page that starts the game; default `index.html`. */
  readonly entry?: string
  /**
   * Absolute path of the JPEG file where the check saves the page as it last saw it, which it replaces; outside
   * `outputDir`, so the build's files stay as the export wrote them. Default: no screenshot.
   */
  readonly screenshot?: string
}

/** The page of a checked Web build as the check last saw it. */
export interface GodotWebCheckScreenshot {
  /** Absolute path of the JPEG file, as the request named it. */
  readonly path: string
  /** Width in pixels. */
  readonly width: number
  /** Height in pixels. */
  readonly height: number
}

/** One error or warning that the checked Web build printed, with how often it printed it. */
export interface GodotWebCheckMessage {
  /** `error` for Godot's errors and the page's own, `warning` for Godot's warnings. */
  readonly level: 'error' | 'warning'
  /** The message, without the source location line Godot prints after it. */
  readonly text: string
  /** How many times the build printed it during the check. */
  readonly count: number
}

/** What a Web check saw: the build opened in a browser, which watched it start and run without input. */
export interface GodotWebCheck {
  /** Seconds the check watched the game once it drew frames steadily. */
  readonly seconds: number
  /** Godot started the game within the check's start deadline. */
  readonly started: boolean
  /** Seconds from opening the page until Godot started the game, with the files already on this computer; absent when it did not start. */
  readonly startSeconds?: number
  /**
   * Seconds from opening the page until the game drew frames steadily, when the check began to watch it; absent when it
   * did not within the start deadline.
   */
  readonly readySeconds?: number
  /** The page's longest main-thread task in seconds, during which it drew nothing and answered no input. */
  readonly longestFreezeSeconds: number
  /** Main-thread tasks of a second or more. */
  readonly freezes: number
  /** Frames per second while the check watched the game, its frames over the time they took; absent when it saw no frames. */
  readonly fps?: number
  /** Slowest frame while the check watched, in milliseconds; absent when it saw no frames. */
  readonly slowestFrameMs?: number
  /** Median and largest WebGL draw calls per frame while the check watched; absent when it saw no frames. */
  readonly drawCalls?: { readonly median: number; readonly max: number }
  /** WebGL shader programs the page linked. */
  readonly programs: number
  /** The errors and warnings the build printed, in order of first appearance. */
  readonly messages: readonly GodotWebCheckMessage[]
  /** Distinct errors and warnings beyond `messages`. */
  readonly moreMessages: number
  /** What the results mean for players and how to fix them, one paragraph each. */
  readonly findings: readonly string[]
  /**
   * What makes the build unfit to publish, one short clause each: the game did not start or never drew frames steadily,
   * the page's process ended or stopped answering for good, or the build printed errors. Empty when none of these
   * happened; freezes, a low frame rate, and warnings are findings only.
   */
  readonly problems: readonly string[]
  /** Why the page's process ended during the check, such as `oom` or `crashed`; absent when it kept running. */
  readonly crashed?: string
  /** The page as the check last saw it; absent when the request named no file or the check could not capture the page. */
  readonly screenshot?: GodotWebCheckScreenshot
}

/** The command-line argument, followed by `=` and a JSON {@link WebCheckRequest}, that starts the Desktop app in Web check mode. */
export type WebCheckArgument = '--wasd-web-check'

/** The prefix of the stdout line that carries a Web check mode's JSON {@link WebCheckSample}. */
export type WebCheckMarker = 'WASD_WEB_CHECK '

/** What the Desktop app's Web check mode opens and how long it watches. */
export interface WebCheckRequest {
  /** Loopback URL of the Web build's page. */
  readonly url: string
  /** Seconds to watch the game once it draws frames steadily. */
  readonly seconds: number
  /** Milliseconds from opening the page to wait for the game to start and draw frames steadily. */
  readonly startTimeoutMs: number
  /** Page width in CSS pixels. */
  readonly width: number
  /** Page height in CSS pixels. */
  readonly height: number
  /**
   * Milliseconds from the start of the Web check mode's process by which it prints its result and exits, under the
   * plugin's own deadline for the check, when it stops that process.
   */
  readonly deadlineMs: number
  /**
   * Most bytes of the result line, its marker and line break included, which the plugin keeps of the process's output;
   * the mode leaves console messages out to stay within it. Default: 983,040 (960 KiB).
   */
  readonly resultBytes?: number
  /**
   * Absolute path of a JPEG file where the mode saves the page as it last drew it, at the end of the watch or of the
   * wait for the start, replacing the file. Default: no screenshot.
   */
  readonly screenshot?: string
}

/** One distinct console message of the checked page. */
export interface WebCheckConsoleLine {
  /** The console level, as Electron reports it. */
  readonly level: 'debug' | 'info' | 'warning' | 'error'
  /** The message text. */
  readonly text: string
  /** How many times the page printed it at this level, when more than once. */
  readonly count?: number
}

/** What a Web check mode measured in the page, as its result line carries it. */
export interface WebCheckSample {
  /** The game started: Godot's page removed its loading overlay (`#status`). */
  readonly started: boolean
  /** Milliseconds from the page's time origin until the game started; absent when it did not. */
  readonly startMs?: number
  /**
   * Milliseconds from the page's time origin until the check began to watch, once the game drew frames steadily; absent
   * when it did not.
   */
  readonly readyMs?: number
  /** Main-thread tasks of 50 ms or more, as [start, duration] in milliseconds since the page's time origin. */
  readonly longTasks: readonly (readonly [number, number])[]
  /** Intervals between animation frames while the check watched, or since the game started when it never drew steadily, in milliseconds. */
  readonly frameMs: readonly number[]
  /** WebGL draw calls in each of those frames. */
  readonly drawCalls: readonly number[]
  /** WebGL programs the page linked. */
  readonly programs: number
  /**
   * The page's distinct console messages in order of first appearance; Godot prints its errors and warnings there.
   * When not all of them fit the result, the errors and warnings are kept first.
   */
  readonly console: readonly WebCheckConsoleLine[]
  /** Why the page's process ended during the check; absent when it kept running. */
  readonly crashed?: string
  /**
   * The page stopped answering: the browser reported it unresponsive, or it did not answer the check's last request,
   * which then reports no frames.
   */
  readonly unresponsive: boolean
  /** The size of the screenshot that the mode saved where the request's `screenshot` named; absent when it saved none. */
  readonly screenshot?: { readonly width: number; readonly height: number }
}

/** A desktop platform a desktop export builds for: `windows`, 64-bit x86 Windows, or `macos`, Intel and Apple silicon Macs. */
export type GodotDesktopPlatform = 'windows' | 'macos'

/** What a desktop export builds, and where. */
export interface GodotDesktopExportRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** The platform to build for. */
  readonly platform: GodotDesktopPlatform
  /** Absolute folder the export empties and fills with the build's ZIP file. */
  readonly outputDir: string
}

/**
 * A finished desktop export: one ZIP file named after the game, which holds the Windows executable with the game's pack
 * embedded, or the macOS application bundle, signed ad hoc.
 */
export interface GodotDesktopExport {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** The platform it builds for. */
  readonly platform: GodotDesktopPlatform
  /** Absolute folder holding the ZIP file. */
  readonly outputDir: string
  /** The ZIP file's name inside `outputDir`, such as `Tiny Farm.zip`. */
  readonly entry: string
  /** The ZIP file's size in bytes. */
  readonly bytes: number
  /** Godot's export warnings; at most 10. */
  readonly warnings: readonly string[]
}

/**
 * A mobile platform a mobile export builds for: `android`, Android phones and tablets with 64-bit ARM processors, or
 * `ios`, iPhone and iPad through an Xcode project.
 */
export type GodotMobilePlatform = 'android' | 'ios'

/** What a mobile export builds, and where. */
export interface GodotMobileExportRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** The platform to build for. */
  readonly platform: GodotMobilePlatform
  /** Absolute folder the export empties and fills with the build. */
  readonly outputDir: string
  /**
   * The Apple Developer Team ID, 10 capital letters and digits, that an iOS build's Xcode project signs with. Without
   * one, the project takes the team of the Mac's Apple Development certificates when they name exactly one, and
   * otherwise leaves the team for Xcode to ask for. Android builds do not use it, but a request with a Team ID of
   * another form fails before the export starts, on either platform.
   */
  readonly appleTeamId?: string
}

/** The key that signed an Android build. */
export interface GodotAndroidSigning {
  /** Absolute path of the keystore that holds the key. */
  readonly keystore: string
  /** Whether this export created the keystore, which signs every later Android build of this computer's games too. */
  readonly created: boolean
}

/**
 * A finished mobile export: for Android, one APK file named after the game, signed and ready to install; for iOS, an
 * Xcode project that builds the app on a Mac.
 */
export interface GodotMobileExport {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** The platform it builds for. */
  readonly platform: GodotMobilePlatform
  /** Absolute folder holding the build. */
  readonly outputDir: string
  /** The APK file's name inside `outputDir`, such as `Tiny Farm.apk`, or the Xcode project's, such as `TinyFarm.xcodeproj`. */
  readonly entry: string
  /** Size in bytes of the APK file, or of every file the iOS export wrote. */
  readonly bytes: number
  /** The app's Android package name or iOS bundle identifier, such as `com.wasdengine.game.tiny_farm.kqzmwe`. */
  readonly identifier: string
  /** The key that signed an Android build; absent for iOS. */
  readonly signing?: GodotAndroidSigning
  /** The Team ID an iOS build's Xcode project signs with; absent when Xcode asks for the team, and for Android. */
  readonly appleTeamId?: string
  /** Godot's export warnings; at most 10. */
  readonly warnings: readonly string[]
}

/** Parameters of a dedicated server export. */
export interface GodotServerExportRequest {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** Absolute folder the export empties and fills with the server executable. */
  readonly outputDir: string
}

/** A finished dedicated server export: one Linux x86_64 executable with the game's pack embedded. */
export interface GodotServerExport {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** Absolute folder holding the executable. */
  readonly outputDir: string
  /** Name of the executable inside the output folder, `server.x86_64`. */
  readonly binary: string
  /** Size of the executable in bytes. */
  readonly bytes: number
  /**
   * Every file the export wrote, sorted by path: the executable and the native libraries of the project's
   * GDExtensions, which the executable loads from its own folder.
   */
  readonly files: readonly GodotExportFile[]
  /** Godot's export warnings and notes about the export; at most 10. */
  readonly warnings: readonly string[]
}

/** One headless instance of a project in a group that runs at once, such as a game's server and its clients. */
export interface GodotInstanceSpec {
  /** Name of the instance in the report, such as `server` or `client-1`. */
  readonly name: string
  /** Environment entries the instance's process gets on top of the Host's environment. */
  readonly env: Readonly<Record<string, string>>
  /** Milliseconds after the group starts before this instance starts; 0 starts it at once. */
  readonly delayMs: number
}

/** A group of headless instances of one project that run at once. */
export interface GodotInstancesRequest {
  /** Absolute folder holding `project.godot`; each instance runs its main scene. */
  readonly projectDir: string
  /** The instances, at least one. */
  readonly instances: readonly GodotInstanceSpec[]
  /** Deadline of the whole group from its start, in milliseconds; an instance still running then is stopped. */
  readonly timeoutMs: number
}

/** How one instance of a group ended. */
export interface GodotInstanceReport {
  /** The instance's name. */
  readonly name: string
  /** Exit code of the runner, or null when a signal or the deadline ended it. */
  readonly exitCode: number | null
  /** Whether the group's deadline stopped the instance. */
  readonly timedOut: boolean
  /** The instance's standard output, its last characters when it printed more than the plugin keeps. */
  readonly stdout: string
  /** The instance's standard error, its last characters when it printed more than the plugin keeps. */
  readonly stderr: string
}

/** How a group of headless instances ended. */
export interface GodotInstancesReport {
  /** Absolute folder holding `project.godot`. */
  readonly projectDir: string
  /** One report per instance, in request order. */
  readonly instances: readonly GodotInstanceReport[]
  /** Errors the import before the group logged, when it ran; at most 20. */
  readonly importIssues: readonly string[]
}

// The forwarded `godot/record` request and its answer live in @deepseek-ai/dsh-godot-protocol, which the Remote event
// list can reach without entering this plugin.
export type {
  GodotVideoEncodeEvent, GodotVideoEncodeRequest, GodotVideoEncodeResult,
} from '@deepseek-ai/dsh-godot-protocol/types'
