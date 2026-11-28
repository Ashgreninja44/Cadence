import type { LyricsSource, LyricsState, Track } from "../types/music";
import { parseLrc } from "../utils/lrcParser";
import { buildCleanLyricsQuery } from "../utils/titleSanitizer";

interface ItunesResultItem {
  trackId: number;
  collectionId?: number;
  trackName?: string;
  artistName?: string;
  collectionName?: string;
  releaseDate?: string;
  copyright?: string;
  trackViewUrl?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  previewUrl?: string;
}

interface ItunesSearchResponse {
  results?: ItunesResultItem[];
}

interface LrclibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  duration?: number;
}

function extractReleaseYear(releaseDate?: string): string | undefined {
  if (!releaseDate) return undefined;
  const match = releaseDate.match(/^(\d{4})/);
  return match?.[1];
}

export async function searchItunesTracks(
  query: string,
  signal?: AbortSignal
): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(trimmed)}&entity=song&limit=8`;
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`iTunes search failed (${response.status})`);
  }

  const data: ItunesSearchResponse = await response.json();
  const items = data.results ?? [];

  return items
    .filter((item) => item.trackName && item.artistName)
    .map((item) => ({
      id: `itunes-${item.trackId}`,
      title: item.trackName ?? "Unknown Track",
      artist: item.artistName ?? "Unknown Artist",
      album: item.collectionName ?? "Single",
      collectionId: item.collectionId,
      releaseYear: extractReleaseYear(item.releaseDate),
      copyright: item.copyright,
      trackViewUrl: item.trackViewUrl,
      durationMs: item.trackTimeMillis ?? 0,
      artworkUrl: item.artworkUrl100
        ? item.artworkUrl100.replace("100x100bb", "600x600bb")
        : "",
      previewUrl: item.previewUrl,
      sourceType: "itunes",
    }));
}

export async function fetchAlbumCopyright(
  collectionId: number,
  signal?: AbortSignal
): Promise<string | undefined> {
  try {
    const res = await fetch(
      `https://itunes.apple.com/lookup?id=${encodeURIComponent(String(collectionId))}`,
      { signal }
    );
    if (!res.ok) return undefined;
    const data: ItunesSearchResponse = await res.json();
    const albumRecord = data.results?.[0];
    return albumRecord?.copyright;
  } catch {
    return undefined;
  }
}

function pickBestLrclibSynced(
  records: LrclibRecord[],
  studioDurationSec: number
): LrclibRecord | null {
  const withSynced = records.filter(
    (item) => typeof item.syncedLyrics === "string" && item.syncedLyrics.trim().length > 0
  );
  if (withSynced.length === 0) return null;

  if (studioDurationSec <= 0) {
    return withSynced[0];
  }

  // Prefer matches within ±4 seconds of studioDurationSec first
  const exactStudioMatches = withSynced.filter(
    (item) =>
      typeof item.duration === "number" &&
      Math.abs(item.duration - studioDurationSec) <= 4
  );

  const pool = exactStudioMatches.length > 0 ? exactStudioMatches : withSynced;
  const sorted = [...pool].sort((a, b) => {
    const da = typeof a.duration === "number" ? Math.abs(a.duration - studioDurationSec) : 9999;
    const db = typeof b.duration === "number" ? Math.abs(b.duration - studioDurationSec) : 9999;
    return da - db;
  });

  return sorted[0];
}

export async function fetchLyricsWaterfall(
  artist: string,
  track: string,
  studioDurationSec: number,
  youtubeTitle?: string,
  signal?: AbortSignal
): Promise<LyricsState> {
  const { cleanTitle, cleanArtist, cleanQuery } = buildCleanLyricsQuery(
    track,
    artist,
    youtubeTitle
  );

  // Source 1: LRCLIB Fuzzy Search API (https://lrclib.net/api/search?q={cleanQuery})
  const lrcQueries = Array.from(
    new Set([cleanQuery, cleanTitle].filter((q) => q.length > 0))
  );

  for (const lrcQuery of lrcQueries) {
    try {
      const searchRes = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(lrcQuery)}`,
        { signal }
      );
      if (!searchRes.ok) continue;

      const results: LrclibRecord[] = await searchRes.json();
      if (!Array.isArray(results) || results.length === 0) continue;

      const bestSynced = pickBestLrclibSynced(results, studioDurationSec);
      if (bestSynced?.syncedLyrics) {
        const lines = parseLrc(bestSynced.syncedLyrics);
        if (lines.length > 0) {
          return {
            status: "synced",
            source: "LRCLIB",
            syncedLines: lines,
            plainLines: [],
            matchedTrackName: bestSynced.trackName,
            matchedArtistName: bestSynced.artistName,
            matchedDuration: bestSynced.duration,
          };
        }
      }

      const plainMatch = results.find(
        (item) => typeof item.plainLyrics === "string" && item.plainLyrics.trim().length > 0
      );
      if (plainMatch?.plainLyrics) {
        return {
          status: "unsynced",
          source: "LRCLIB",
          syncedLines: [],
          plainLines: plainMatch.plainLyrics.split(/\r?\n/).map((l) => l.trim()),
          matchedTrackName: plainMatch.trackName,
          matchedArtistName: plainMatch.artistName,
          matchedDuration: plainMatch.duration,
        };
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
    }
  }

  // Sources 2 -> 3 -> 4 via server waterfall (JioSaavn -> Lyrics.ovh -> Gemini AI)
  try {
    const params = new URLSearchParams({
      title: cleanTitle,
      artist: cleanArtist,
    });
    const fallbackRes = await fetch(`/api/lyrics-fallback?${params.toString()}`, {
      signal,
    });
    if (fallbackRes.ok) {
      const data = (await fallbackRes.json()) as {
        status: "unsynced" | "ai-fallback" | "not-found";
        plainLines?: string[];
        source?: LyricsSource;
        matchedTrackName?: string;
        matchedArtistName?: string;
      };

      if (
        (data.status === "unsynced" || data.status === "ai-fallback") &&
        Array.isArray(data.plainLines) &&
        data.plainLines.length > 0
      ) {
        return {
          status: data.status,
          source: data.source ?? (data.status === "ai-fallback" ? "Gemini AI" : "None"),
          syncedLines: [],
          plainLines: data.plainLines,
          matchedTrackName: data.matchedTrackName,
          matchedArtistName: data.matchedArtistName,
        };
      }
    }
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
  }

  return {
    status: "not-found",
    source: "None",
    syncedLines: [],
    plainLines: [],
  };
}

export async function resolveYouTubeVideoIds(
  artist: string,
  track: string,
  studioDurationSec: number,
  signal?: AbortSignal
): Promise<{
  videoIds: string[];
  candidates: Array<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
  }>;
  source: string;
}> {
  const params = new URLSearchParams({
    artist,
    track,
    duration: String(studioDurationSec),
  });
  const res = await fetch(`/api/youtube-resolve?${params.toString()}`, { signal });
  if (!res.ok) {
    return { videoIds: [], candidates: [], source: "error" };
  }
  const data = await res.json();
  return {
    videoIds: Array.isArray(data.videoIds) ? data.videoIds : [],
    candidates: Array.isArray(data.candidates) ? data.candidates : [],
    source: typeof data.source === "string" ? data.source : "unknown",
  };
}
