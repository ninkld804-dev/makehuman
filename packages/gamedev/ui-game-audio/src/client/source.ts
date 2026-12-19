/**
 * One Session's Audio tab state outside React: the latest walk of the project for sounds, kept as the game project tabs
 * keep their walks (`ProjectSource` of `@deepseek-ai/dsh-client-ui-game-assets/client/project-tab`), what each sound's
 * headers say (its length, rate, and channels, read a few at a time after each walk), which model composed the
 * recorded music of the projects the walk listed (read after each walk), and the listener's choices (the selected
 * sound, the search text, the kind filter, and the folders folded shut). The state lives until the Session's scope
 * ends, so the tab shows it again when it is reopened.
 */
import type { AudioCategory, AudioProbe } from '@deepseek-ai/dsh-game-audio/audio'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { ProjectSource, type ListFolder, type ProjectScanState } from '@deepseek-ai/dsh-client-ui-game-assets/client/project-tab'
import { joinedMusic, type RecordedMusic } from './music-record.ts'
import { scanSounds, type ScanLimits, type SoundEntry, type SoundScan } from './scan.ts'

/** Where the walk stands. */
export type ScanState = ProjectScanState<SoundScan>

/** Which sounds the list shows: every kind, or one. */
export type KindFilter = 'all' | AudioCategory

/** The listener's choices in the tab. */
export interface ViewState {
  /** Workspace path of the selected sound; undefined while none is selected. */
  readonly selected: string | undefined
  /** The search text. */
  readonly query: string
  readonly filter: KindFilter
  /** Workspace paths of the folders folded shut. */
  readonly closed: readonly string[]
}

/** What a sound's headers said, for the size it had when they were read. */
export interface ProbeEntry {
  readonly bytes: number | undefined
  /** The facts; undefined for headers the probe does not read. */
  readonly probe: AudioProbe | undefined
}

/**
 * Read what one sound's headers say.
 * @param sound - the sound.
 * @param signal - cancellation.
 * @returns the facts, or undefined.
 */
export type ProbeSound = (sound: SoundEntry, signal: AbortSignal) => Promise<AudioProbe | undefined>

/**
 * Read a Godot project's music record.
 * @param folder - workspace path of the project folder; empty for the workspace folder.
 * @param signal - cancellation.
 * @returns whether ACE Music composed each recorded piece; nothing for a project without a readable record.
 */
export type ReadMusicRecord = (folder: string, signal: AbortSignal) => Promise<RecordedMusic>

/** Header probes in flight at once. */
const PROBES_AT_ONCE = 4

/** Probe results gathered before the tab redraws with them. */
const PROBES_PER_UPDATE = 16

/** One Session's Audio tab state. */
export class AudioSource extends ProjectSource<SoundScan> {
  /** The listener's choices. */
  readonly view: SnapshotStore<ViewState> = createSnapshotStore<ViewState>({ selected: undefined, query: '', filter: 'all', closed: [] })
  /** What each sound's headers said, by workspace path. */
  readonly probes: SnapshotStore<ReadonlyMap<string, ProbeEntry>> = createSnapshotStore<ReadonlyMap<string, ProbeEntry>>(new Map())
  /** Whether ACE Music composed each piece that the music records of the walk's projects name, by workspace path in lowercase. */
  readonly music: SnapshotStore<RecordedMusic> = createSnapshotStore<RecordedMusic>(new Map())
  private probing: AbortController | undefined
  private recordReading: AbortController | undefined

  /**
   * @param list - the Session's bound folder listing.
   * @param probe - reads one sound's headers.
   * @param readRecord - reads one project's music record.
   * @param limits - the walk's caps.
   * @param now - the clock, in milliseconds since the epoch.
   * @param report - receives a walk, probe, or record read that threw instead of returning a Remote failure.
   */
  constructor(
    list: ListFolder, private readonly probe: ProbeSound, private readonly readRecord: ReadMusicRecord, limits: ScanLimits,
    now: () => number, report: (error: unknown) => void,
  ) {
    super(createSnapshotStore<ScanState>({ status: 'idle' }), signal => scanSounds(list, limits, signal), now, report)
  }

  /**
   * Select a sound.
   * @param path - workspace path of the sound, or undefined to clear the selection.
   */
  select(path: string | undefined): void {
    this.view.set({ ...this.view.getSnapshot(), selected: path })
  }

  /**
   * Replace the search text.
   * @param query - the search text.
   */
  setQuery(query: string): void {
    this.view.set({ ...this.view.getSnapshot(), query })
  }

  /**
   * Choose which kinds the list shows.
   * @param filter - the kinds.
   */
  setFilter(filter: KindFilter): void {
    this.view.set({ ...this.view.getSnapshot(), filter })
  }

  /**
   * Fold a folder's sounds away, or show them again.
   * @param folder - workspace path of the folder.
   */
  toggleFolder(folder: string): void {
    const view = this.view.getSnapshot()
    const closed = view.closed.includes(folder) ? view.closed.filter(path => path !== folder) : [...view.closed, folder]
    this.view.set({ ...view, closed })
  }

  /** Stop the running walk, probes, and record reads; later requests do nothing. */
  override close(): void {
    super.close()
    this.probing?.abort()
    this.probing = undefined
    this.recordReading?.abort()
    this.recordReading = undefined
  }

  /**
   * Read the new sounds' headers and the projects' music records once a walk is published.
   * @param scan - the walk.
   */
  protected override scanned(scan: SoundScan): void {
    this.probeAll(scan)
    this.readRecords(scan)
  }

  /** Read the music records of the walk's projects, and publish them together once all are read. */
  private readRecords(scan: SoundScan): void {
    this.recordReading?.abort()
    const controller = new AbortController()
    this.recordReading = controller
    const read = (folder: string): Promise<RecordedMusic> => this.readRecord(folder, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) this.report(error)
      return new Map<string, boolean>()
    })
    void Promise.all(scan.projects.map(read)).then((records) => {
      if (!controller.signal.aborted) this.music.set(joinedMusic(records))
    })
  }

  /** Read the headers of the walk's sounds whose size changed or that were never read, a few at a time. */
  private probeAll(scan: SoundScan): void {
    this.probing?.abort()
    const controller = new AbortController()
    this.probing = controller
    const known = this.probes.getSnapshot()
    const listed = new Set(scan.sounds.map(sound => sound.path))
    const pending = scan.sounds.filter(sound => known.get(sound.path)?.bytes !== sound.bytes || sound.bytes === undefined)
    // Sounds gone from the project leave the map.
    if ([...known.keys()].some(path => !listed.has(path))) {
      this.probes.set(new Map([...known].filter(([path]) => listed.has(path))))
    }
    const found: (readonly [string, ProbeEntry])[] = []
    const publish = (): void => {
      if (found.length === 0 || controller.signal.aborted) return
      this.probes.set(new Map([...this.probes.getSnapshot(), ...found.splice(0)]))
    }
    let next = 0
    const stopped = (): boolean => controller.signal.aborted
    const take = (): SoundEntry | undefined => stopped() ? undefined : pending[next++]
    const worker = async (): Promise<void> => {
      for (let sound = take(); sound !== undefined; sound = take()) {
        const probe = await this.probe(sound, controller.signal).catch((error: unknown) => {
          if (!stopped()) this.report(error)
          return undefined
        })
        found.push([sound.path, { bytes: sound.bytes, probe }])
        if (found.length >= PROBES_PER_UPDATE) publish()
      }
    }
    void Promise.all(Array.from({ length: Math.min(PROBES_AT_ONCE, pending.length) }, worker)).then(publish)
  }
}
