/**
 * Types that the devlog's Host service shares with its browser half: a project's devlog as the Create devlog dialog
 * lists it, the devlog video the dialog starts, and the failure codes of the `devlog` Remote.
 * @module @deepseek-ai/dsh-devlog/types
 */
import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The devlog has no entry under the date with the title. */
    'devlog/unknown-entry': { readonly date: string; readonly title: string }
    /** The entry links no video or image at the path, or the file is gone. */
    'devlog/unknown-media': { readonly path: string }
    /** A devlog video names no entry while the devlog has entries, or its notes are too long. */
    'devlog/request': { readonly reason: string }
  }
}

/** The shape of a devlog video: `landscape`, 16:9, or `vertical`, 9:16 for short-video sites. */
export type DevlogVideoFormat = 'landscape' | 'vertical'

/** A video or image that an entry links. */
export interface DevlogMediaView {
  /** Path in the project folder with `/` separators, such as `devlog/videos/2026-11-30-double-jump.mp4`. */
  readonly path: string
  /** Whether it is a video or an image, by its extension. */
  readonly kind: 'video' | 'image'
  /** Whether the file is there. */
  readonly exists: boolean
}

/**
 * One entry of `devlog/DEVLOG.md`. Its date, title, and occurrence name it: entries under one date may share a title,
 * such as two entries titled "Polish".
 */
export interface DevlogEntryView {
  /** The date heading the entry is under, as YYYY-MM-DD. */
  readonly date: string
  /** The entry's title. */
  readonly title: string
  /** Which of the devlog's entries with this date and title it is, from 1 in the devlog's order. */
  readonly occurrence: number
  /** The first line of its details, without Markdown list marks, at most 160 characters. */
  readonly summary: string
  /** The videos and images it links, in the order it links them. */
  readonly media: readonly DevlogMediaView[]
  /** The folder of the latest devlog video made from the entry, in the project folder; absent while none was made. */
  readonly episode?: string
}

/** A devlog video that the Create devlog dialog started. */
export interface DevlogEpisodeView {
  /** Its folder in the project folder, such as `devlog/episodes/2026-12-01`. */
  readonly folder: string
  /** Its number in the game's devlog series, from 1. */
  readonly number: number
  /** When it was started, as an ISO 8601 time. */
  readonly created: string
  /** The rendered video in its folder, in the project folder; absent while none was rendered. */
  readonly video?: string
}

/** A project's devlog as the Create devlog dialog shows it. */
export interface DevlogProjectView {
  /** The project folder's real path. */
  readonly projectDir: string
  /** The entries in the order the devlog holds them, oldest first. */
  readonly entries: readonly DevlogEntryView[]
  /** The devlog videos started for the project, oldest first. */
  readonly episodes: readonly DevlogEpisodeView[]
}

/** One entry that a devlog video covers, with the clips of it to use. */
export interface DevlogEpisodeEntry {
  /** The entry's date heading, as YYYY-MM-DD. */
  readonly date: string
  /** The entry's title. */
  readonly title: string
  /** Which of the devlog's entries with the date and title it is, as {@link DevlogEntryView.occurrence} counts; absent for the first. */
  readonly occurrence?: number
  /** Paths, as {@link DevlogMediaView} gives them, of the entry's videos and images to use. */
  readonly media: readonly string[]
}

/** What the Create devlog dialog asks a devlog video to show. */
export interface DevlogEpisodeRequest {
  /** The entries to cover, in any order; empty only for a project whose devlog has no entries. */
  readonly entries: readonly DevlogEpisodeEntry[]
  /** The video's shape. */
  readonly format: DevlogVideoFormat
  /** What the user wants the video to say or show; empty for nothing. */
  readonly notes: string
}

/** A devlog video's folder, made for the Session that makes the video. */
export interface DevlogEpisodeStart {
  /** The folder in the project folder, such as `devlog/episodes/2026-12-01`, holding `episode.json`. */
  readonly folder: string
  /** The video's number in the game's devlog series: one more than the devlog videos rendered before it. */
  readonly number: number
  /** The covered entries in the order the devlog holds them, as the request named them. */
  readonly entries: readonly DevlogEpisodeEntry[]
}
