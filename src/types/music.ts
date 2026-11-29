export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  collectionId?: number;
  releaseYear?: string;
  copyright?: string;
  trackViewUrl?: string;
  durationMs: number;
  artworkUrl: string;
  previewUrl?: string;
  sourceType: "itunes" | "local";
  localObjectUrl?: string;
}

export interface YouTubeCandidate {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
}

export interface LyricLine {
  time: number; // seconds
  text: string;
  isInstrumental?: boolean;
}

export type LyricsStatus =
  | "idle"
  | "loading"
  | "synced"
  | "unsynced"
  | "ai-fallback"
  | "not-found"
  | "error";

export type LyricsSource =
  | "LRCLIB"
  | "JioSaavn"
  | "Lyrics.ovh"
  | "Gemini AI"
  | "None";

export interface LyricsState {
  status: LyricsStatus;
  source?: LyricsSource;
  syncedLines: LyricLine[];
  plainLines: string[];
  matchedTrackName?: string;
  matchedArtistName?: string;
  matchedDuration?: number;
}
