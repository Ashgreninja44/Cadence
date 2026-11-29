import type { LyricLine } from "../types/music";

const TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrc(lrcContent: string): LyricLine[] {
  if (!lrcContent) return [];

  const lines = lrcContent.split(/\r?\n/);
  const parsed: LyricLine[] = [];

  for (const rawLine of lines) {
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    TIMESTAMP_REGEX.lastIndex = 0;

    while ((match = TIMESTAMP_REGEX.exec(rawLine)) !== null) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseInt(match[2], 10);
      const fractionRaw = match[3] ?? "0";
      const fraction =
        fractionRaw.length === 3
          ? parseInt(fractionRaw, 10) / 1000
          : fractionRaw.length === 2
            ? parseInt(fractionRaw, 10) / 100
            : parseInt(fractionRaw, 10) / 10;

      timestamps.push(minutes * 60 + seconds + fraction);
    }

    if (timestamps.length === 0) {
      continue;
    }

    const rawText = rawLine.replace(TIMESTAMP_REGEX, "").trim();
    const isInstrumental = rawText === "" || rawText === "♪" || rawText === "♫";
    const text = isInstrumental ? "" : rawText;

    for (const time of timestamps) {
      parsed.push({ time, text, isInstrumental });
    }
  }

  parsed.sort((a, b) => a.time - b.time);

  // Case A: Preserve empty timestamped lines as instrumental markers, collapsing consecutive duplicates
  const cleaned: LyricLine[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (
      item.isInstrumental &&
      cleaned.length > 0 &&
      cleaned[cleaned.length - 1].isInstrumental
    ) {
      continue;
    }
    cleaned.push(item);
  }

  if (cleaned.length === 0) return [];

  // Case B: Insert virtual instrumental break (♪) ~2.5s into gaps >= 5.0s between sung lines
  const withGaps: LyricLine[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const current = cleaned[i];
    withGaps.push(current);

    const next = cleaned[i + 1];
    if (next && !current.isInstrumental && !next.isInstrumental) {
      const gap = next.time - current.time;
      if (gap >= 5.0) {
        withGaps.push({
          time: Number((current.time + 2.5).toFixed(2)),
          text: "",
          isInstrumental: true,
        });
      }
    }
  }

  // Case C: If the first line starts at or after 4.0s, insert an initial ♪ row at 00:00.00
  if (withGaps[0].time >= 4.0) {
    if (withGaps[0].isInstrumental) {
      withGaps[0] = { ...withGaps[0], time: 0 };
    } else {
      withGaps.unshift({ time: 0, text: "", isInstrumental: true });
    }
  }

  return withGaps;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function parseLocalAudioFilename(filename: string): { artist: string; title: string } {
  const withoutExt = filename.replace(/\.[^/.]+$/, "").trim();
  // Strip leading track numbers like "01 - ", "01. ", "1 "
  const noLeadingTrackNum = withoutExt.replace(/^\d{1,2}\s*[-._]\s*/, "").trim();

  const dashSplit = noLeadingTrackNum.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2) {
    return {
      artist: dashSplit[0].trim(),
      title: dashSplit.slice(1).join(" - ").trim(),
    };
  }

  return {
    artist: "",
    title: noLeadingTrackNum || "Local Audio",
  };
}
