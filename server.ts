import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

interface VideoCandidate {
  videoId: string;
  title: string;
  channel: string;
  snippet: string;
  durationSec: number;
  hasProvidedToYouTube: boolean;
  isTopic: boolean;
  isVerifiedArtist: boolean;
  isOfficialAudio: boolean;
}

interface ResolveResult {
  videoIds: string[];
  candidates: Array<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
  }>;
  source: "gemini-grounding" | "youtube-search" | "hybrid";
}

const resolveCache = new Map<string, { data: ResolveResult; expiresAt: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 hours

// Avoid music videos, short films, slowed/reverb, sped up, 8d, live, covers, remixes unless no studio match exists
const BANNED_TITLE_PATTERNS: RegExp[] = [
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

function hasDisallowedKeyword(candidateTitle: string, requestedTrack?: string): boolean {
  return BANNED_TITLE_PATTERNS.some((pattern) => {
    if (!pattern.test(candidateTitle)) return false;
    if (requestedTrack && pattern.test(requestedTrack)) return false;
    return true;
  });
}

function titleMatchesTrack(candidateTitle: string, requestedTrack: string): boolean {
  const cleanRequested = requestedTrack
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  const cleanCandidate = candidateTitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();

  const tokens = cleanRequested.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return true;

  const matched = tokens.filter((token) => cleanCandidate.includes(token));
  return matched.length >= Math.ceil(tokens.length * 0.6);
}

function parseDurationTextToSeconds(text: string): number {
  const parts = text
    .trim()
    .split(":")
    .map((p) => parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function extractYouTubeIdsFromString(input: string): string[] {
  const ids = new Set<string>();
  const urlPatterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/g,
    /"videoId"\s*:\s*"([a-zA-Z0-9_-]{11})"/g,
  ];

  for (const regex of urlPatterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(input)) !== null) {
      if (match[1]) ids.add(match[1]);
    }
  }

  return Array.from(ids);
}

function collectVideoRenderers(node: unknown, out: Record<string, unknown>[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectVideoRenderers(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.videoRenderer && typeof obj.videoRenderer === "object") {
    out.push(obj.videoRenderer as Record<string, unknown>);
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      collectVideoRenderers(value, out);
    }
  }
}

function readRunsText(field: unknown): string {
  if (!field || typeof field !== "object") return "";
  const obj = field as { simpleText?: string; runs?: Array<{ text?: string }> };
  if (typeof obj.simpleText === "string") return obj.simpleText;
  if (Array.isArray(obj.runs)) {
    return obj.runs.map((r) => r.text ?? "").join("");
  }
  return "";
}

function readSnippetText(vr: Record<string, unknown>): string {
  const parts: string[] = [];
  if (Array.isArray(vr.detailedMetadataSnippets)) {
    for (const s of vr.detailedMetadataSnippets) {
      if (s && typeof s === "object" && "snippetText" in s) {
        const text = readRunsText((s as { snippetText?: unknown }).snippetText);
        if (text) parts.push(text);
      }
    }
  }
  const desc = readRunsText(vr.descriptionSnippet);
  if (desc) parts.push(desc);
  return parts.join(" ").trim();
}

function hasVerifiedArtistBadge(vr: Record<string, unknown>): boolean {
  if (!Array.isArray(vr.ownerBadges)) return false;
  return vr.ownerBadges.some((b) => {
    const renderer = (b as { metadataBadgeRenderer?: { style?: string; tooltip?: string } })
      ?.metadataBadgeRenderer;
    const style = renderer?.style ?? "";
    const tooltip = renderer?.tooltip ?? "";
    return (
      /VERIFIED_ARTIST|OFFICIAL_ARTIST/i.test(style) ||
      /Official Artist Channel/i.test(tooltip)
    );
  });
}

function matchesRequestedArtist(candidate: VideoCandidate, requestedArtist: string): boolean {
  if (!requestedArtist) return false;
  const cleanArtist = requestedArtist
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .trim();
  if (!cleanArtist) return false;

  const haystack = `${candidate.channel} ${candidate.snippet} ${candidate.title}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ");

  if (haystack.includes(cleanArtist)) return true;

  const tokens = cleanArtist.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;
  const matched = tokens.filter((t) => haystack.includes(t));
  return matched.length >= Math.ceil(tokens.length * 0.7);
}

function scoreStudioCandidate(
  candidate: VideoCandidate,
  requestedTrack: string,
  requestedArtist: string,
  studioDurationSec: number
): number {
  let score = 0;

  if (studioDurationSec > 0) {
    const diff = Math.abs(candidate.durationSec - studioDurationSec);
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

  if (candidate.hasProvidedToYouTube) score += 150;
  if (candidate.isTopic) score += 130;
  if (candidate.isVerifiedArtist) score += 90;
  if (candidate.isOfficialAudio) score += 55;

  if (requestedArtist) {
    if (matchesRequestedArtist(candidate, requestedArtist)) {
      score += 85;
    } else if (candidate.isTopic || candidate.hasProvidedToYouTube) {
      score -= 130;
    }
  }

  const isFanLyricsUpload =
    /\blyric(?:s)?\s+video\b|\bwith\s+lyrics\b|\[lyrics\]|\(lyrics\)/i.test(
      candidate.title
    ) &&
    !candidate.hasProvidedToYouTube &&
    !candidate.isTopic &&
    !candidate.isVerifiedArtist;
  if (isFanLyricsUpload) {
    score -= 50;
  }

  if (hasDisallowedKeyword(candidate.title, requestedTrack)) {
    score -= 500;
  }

  return score;
}

function rankAndFilterStudioCandidates(
  candidates: VideoCandidate[],
  track: string,
  artist: string,
  studioDurationSec: number
): VideoCandidate[] {
  const titleMatched = candidates.filter((c) =>
    track ? titleMatchesTrack(c.title, track) : true
  );
  const cleanPool = titleMatched.filter((c) => !hasDisallowedKeyword(c.title, track));

  let pool = cleanPool;
  if (studioDurationSec > 0) {
    const within5s = cleanPool.filter(
      (c) => Math.abs(c.durationSec - studioDurationSec) <= 5
    );
    const within15s = cleanPool.filter(
      (c) => Math.abs(c.durationSec - studioDurationSec) <= 15
    );

    if (within5s.length > 0) {
      pool = within5s;
    } else if (within15s.length > 0) {
      pool = within15s;
    } else if (cleanPool.length === 0) {
      pool = titleMatched.filter(
        (c) => Math.abs(c.durationSec - studioDurationSec) <= 15
      );
    }
  } else if (pool.length === 0) {
    pool = titleMatched;
  }

  return pool
    .map((c) => ({
      c,
      score: scoreStudioCandidate(c, track, artist, studioDurationSec),
    }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (studioDurationSec > 0) {
        return (
          Math.abs(a.c.durationSec - studioDurationSec) -
          Math.abs(b.c.durationSec - studioDurationSec)
        );
      }
      return 0;
    })
    .map((entry) => entry.c);
}

async function searchYouTubeStudioAudio(query: string): Promise<VideoCandidate[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const res = await fetch(searchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) return [];
    const html = await res.text();

    const marker = "var ytInitialData = ";
    const startIdx = html.indexOf(marker);
    if (startIdx === -1) return [];

    const jsonStart = startIdx + marker.length;
    const endIdx = html.indexOf(";</script>", jsonStart);
    if (endIdx === -1) return [];

    const data = JSON.parse(html.slice(jsonStart, endIdx));
    const renderers: Record<string, unknown>[] = [];
    collectVideoRenderers(data, renderers);

    const candidates: VideoCandidate[] = [];
    for (const vr of renderers) {
      const videoId = typeof vr.videoId === "string" ? vr.videoId : "";
      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) continue;

      const title = readRunsText(vr.title);
      const channel =
        readRunsText(vr.ownerText) || readRunsText(vr.longBylineText);
      const snippet = readSnippetText(vr);
      const lengthText = readRunsText(vr.lengthText);
      const durationSec = parseDurationTextToSeconds(lengthText);

      if (!title || durationSec < 45) continue;

      const hasProvidedToYouTube =
        /provided\s+to\s+youtube/i.test(snippet) ||
        /auto-generated\s+by\s+youtube/i.test(snippet);

      candidates.push({
        videoId,
        title,
        channel,
        snippet,
        durationSec,
        hasProvidedToYouTube,
        isTopic: /\btopic\b/i.test(channel) || /\bauto-generated\b/i.test(title),
        isVerifiedArtist: hasVerifiedArtistBadge(vr),
        isOfficialAudio: /\bofficial\s+audio\b|\baudio\s+only\b/i.test(title),
      });
    }

    return candidates;
  } catch {
    return [];
  }
}

async function fetchYouTubeWatchMetadata(videoId: string): Promise<VideoCandidate | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const html = await res.text();
    const lengthMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
    const titleMatch = html.match(/<meta\s+name="title"\s+content="([^"]+)"/i);
    const authorMatch = html.match(/"author"\s*:\s*"([^"]+)"/);

    const durationSec = lengthMatch ? parseInt(lengthMatch[1], 10) : 0;
    const title = titleMatch ? titleMatch[1] : "";
    const channel = authorMatch ? authorMatch[1] : "";
    const hasProvidedToYouTube = /Provided to YouTube/i.test(html);

    if (!title || durationSec < 45) return null;

    return {
      videoId,
      title,
      channel,
      snippet: hasProvidedToYouTube ? "Provided to YouTube" : "",
      durationSec,
      hasProvidedToYouTube,
      isTopic: /\btopic\b/i.test(channel),
      isVerifiedArtist: false,
      isOfficialAudio: /\bofficial\s+audio\b|\baudio\s+only\b/i.test(title),
    };
  } catch {
    return null;
  }
}

async function isEmbeddableYouTubeVideo(videoId: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function resolveViaGeminiGrounding(artist: string, track: string): Promise<string[]> {
  const ai = getGeminiClient();
  if (!ai) return [];

  try {
    const prompt = `Search YouTube for the auto-generated "- Topic" studio audio upload or "Official Audio" for "${track} ${artist} Topic" or "${track} ${artist} Official Audio". DO NOT return music videos, MV, live performances, covers, or remixes. Return the youtube.com/watch?v= URL.`;

    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const candidates = new Set<string>();
    const text = response.text ?? "";
    for (const id of extractYouTubeIdsFromString(text)) {
      candidates.add(id);
    }

    const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
    if (Array.isArray(chunks)) {
      for (const chunk of chunks) {
        const uri = chunk?.web?.uri;
        if (typeof uri === "string") {
          for (const id of extractYouTubeIdsFromString(uri)) {
            candidates.add(id);
          }
        }
      }
    }

    return Array.from(candidates);
  } catch (err) {
    console.error("Gemini YouTube grounding error:", err);
    return [];
  }
}

async function createServer() {
  const app = express();
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/youtube-resolve", async (req, res) => {
    const track = typeof req.query.track === "string" ? req.query.track.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim() : "";
    const studioDurationSec =
      typeof req.query.duration === "string" ? parseInt(req.query.duration, 10) : 0;

    if (!track || !artist) {
      res.status(400).json({ error: "Both 'track' and 'artist' query parameters are required." });
      return;
    }

    const cacheKey = `${artist.toLowerCase()}::${track.toLowerCase()}::${studioDurationSec}`;
    const cached = resolveCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      // Search specifically for "Provided to YouTube" Art Tracks, "- Topic" uploads, and Official Audio
      const [providedCandidates, topicCandidates, officialAudioCandidates, geminiIds] =
        await Promise.all([
          searchYouTubeStudioAudio(`"${track}" "${artist}" "Provided to YouTube"`),
          searchYouTubeStudioAudio(`"${track}" "${artist} - Topic"`),
          searchYouTubeStudioAudio(`"${track}" "${artist}" official audio`),
          resolveViaGeminiGrounding(artist, track),
        ]);

      // Deduplicate parsed YouTube candidates
      const candidateMap = new Map<string, VideoCandidate>();
      for (const c of [
        ...providedCandidates,
        ...topicCandidates,
        ...officialAudioCandidates,
      ]) {
        if (!candidateMap.has(c.videoId)) {
          candidateMap.set(c.videoId, c);
        }
      }

      // Inspect any Gemini-returned IDs not yet in candidateMap
      const missingGeminiIds = geminiIds.filter((id) => !candidateMap.has(id)).slice(0, 3);
      if (missingGeminiIds.length > 0) {
        const fetchedMeta = await Promise.all(
          missingGeminiIds.map((id) => fetchYouTubeWatchMetadata(id))
        );
        for (const meta of fetchedMeta) {
          if (meta && !candidateMap.has(meta.videoId)) {
            candidateMap.set(meta.videoId, meta);
          }
        }
      }

      const ranked = rankAndFilterStudioCandidates(
        Array.from(candidateMap.values()),
        track,
        artist,
        studioDurationSec
      );

      // Confirm embeddability via YouTube oEmbed on top matches
      const topCandidates = ranked.slice(0, 6);
      const embedChecks = await Promise.all(
        topCandidates.map(async (c) => ((await isEmbeddableYouTubeVideo(c.videoId)) ? c : null))
      );
      const validCandidates = embedChecks.filter((c): c is VideoCandidate => c !== null);

      const result: ResolveResult = {
        videoIds: validCandidates.map((c) => c.videoId),
        candidates: validCandidates.map((c) => ({
          videoId: c.videoId,
          title: c.title,
          channel: c.channel,
          durationSec: c.durationSec,
        })),
        source:
          geminiIds.length > 0 && (topicCandidates.length > 0 || officialAudioCandidates.length > 0)
            ? "hybrid"
            : geminiIds.length > 0
              ? "gemini-grounding"
              : "youtube-search",
      };

      if (result.videoIds.length > 0) {
        resolveCache.set(cacheKey, {
          data: result,
          expiresAt: Date.now() + CACHE_TTL_MS,
        });
      }

      res.json(result);
    } catch (error) {
      console.error("Failed to resolve studio audio video:", error);
      res.status(500).json({
        error: "Failed to resolve studio audio source",
        videoIds: [],
        candidates: [],
      });
    }
  });

  const lyricsFallbackCache = new Map<
    string,
    {
      data: {
        status: "unsynced" | "ai-fallback" | "not-found";
        plainLines: string[];
        source: "JioSaavn" | "Lyrics.ovh" | "Gemini AI" | "None";
        matchedTrackName?: string;
        matchedArtistName?: string;
      };
      expiresAt: number;
    }
  >();

  async function tryJioSaavnLyrics(cleanQuery: string): Promise<{
    plainLines: string[];
    matchedTrackName?: string;
    matchedArtistName?: string;
  } | null> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const searchRes = await fetch(
        `https://saavn.dev/api/search/songs?query=${encodeURIComponent(cleanQuery)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!searchRes.ok) return null;

      const searchJson = (await searchRes.json()) as {
        data?: {
          results?: Array<{
            id?: string;
            name?: string;
            hasLyrics?: boolean;
            lyrics?: string;
            artists?: { primary?: Array<{ name?: string }> };
          }>;
        };
      };

      const topSong = searchJson.data?.results?.[0];
      if (!topSong) return null;

      let rawLyrics = typeof topSong.lyrics === "string" ? topSong.lyrics : "";
      if (!rawLyrics && topSong.id && topSong.hasLyrics) {
        for (const lyricsUrl of [
          `https://saavn.dev/api/songs/${encodeURIComponent(topSong.id)}/lyrics`,
          `https://saavn.dev/api/lyrics?id=${encodeURIComponent(topSong.id)}`,
        ]) {
          try {
            const c2 = new AbortController();
            const t2 = setTimeout(() => c2.abort(), 3500);
            const lRes = await fetch(lyricsUrl, { signal: c2.signal });
            clearTimeout(t2);
            if (lRes.ok) {
              const lJson = (await lRes.json()) as {
                data?: { lyrics?: string };
                lyrics?: string;
              };
              const candidate = lJson.data?.lyrics ?? lJson.lyrics ?? "";
              if (candidate.trim()) {
                rawLyrics = candidate;
                break;
              }
            }
          } catch {
            // try next endpoint shape
          }
        }
      }

      if (!rawLyrics.trim()) return null;

      const lines = rawLyrics
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/?[^>]+(>|$)/g, "")
        .split(/\r?\n/)
        .map((l) => l.trim());

      return {
        plainLines: lines,
        matchedTrackName: topSong.name,
        matchedArtistName: topSong.artists?.primary?.[0]?.name,
      };
    } catch {
      return null;
    }
  }

  async function tryLyricsOvh(
    cleanArtist: string,
    cleanTitle: string
  ): Promise<string[] | null> {
    if (!cleanArtist || !cleanTitle) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) return null;

      const data = (await res.json()) as { lyrics?: string };
      if (typeof data.lyrics !== "string" || !data.lyrics.trim()) return null;

      return data.lyrics.split(/\r?\n/).map((l) => l.trim());
    } catch {
      return null;
    }
  }

  async function tryGeminiAiLyrics(
    cleanArtist: string,
    cleanTitle: string
  ): Promise<string[] | null> {
    const ai = getGeminiClient();
    if (!ai) return null;

    try {
      const prompt = `Find the accurate, complete lyrics for the song "${cleanTitle}"${cleanArtist ? ` by "${cleanArtist}"` : ""}. If this is an Indian regional, Carnatic, devotional, Telugu, or Hindi composition (for example Annamacharya keertanas), include the accurate native script stanza lines followed by clear English transliteration if helpful. Output ONLY the lyric lines separated by newlines (use blank lines between stanzas). Do not include markdown headers, bold labels, timestamps, or commentary. If accurate lyrics cannot be verified, output NOT_FOUND.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const raw = (response.text ?? "").trim();
      if (!raw || raw.toUpperCase().includes("NOT_FOUND")) {
        return null;
      }

      const cleaned = raw
        .replace(/^```[a-z]*\n?/i, "")
        .replace(/```$/i, "")
        .trim();

      const lines = cleaned.split(/\r?\n/).map((l) => l.trim());
      if (lines.filter(Boolean).length < 2) return null;
      return lines;
    } catch (err) {
      console.error("Gemini lyrics fallback error:", err);
      return null;
    }
  }

  app.get("/api/lyrics-fallback", async (req, res) => {
    const title = typeof req.query.title === "string" ? req.query.title.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim() : "";
    const cleanQuery = [title, artist].filter(Boolean).join(" ").trim();

    if (!title) {
      res.status(400).json({ error: "'title' query parameter is required." });
      return;
    }

    const cacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}`;
    const cached = lyricsFallbackCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    // Source 2: JioSaavn Community API
    const saavnMatch = await tryJioSaavnLyrics(cleanQuery);
    if (saavnMatch && saavnMatch.plainLines.length > 0) {
      const payload = {
        status: "unsynced" as const,
        plainLines: saavnMatch.plainLines,
        source: "JioSaavn" as const,
        matchedTrackName: saavnMatch.matchedTrackName,
        matchedArtistName: saavnMatch.matchedArtistName,
      };
      lyricsFallbackCache.set(cacheKey, {
        data: payload,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      res.json(payload);
      return;
    }

    // Source 3: Lyrics.ovh
    const ovhLines = await tryLyricsOvh(artist, title);
    if (ovhLines && ovhLines.length > 0) {
      const payload = {
        status: "unsynced" as const,
        plainLines: ovhLines,
        source: "Lyrics.ovh" as const,
      };
      lyricsFallbackCache.set(cacheKey, {
        data: payload,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      res.json(payload);
      return;
    }

    // Source 4: Gemini AI Fallback
    const geminiLines = await tryGeminiAiLyrics(artist, title);
    if (geminiLines && geminiLines.length > 0) {
      const payload = {
        status: "ai-fallback" as const,
        plainLines: geminiLines,
        source: "Gemini AI" as const,
      };
      lyricsFallbackCache.set(cacheKey, {
        data: payload,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
      res.json(payload);
      return;
    }

    res.json({
      status: "not-found",
      plainLines: [],
      source: "None",
    });
  });

  app.get("/api/yt-search", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const track = typeof req.query.track === "string" ? req.query.track.trim() : "";
    const artist = typeof req.query.artist === "string" ? req.query.artist.trim() : "";
    const studioDurationSec =
      typeof req.query.duration === "string" ? parseInt(req.query.duration, 10) || 0 : 0;

    res.setHeader("Access-Control-Allow-Origin", "*");

    if (!q) {
      res.status(400).json({ error: "Query parameter 'q' is required." });
      return;
    }

    try {
      const results = await searchYouTubeStudioAudio(q);
      const ranked = rankAndFilterStudioCandidates(
        results,
        track,
        artist,
        studioDurationSec
      );

      const top = ranked.slice(0, 6);
      const embedChecks = await Promise.all(
        top.map(async (c) => ((await isEmbeddableYouTubeVideo(c.videoId)) ? c : null))
      );
      const valid = embedChecks.filter((c): c is VideoCandidate => c !== null);

      if (valid.length === 0) {
        res.status(404).json({ error: "No matching YouTube audio found", videoIds: [], candidates: [] });
        return;
      }

      const best = valid[0];
      res.json({
        videoId: best.videoId,
        title: best.title,
        channel: best.channel,
        durationSec: best.durationSec,
        thumbnail: `https://i.ytimg.com/vi/${best.videoId}/hqdefault.jpg`,
        videoIds: valid.map((c) => c.videoId),
        candidates: valid.map((c) => ({
          videoId: c.videoId,
          title: c.title,
          channel: c.channel,
          durationSec: c.durationSec,
        })),
      });
    } catch (err) {
      res.status(500).json({ error: "Failed to search YouTube", detail: String(err) });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("Build not found");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Cadence server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error("Fatal server startup error:", err);
  process.exit(1);
});
