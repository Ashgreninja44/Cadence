const NOISE_PARENS_REGEX =
  /\s*[\(\[](?:[^)\]]*(?:official|audio|video|lyric(?:s|al)?|remaster(?:ed)?|deluxe|version|live|hd|4k|hq|visualizer|full\s+song|topic|feat\.|ft\.|from\s+["'“].*?["'”]|soundtrack|ost|original)[^)\]]*)[\)\]]/gi;

const METADATA_TAG_REGEX =
  /\b(?:raaga|ragam|tala|talam|composer|music\s+by|lyrics\s+by|singer|vocals|starring)\s*[:\-]\s*[^|,\n]+/gi;

const CHANNEL_SUFFIX_REGEX =
  /\s*(?:-|–|—)\s*(?:topic|vevo|official(?:\s+channel)?|music|records)\b/gi;

export function sanitizeMediaTitle(raw: string): string {
  if (!raw) return "";

  let cleaned = raw;

  // Drop pipe-delimited trailing segments (e.g. "Song Name | Raaga: ... | Channel")
  if (cleaned.includes("|")) {
    const segments = cleaned
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length > 0) {
      cleaned = segments[0];
    }
  }

  // Remove composer/raaga inline tags
  cleaned = cleaned.replace(METADATA_TAG_REGEX, " ");

  // Remove parenthetical & bracketed video/audio noise
  cleaned = cleaned.replace(NOISE_PARENS_REGEX, " ");

  // Remove trailing "- Topic", "- Official", etc.
  cleaned = cleaned.replace(CHANNEL_SUFFIX_REGEX, " ");

  // Collapse whitespace & trim stray punctuation
  cleaned = cleaned
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:|/]+|[\s\-–—:|/]+$/g, "")
    .trim();

  return cleaned;
}

export function sanitizeArtistName(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\bVEVO$/i, "")
    .replace(/\s+Official$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildCleanLyricsQuery(
  trackTitle: string,
  artistName: string,
  youtubeTitle?: string
): {
  cleanTitle: string;
  cleanArtist: string;
  cleanQuery: string;
} {
  let cleanTitle = sanitizeMediaTitle(trackTitle);
  const cleanArtist = sanitizeArtistName(artistName);

  // If no cleanTitle from trackTitle, try extracting from YouTube title
  if (!cleanTitle && youtubeTitle) {
    cleanTitle = sanitizeMediaTitle(youtubeTitle);
  }

  // If trackTitle starts with "Artist - Title", strip redundant leading artist
  if (cleanArtist && cleanTitle.toLowerCase().startsWith(`${cleanArtist.toLowerCase()} - `)) {
    cleanTitle = cleanTitle.slice(cleanArtist.length + 3).trim();
  }

  const cleanQuery = [cleanTitle, cleanArtist].filter(Boolean).join(" ").trim();
  return {
    cleanTitle: cleanTitle || trackTitle.trim(),
    cleanArtist: cleanArtist || artistName.trim(),
    cleanQuery,
  };
}
