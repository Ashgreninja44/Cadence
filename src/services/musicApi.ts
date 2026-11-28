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

const BANNED_VIDEO_PATTERNS: RegExp[] = [
  /\bofficial\s+video\b/i,
  /\bofficial\s+music\s+video\b/i,
  /\bmusic\s+video\b/i,
  /\bm\.?v\.?\b/i,
  /\bshort\s+film\b/i,
  /\blive\b/i,
  /\bcover\b/i,
  /\bremix\b/i,
  /\bslowed\b/i,
  /\binstrumental\b/i,
  /\bkaraoke\b/i,
  /\bsped\s+up\b/i,
  /\bnightcore\b/i,
  /#shorts\b/i,
];

const PIPED_INSTANCES = [
  "https://pipedapi.kavin.rocks",
  "https://pipedapi.adminforge.de",
  "https://api.piped.private.coffee",
  "https://pipedapi.leptons.xyz",
];

const INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://yewtu.be",
];

function extractIdFromUrlOrId(value?: string): string | null {
  if (!value) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(value)) return value;
  const match = value.match(/(?:v=|\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
  return match?.[1] ?? null;
}

function isAllowedAudioTitle(title: string, requestedTrack: string): boolean {
  if (!title) return false;
  if (BANNED_VIDEO_PATTERNS.some((p) => p.test(title))) return false;

  const cleanReq = requestedTrack
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  const cleanCand = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();

  const tokens = cleanReq.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;
  return tokens.filter((t) => cleanCand.includes(t)).length >= Math.ceil(tokens.length * 0.6);
}

async function fetchYtSearchApi(
  query: string,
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
} | null> {
  try {
    const params = new URLSearchParams({ q: query, track });
    if (studioDurationSec > 0) {
      params.set("duration", String(studioDurationSec));
    }
    const res = await fetch(`/api/yt-search?${params.toString()}`, { signal });
    const contentType = res.headers.get("content-type") || "";
    if (!res.ok || !contentType.includes("application/json")) {
      return null;
    }

    const data = (await res.json()) as {
      videoId?: string;
      title?: string;
      channel?: string;
      durationSec?: number;
      videoIds?: string[];
      candidates?: Array<{
        videoId: string;
        title: string;
        channel: string;
        durationSec: number;
      }>;
    };

    if (Array.isArray(data.videoIds) && data.videoIds.length > 0) {
      return {
        videoIds: data.videoIds,
        candidates: Array.isArray(data.candidates) ? data.candidates : [],
      };
    }

    if (data.videoId && /^[a-zA-Z0-9_-]{11}$/.test(data.videoId)) {
      return {
        videoIds: [data.videoId],
        candidates: [
          {
            videoId: data.videoId,
            title: data.title || track,
            channel: data.channel || "",
            durationSec: data.durationSec || studioDurationSec,
          },
        ],
      };
    }

    return null;
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    return null;
  }
}

async function fetchPipedOrInvidiousFallback(
  query: string,
  track: string,
  artist: string,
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
} | null> {
  const rankAndFilter = (
    items: Array<{
      videoId: string;
      title: string;
      channel: string;
      durationSec: number;
    }>,
    sourceLabel: string
  ) => {
    const filtered = items.filter((item) => {
      if (!isAllowedAudioTitle(item.title, track)) return false;
      if (item.durationSec < 45) return false;
      if (studioDurationSec > 0 && Math.abs(item.durationSec - studioDurationSec) > 4) {
        return false;
      }
      return true;
    });

    const lowerArtist = artist.toLowerCase();
    filtered.sort((a, b) => {
      const aTopic = /\btopic\b/i.test(a.channel) ? 1 : 0;
      const bTopic = /\btopic\b/i.test(b.channel) ? 1 : 0;
      if (aTopic !== bTopic) return bTopic - aTopic;

      const aArtist = a.channel.toLowerCase().includes(lowerArtist) ? 1 : 0;
      const bArtist = b.channel.toLowerCase().includes(lowerArtist) ? 1 : 0;
      if (aArtist !== bArtist) return bArtist - aArtist;

      const aAudio = /\bofficial\s+audio\b/i.test(a.title) ? 1 : 0;
      const bAudio = /\bofficial\s+audio\b/i.test(b.title) ? 1 : 0;
      if (aAudio !== bAudio) return bAudio - aAudio;

      return studioDurationSec > 0
        ? Math.abs(a.durationSec - studioDurationSec) -
            Math.abs(b.durationSec - studioDurationSec)
        : 0;
    });

    const top = filtered.slice(0, 6);
    if (top.length === 0) return null;
    return {
      videoIds: top.map((c) => c.videoId),
      candidates: top,
      source: sourceLabel,
    };
  };

  // Rotate through Piped music_songs endpoints
  for (const baseUrl of PIPED_INSTANCES) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4500);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener("abort", onOuterAbort, { once: true });

      const res = await fetch(
        `${baseUrl}/search?q=${encodeURIComponent(query)}&filter=music_songs`,
        { signal: controller.signal }
      );
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);

      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (!res.ok) continue;

      const data = (await res.json()) as {
        items?: Array<{
          url?: string;
          title?: string;
          uploaderName?: string;
          duration?: number;
          isShort?: boolean;
        }>;
      };

      const normalized = (data.items ?? [])
        .filter((i) => !i.isShort)
        .map((i) => ({
          videoId: extractIdFromUrlOrId(i.url) ?? "",
          title: i.title ?? "",
          channel: i.uploaderName ?? "",
          durationSec: typeof i.duration === "number" ? i.duration : 0,
        }))
        .filter((i) => i.videoId.length === 11);

      const matched = rankAndFilter(normalized, "piped");
      if (matched) return matched;
    } catch (err) {
      if ((err as Error).name === "AbortError" && signal?.aborted) throw err;
    }
  }

  // Rotate through CORS-enabled Invidious endpoints
  for (const baseUrl of INVIDIOUS_INSTANCES) {
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4500);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener("abort", onOuterAbort, { once: true });

      const res = await fetch(
        `${baseUrl}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        { signal: controller.signal }
      );
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", onOuterAbort);

      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      if (!res.ok) continue;

      const items = (await res.json()) as Array<{
        videoId?: string;
        title?: string;
        author?: string;
        lengthSeconds?: number;
      }>;

      if (!Array.isArray(items)) continue;
      const normalized = items
        .map((i) => ({
          videoId: extractIdFromUrlOrId(i.videoId) ?? "",
          title: i.title ?? "",
          channel: i.author ?? "",
          durationSec: typeof i.lengthSeconds === "number" ? i.lengthSeconds : 0,
        }))
        .filter((i) => i.videoId.length === 11);

      const matched = rankAndFilter(normalized, "invidious");
      if (matched) return matched;
    } catch (err) {
      if ((err as Error).name === "AbortError" && signal?.aborted) throw err;
    }
  }

  return null;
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
  const { cleanTitle, cleanArtist } = buildCleanLyricsQuery(track, artist);
  const officialAudioQuery = `${cleanTitle} ${cleanArtist} Official Audio`.trim();
  const topicQuery = `${cleanTitle} ${cleanArtist} Topic`.trim();

  // Step 1: Primary Cloudflare Pages Function / Server endpoint (/api/yt-search)
  const step1Audio = await fetchYtSearchApi(
    officialAudioQuery,
    cleanTitle,
    studioDurationSec,
    signal
  );
  if (step1Audio && step1Audio.videoIds.length > 0) {
    return { ...step1Audio, source: "yt-search" };
  }

  const step1Topic = await fetchYtSearchApi(
    topicQuery,
    cleanTitle,
    studioDurationSec,
    signal
  );
  if (step1Topic && step1Topic.videoIds.length > 0) {
    return { ...step1Topic, source: "yt-search-topic" };
  }

  // Step 2: Rotating CORS-enabled Piped / Invidious fallback
  const step2 = await fetchPipedOrInvidiousFallback(
    officialAudioQuery,
    cleanTitle,
    cleanArtist,
    studioDurationSec,
    signal
  );
  if (step2 && step2.videoIds.length > 0) {
    return step2;
  }

  return { videoIds: [], candidates: [], source: "none" };
}
