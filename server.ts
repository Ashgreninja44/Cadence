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
  durationSec: number;
  isTopic: boolean;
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

// Strictly exclude music videos, live versions, covers, remixes, instrumentals, etc.
const BANNED_TITLE_PATTERNS: RegExp[] = [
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
];

function isBannedTitle(title: string): boolean {
  return BANNED_TITLE_PATTERNS.some((pattern) => pattern.test(title));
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
      if (!videoId) continue;

      const title = readRunsText(vr.title);
      const channel =
        readRunsText(vr.ownerText) || readRunsText(vr.longBylineText);
      const lengthText = readRunsText(vr.lengthText);
      const durationSec = parseDurationTextToSeconds(lengthText);

      if (!title || durationSec <= 0) continue;

      candidates.push({
        videoId,
        title,
        channel,
        durationSec,
        isTopic: /\btopic\b/i.test(channel) || /\bauto-generated\b/i.test(title),
        isOfficialAudio: /\bofficial\s+audio\b/i.test(title),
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

    if (!title || durationSec <= 0) return null;

    return {
      videoId,
      title,
      channel,
      durationSec,
      isTopic: /\btopic\b/i.test(channel),
      isOfficialAudio: /\bofficial\s+audio\b/i.test(title),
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
      // Search specifically for "- Topic" and "Official Audio" studio uploads alongside Gemini Search Grounding
      const [topicCandidates, officialAudioCandidates, geminiIds] = await Promise.all([
        searchYouTubeStudioAudio(`${track} ${artist} Topic`),
        searchYouTubeStudioAudio(`${track} ${artist} Official Audio`),
        resolveViaGeminiGrounding(artist, track),
      ]);

      // Deduplicate parsed YouTube candidates
      const candidateMap = new Map<string, VideoCandidate>();
      for (const c of [...topicCandidates, ...officialAudioCandidates]) {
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

      // Strict studio-audio filter:
      // 1. Exclude banned MV / Live / Cover / Remix / Slowed / Instrumental titles
      // 2. Require candidate title to match requested track title
      // 3. Enforce ±4s duration match against studioDurationSec (when provided)
      const filtered = Array.from(candidateMap.values()).filter((c) => {
        if (isBannedTitle(c.title)) return false;
        if (!titleMatchesTrack(c.title, track)) return false;
        if (studioDurationSec > 0 && Math.abs(c.durationSec - studioDurationSec) > 4) {
          return false;
        }
        return true;
      });

      const lowerArtist = artist.toLowerCase();
      // Rank candidates: Topic channels first, then artist-channel / Official Audio, then closest studio duration
      filtered.sort((a, b) => {
        if (a.isTopic !== b.isTopic) return a.isTopic ? -1 : 1;
        const aArtistChannel = a.channel.toLowerCase().includes(lowerArtist);
        const bArtistChannel = b.channel.toLowerCase().includes(lowerArtist);
        if (aArtistChannel !== bArtistChannel) return aArtistChannel ? -1 : 1;
        if (a.isOfficialAudio !== b.isOfficialAudio) return a.isOfficialAudio ? -1 : 1;
        if (studioDurationSec > 0) {
          return (
            Math.abs(a.durationSec - studioDurationSec) -
            Math.abs(b.durationSec - studioDurationSec)
          );
        }
        return 0;
      });

      // Confirm embeddability via YouTube oEmbed on top matches
      const topCandidates = filtered.slice(0, 6);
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
    const studioDurationSec =
      typeof req.query.duration === "string" ? parseInt(req.query.duration, 10) || 0 : 0;

    res.setHeader("Access-Control-Allow-Origin", "*");

    if (!q) {
      res.status(400).json({ error: "Query parameter 'q' is required." });
      return;
    }

    try {
      const results = await searchYouTubeStudioAudio(q);
      const filtered = results.filter((c) => {
        if (isBannedTitle(c.title)) return false;
        if (track && !titleMatchesTrack(c.title, track)) return false;
        if (studioDurationSec > 0 && Math.abs(c.durationSec - studioDurationSec) > 4) {
          return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        if (a.isTopic !== b.isTopic) return a.isTopic ? -1 : 1;
        if (a.isOfficialAudio !== b.isOfficialAudio) return a.isOfficialAudio ? -1 : 1;
        if (studioDurationSec > 0) {
          return (
            Math.abs(a.durationSec - studioDurationSec) -
            Math.abs(b.durationSec - studioDurationSec)
          );
        }
        return 0;
      });

      const top = filtered.slice(0, 6);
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
