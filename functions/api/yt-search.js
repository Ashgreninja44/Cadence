const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const BANNED_TITLE_PATTERNS = [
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

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
      ...CORS_HEADERS,
    },
  });
}

function readRunsText(field) {
  if (!field || typeof field !== "object") return "";
  if (typeof field.simpleText === "string") return field.simpleText;
  if (Array.isArray(field.runs)) {
    return field.runs.map((r) => r.text || "").join("");
  }
  return "";
}

function parseDurationTextToSeconds(text) {
  if (!text || typeof text !== "string") return 0;
  const parts = text
    .trim()
    .split(":")
    .map((p) => parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function isBannedTitle(title) {
  return BANNED_TITLE_PATTERNS.some((pattern) => pattern.test(title));
}

function titleMatchesTrack(candidateTitle, requestedTrack) {
  if (!requestedTrack) return true;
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

function collectVideoRenderers(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out);
    }
    return;
  }
  if (node.videoRenderer && typeof node.videoRenderer === "object") {
    out.push(node.videoRenderer);
  }
  for (const [key, value] of Object.entries(node)) {
    // Skip Shorts shelves and playlists
    if (key === "reelShelfRenderer" || key === "playlistRenderer") continue;
    if (value && typeof value === "object") {
      collectVideoRenderers(value, out);
    }
  }
}

function extractYtInitialData(html) {
  for (const marker of ["var ytInitialData = ", 'window["ytInitialData"] = ']) {
    const startIdx = html.indexOf(marker);
    if (startIdx === -1) continue;
    const jsonStart = startIdx + marker.length;
    const endIdx = html.indexOf(";</script>", jsonStart);
    if (endIdx === -1) continue;
    try {
      return JSON.parse(html.slice(jsonStart, endIdx));
    } catch {
      // try next marker
    }
  }
  return null;
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const track = (url.searchParams.get("track") || "").trim();
  const studioDurationSec = parseInt(url.searchParams.get("duration") || "0", 10) || 0;

  if (!q) {
    return jsonResponse({ error: "Query parameter 'q' is required." }, 400);
  }

  try {
    const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
    const ytRes = await fetch(searchUrl, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    });

    if (!ytRes.ok) {
      return jsonResponse(
        { error: `YouTube search returned HTTP ${ytRes.status}` },
        502
      );
    }

    const html = await ytRes.text();
    const initialData = extractYtInitialData(html);
    if (!initialData) {
      return jsonResponse({ error: "Could not parse ytInitialData" }, 502);
    }

    const renderers = [];
    collectVideoRenderers(initialData, renderers);

    const parsed = [];
    const seenIds = new Set();

    for (const vr of renderers) {
      const videoId = typeof vr.videoId === "string" ? vr.videoId : "";
      if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || seenIds.has(videoId)) continue;

      const navUrl = vr.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || "";
      if (typeof navUrl === "string" && navUrl.includes("/shorts/")) continue;

      const title = readRunsText(vr.title);
      const channel =
        readRunsText(vr.ownerText) || readRunsText(vr.longBylineText);
      const durationSec = parseDurationTextToSeconds(readRunsText(vr.lengthText));

      // Filter out livestreams (0s) and ultra-short clips
      if (!title || durationSec < 45) continue;

      seenIds.add(videoId);
      const thumbs = vr.thumbnail?.thumbnails;
      const thumbnail =
        Array.isArray(thumbs) && thumbs.length > 0
          ? thumbs[thumbs.length - 1].url
          : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      parsed.push({
        videoId,
        title,
        channel,
        durationSec,
        thumbnail,
        isTopic: /\btopic\b/i.test(channel) || /\bauto-generated\b/i.test(title),
        isOfficialAudio: /\bofficial\s+audio\b/i.test(title),
      });
    }

    // Apply studio-audio exclusions & optional ±4s studio duration filter
    const nonBanned = parsed.filter(
      (c) => !isBannedTitle(c.title) && titleMatchesTrack(c.title, track)
    );

    const durationFiltered =
      studioDurationSec > 0
        ? nonBanned.filter((c) => Math.abs(c.durationSec - studioDurationSec) <= 4)
        : nonBanned;

    const pool = durationFiltered;

    pool.sort((a, b) => {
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

    const top = pool.slice(0, 6);
    if (top.length === 0) {
      return jsonResponse({ error: "No matching YouTube audio found" }, 404);
    }

    const best = top[0];
    return jsonResponse({
      videoId: best.videoId,
      title: best.title,
      channel: best.channel,
      durationSec: best.durationSec,
      thumbnail: best.thumbnail,
      videoIds: top.map((c) => c.videoId),
      candidates: top.map((c) => ({
        videoId: c.videoId,
        title: c.title,
        channel: c.channel,
        durationSec: c.durationSec,
        thumbnail: c.thumbnail,
      })),
    });
  } catch (err) {
    return jsonResponse(
      { error: "Failed to query YouTube search", detail: String(err) },
      500
    );
  }
}
