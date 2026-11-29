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

export async function fetchLrclibLyrics(
  artist: string,
  track: string,
  studioDurationSec: number,
  youtubeTitle?: string,
  signal?: AbortSignal
): Promise<LyricsState> {
  const { cleanTitle, cleanQuery } = buildCleanLyricsQuery(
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

  return {
    status: "not-found",
    source: "None",
    syncedLines: [],
    plainLines: [],
  };
}

export async function fetchFallbackLyrics(
  artist: string,
  track: string,
  youtubeTitle?: string,
  signal?: AbortSignal
): Promise<LyricsState> {
  const { cleanTitle, cleanArtist } = buildCleanLyricsQuery(
    track,
    artist,
    youtubeTitle
  );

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

export async function fetchLyricsWaterfall(
  artist: string,
  track: string,
  studioDurationSec: number,
  youtubeTitle?: string,
  signal?: AbortSignal
): Promise<LyricsState> {
  const lrcResult = await fetchLrclibLyrics(
    artist,
    track,
    studioDurationSec,
    youtubeTitle,
    signal
  );
  if (lrcResult.status === "synced" || lrcResult.status === "unsynced") {
    return lrcResult;
  }
  return fetchFallbackLyrics(artist, track, youtubeTitle, signal);
}

const BANNED_VIDEO_PATTERNS: RegExp[] = [
  /\bofficial\s+(?:4k\s+|hd\s+)?(?:music\s+)?video\b/i,
  /\bmusic\s+video\b/i,
  /\bm\.?v\.?\b/i,
  /\bshort\s+film\b/i,
  /\bslowed\b/i,
  /\breverb\b/i,
  /\bsped\s+up\b/i,
  /\b8d\b/i,
  /\blive\b/i,
  /\bcover\b/i,
  /\bremix\b/i,
  /\binstrumental\b/i,
  /\bkaraoke\b/i,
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

function hasDisallowedVideoKeyword(title: string, requestedTrack: string): boolean {
  return BANNED_VIDEO_PATTERNS.some((p) => {
    if (!p.test(title)) return false;
    if (requestedTrack && p.test(requestedTrack)) return false;
    return true;
  });
}

function matchesTrackTitle(title: string, requestedTrack: string): boolean {
  if (!title) return false;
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

interface RawAudioCandidate {
  videoId: string;
  title: string;
  channel: string;
  description?: string;
  verified?: boolean;
  durationSec: number;
}

function scoreClientCandidate(
  item: RawAudioCandidate,
  track: string,
  artist: string,
  studioDurationSec: number
): number {
  let score = 0;

  if (studioDurationSec > 0) {
    const diff = Math.abs(item.durationSec - studioDurationSec);
    if (diff <= 2) {
      score += 140;
    } else if (diff <= 5) {
      score += 115 - diff * 5;
    } else if (diff <= 15) {
      score += 35 - (diff - 5) * 3;
    } else {
      score -= 400 + Math.min(300, diff);
    }
  }

  const desc = item.description ?? "";
  const hasProvided =
    /provided\s+to\s+youtube/i.test(desc) ||
    /auto-generated\s+by\s+youtube/i.test(desc);
  const isTopic = /\btopic\b/i.test(item.channel) || /\bauto-generated\b/i.test(item.title);
  const isOfficialAudio = /\bofficial\s+audio\b|\baudio\s+only\b/i.test(item.title);

  if (hasProvided) score += 150;
  if (isTopic) score += 130;
  if (item.verified) score += 90;
  if (isOfficialAudio) score += 55;

  const cleanArtist = artist
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  if (cleanArtist) {
    const haystack = `${item.channel} ${desc} ${item.title}`
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ");
    if (haystack.includes(cleanArtist)) {
      score += 85;
    } else if (isTopic || hasProvided) {
      score -= 130;
    }
  }

  const isFanLyrics =
    /\blyric(?:s)?\s+video\b|\bwith\s+lyrics\b|\[lyrics\]|\(lyrics\)/i.test(item.title) &&
    !hasProvided &&
    !isTopic &&
    !item.verified;
  if (isFanLyrics) score -= 50;

  if (hasDisallowedVideoKeyword(item.title, track)) {
    score -= 500;
  }

  return score;
}

async function fetchYtSearchApi(
  query: string,
  track: string,
  artist: string,
  studioDurationSec: number,
  signal?: AbortSignal
): Promise<{
  available: boolean;
  videoIds: string[];
  candidates: Array<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
  }>;
}> {
  try {
    const params = new URLSearchParams({ q: query, track, artist });
    if (studioDurationSec > 0) {
      params.set("duration", String(studioDurationSec));
    }
    const res = await fetch(`/api/yt-search?${params.toString()}`, { signal });
    const contentType = res.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return { available: false, videoIds: [], candidates: [] };
    }
    if (!res.ok) {
      return { available: true, videoIds: [], candidates: [] };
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
        available: true,
        videoIds: data.videoIds,
        candidates: Array.isArray(data.candidates) ? data.candidates : [],
      };
    }

    if (data.videoId && /^[a-zA-Z0-9_-]{11}$/.test(data.videoId)) {
      return {
        available: true,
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

    return { available: true, videoIds: [], candidates: [] };
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    return { available: false, videoIds: [], candidates: [] };
  }
}

async function fetchPipedOrInvidiousFallback(
  queries: string[],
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
  const rankAndFilter = (items: RawAudioCandidate[], sourceLabel: string) => {
    const titleMatched = items.filter(
      (item) => item.durationSec >= 45 && matchesTrackTitle(item.title, track)
    );
    const cleanPool = titleMatched.filter(
      (item) => !hasDisallowedVideoKeyword(item.title, track)
    );

    let pool = cleanPool;
    if (studioDurationSec > 0) {
      const within5s = cleanPool.filter(
        (item) => Math.abs(item.durationSec - studioDurationSec) <= 5
      );
      const within15s = cleanPool.filter(
        (item) => Math.abs(item.durationSec - studioDurationSec) <= 15
      );
      if (within5s.length > 0) {
        pool = within5s;
      } else if (within15s.length > 0) {
        pool = within15s;
      } else if (cleanPool.length === 0) {
        pool = titleMatched.filter(
          (item) => Math.abs(item.durationSec - studioDurationSec) <= 15
        );
      }
    } else if (pool.length === 0) {
      pool = titleMatched;
    }

    const scored = pool
      .map((item) => ({
        item,
        score: scoreClientCandidate(item, track, artist, studioDurationSec),
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return studioDurationSec > 0
          ? Math.abs(a.item.durationSec - studioDurationSec) -
              Math.abs(b.item.durationSec - studioDurationSec)
          : 0;
      });

    const top = scored.slice(0, 6).map(({ item }) => ({
      videoId: item.videoId,
      title: item.title,
      channel: item.channel,
      durationSec: item.durationSec,
    }));

    if (top.length === 0) return null;
    return {
      videoIds: top.map((c) => c.videoId),
      candidates: top,
      source: sourceLabel,
    };
  };

  for (const query of queries) {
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
            uploaderVerified?: boolean;
            shortDescription?: string;
            duration?: number;
            isShort?: boolean;
          }>;
        };

        const normalized: RawAudioCandidate[] = (data.items ?? [])
          .filter((i) => !i.isShort)
          .map((i) => ({
            videoId: extractIdFromUrlOrId(i.url) ?? "",
            title: i.title ?? "",
            channel: i.uploaderName ?? "",
            description: i.shortDescription ?? "",
            verified: Boolean(i.uploaderVerified),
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
          authorVerified?: boolean;
          description?: string;
          lengthSeconds?: number;
        }>;

        if (!Array.isArray(items)) continue;
        const normalized: RawAudioCandidate[] = items
          .map((i) => ({
            videoId: extractIdFromUrlOrId(i.videoId) ?? "",
            title: i.title ?? "",
            channel: i.author ?? "",
            description: i.description ?? "",
            verified: Boolean(i.authorVerified),
            durationSec: typeof i.lengthSeconds === "number" ? i.lengthSeconds : 0,
          }))
          .filter((i) => i.videoId.length === 11);

        const matched = rankAndFilter(normalized, "invidious");
        if (matched) return matched;
      } catch (err) {
        if ((err as Error).name === "AbortError" && signal?.aborted) throw err;
      }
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
  const providedQuery = cleanArtist
    ? `"${cleanTitle}" "${cleanArtist}" "Provided to YouTube"`
    : `"${cleanTitle}" "Provided to YouTube"`;
  const topicQuery = cleanArtist
    ? `"${cleanTitle}" "${cleanArtist} - Topic"`
    : `"${cleanTitle}" - Topic`;
  const officialAudioQuery = cleanArtist
    ? `"${cleanTitle}" "${cleanArtist}" official audio`
    : `"${cleanTitle}" official audio`;

  // Step 1: Primary Cloudflare Pages Function / Server endpoint (/api/yt-search)
  const step1Provided = await fetchYtSearchApi(
    providedQuery,
    cleanTitle,
    cleanArtist,
    studioDurationSec,
    signal
  );
  if (step1Provided.videoIds.length > 0) {
    return {
      videoIds: step1Provided.videoIds,
      candidates: step1Provided.candidates,
      source: "yt-search-provided",
    };
  }

  if (step1Provided.available) {
    const step1Topic = await fetchYtSearchApi(
      topicQuery,
      cleanTitle,
      cleanArtist,
      studioDurationSec,
      signal
    );
    if (step1Topic.videoIds.length > 0) {
      return {
        videoIds: step1Topic.videoIds,
        candidates: step1Topic.candidates,
        source: "yt-search-topic",
      };
    }

    const step1Audio = await fetchYtSearchApi(
      officialAudioQuery,
      cleanTitle,
      cleanArtist,
      studioDurationSec,
      signal
    );
    if (step1Audio.videoIds.length > 0) {
      return {
        videoIds: step1Audio.videoIds,
        candidates: step1Audio.candidates,
        source: "yt-search-official-audio",
      };
    }
  }

  // Step 2: Rotating CORS-enabled Piped / Invidious fallback
  const step2 = await fetchPipedOrInvidiousFallback(
    [providedQuery, topicQuery, officialAudioQuery],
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
