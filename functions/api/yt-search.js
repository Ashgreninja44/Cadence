const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const BANNED_TITLE_PATTERNS = [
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

function readSnippetText(vr) {
  const parts = [];
  if (Array.isArray(vr.detailedMetadataSnippets)) {
    for (const s of vr.detailedMetadataSnippets) {
      const text = readRunsText(s?.snippetText);
      if (text) parts.push(text);
    }
  }
  const desc = readRunsText(vr.descriptionSnippet);
  if (desc) parts.push(desc);
  return parts.join(" ").trim();
}

function hasVerifiedArtistBadge(vr) {
  if (!Array.isArray(vr.ownerBadges)) return false;
  return vr.ownerBadges.some((b) => {
    const style = b?.metadataBadgeRenderer?.style || "";
    const tooltip = b?.metadataBadgeRenderer?.tooltip || "";
    return (
      /VERIFIED_ARTIST|OFFICIAL_ARTIST/i.test(style) ||
      /Official Artist Channel/i.test(tooltip)
    );
  });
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

function hasDisallowedKeyword(candidateTitle, requestedTrack) {
  return BANNED_TITLE_PATTERNS.some((pattern) => {
    if (!pattern.test(candidateTitle)) return false;
    // Allow keyword if the requested studio track title itself contains it (e.g. a Live album track or Remix)
    if (requestedTrack && pattern.test(requestedTrack)) return false;
    return true;
  });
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

function matchesRequestedArtist(candidate, requestedArtist) {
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

function scoreCandidate(candidate, requestedTrack, requestedArtist, studioDurationSec) {
  let score = 0;

  // 1. Duration-match scoring (crucial for LRCLIB sync)
  if (studioDurationSec > 0) {
    const diff = Math.abs(candidate.durationSec - studioDurationSec);
    if (diff <= 2) {
      score += 140;
    } else if (diff <= 5) {
      score += 115 - diff * 5;
    } else if (diff <= 15) {
      score += 35 - (diff - 5) * 3;
    } else {
      // Heavily penalize videos >15s shorter or longer (e.g. 13:42 short film vs 5:57 audio)
      score -= 400 + Math.min(300, diff);
    }
  }

  // 2. Channel authority & Art Track boost
  if (candidate.hasProvidedToYouTube) score += 150;
  if (candidate.isTopic) score += 130;
  if (candidate.isVerifiedArtist) score += 90;
  if (candidate.isOfficialAudio) score += 55;

  if (requestedArtist) {
    if (matchesRequestedArtist(candidate, requestedArtist)) {
      score += 85;
    } else if (candidate.isTopic || candidate.hasProvidedToYouTube) {
      // e.g. "Release - Topic" for an unrelated artist sharing the same song title
      score -= 130;
    }
  }

  // Prefer Art Tracks / official studio audio over fan lyric re-uploads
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
  const artist = (url.searchParams.get("artist") || "").trim();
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
      const snippet = readSnippetText(vr);
      const durationSec = parseDurationTextToSeconds(readRunsText(vr.lengthText));

      // Filter out livestreams (0s) and ultra-short clips
      if (!title || durationSec < 45) continue;

      seenIds.add(videoId);
      const thumbs = vr.thumbnail?.thumbnails;
      const thumbnail =
        Array.isArray(thumbs) && thumbs.length > 0
          ? thumbs[thumbs.length - 1].url
          : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

      const hasProvidedToYouTube =
        /provided\s+to\s+youtube/i.test(snippet) ||
        /auto-generated\s+by\s+youtube/i.test(snippet);

      parsed.push({
        videoId,
        title,
        channel,
        snippet,
        durationSec,
        thumbnail,
        hasProvidedToYouTube,
        isTopic: /\btopic\b/i.test(channel) || /\bauto-generated\b/i.test(title),
        isVerifiedArtist: hasVerifiedArtistBadge(vr),
        isOfficialAudio: /\bofficial\s+audio\b|\baudio\s+only\b/i.test(title),
      });
    }

    // Track title match gate
    const titleMatched = parsed.filter((c) => titleMatchesTrack(c.title, track));

    // Avoid MV / short film / slowed / reverb / sped up / 8d / live unless no studio audio match exists
    const cleanStudioPool = titleMatched.filter(
      (c) => !hasDisallowedKeyword(c.title, track)
    );

    let pool = cleanStudioPool;
    if (studioDurationSec > 0) {
      const within5s = cleanStudioPool.filter(
        (c) => Math.abs(c.durationSec - studioDurationSec) <= 5
      );
      const within15s = cleanStudioPool.filter(
        (c) => Math.abs(c.durationSec - studioDurationSec) <= 15
      );

      if (within5s.length > 0) {
        pool = within5s;
      } else if (within15s.length > 0) {
        pool = within15s;
      } else if (cleanStudioPool.length === 0) {
        // Last resort only if zero clean studio matches exist, still rejecting >15s mismatches
        pool = titleMatched.filter(
          (c) => Math.abs(c.durationSec - studioDurationSec) <= 15
        );
      }
    } else if (pool.length === 0) {
      pool = titleMatched;
    }

    const scored = pool
      .map((c) => ({
        candidate: c,
        score: scoreCandidate(c, track, artist, studioDurationSec),
      }))
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (studioDurationSec > 0) {
          return (
            Math.abs(a.candidate.durationSec - studioDurationSec) -
            Math.abs(b.candidate.durationSec - studioDurationSec)
          );
        }
        return 0;
      });

    const top = scored.slice(0, 6).map((s) => s.candidate);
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
