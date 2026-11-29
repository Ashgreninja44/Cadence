import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownUp, Disc3, ExternalLink, Loader2, Music2 } from "lucide-react";
import type {
  LyricLine,
  LyricsSource,
  LyricsStatus,
  Track,
  YouTubeCandidate,
} from "../types/music";
import { formatTime } from "../utils/lrcParser";

interface LyricsPanelProps {
  track: Track | null;
  status: LyricsStatus;
  source?: LyricsSource;
  syncedLines: LyricLine[];
  plainLines: string[];
  activeLineIndex: number;
  currentTime: number;
  activeVideoId: string | null;
  activeVideoMeta: YouTubeCandidate | null;
  albumCopyright?: string;
  onSeekToLine: (lineTime: number) => void;
}

const SOURCE_LINKS: Record<Exclude<LyricsSource, "None">, string> = {
  LRCLIB: "https://lrclib.net",
  JioSaavn: "https://www.jiosaavn.com",
  "Lyrics.ovh": "https://lyrics.ovh",
  "Gemini AI": "https://ai.google.dev",
};

export function LyricsPanel({
  track,
  status,
  source,
  syncedLines,
  plainLines,
  activeLineIndex,
  currentTime,
  activeVideoId,
  activeVideoMeta,
  albumCopyright,
  onSeekToLine,
}: LyricsPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastScrolledIndexRef = useRef<number>(-1);
  const pauseTimerRef = useRef<number | null>(null);

  const [isAutoScrollPaused, setIsAutoScrollPaused] = useState(false);

  const scrollToActiveLine = useCallback((index: number) => {
    const container = containerRef.current;
    const activeLine = lineRefs.current[index];
    if (!container || !activeLine) return;

    const targetTop =
      activeLine.offsetTop -
      container.clientHeight / 2 +
      activeLine.clientHeight / 2;

    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: "smooth",
    });
  }, []);

  // Reset scroll tracking when track or lyrics change
  useEffect(() => {
    lastScrolledIndexRef.current = -1;
    setIsAutoScrollPaused(false);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [track?.id, status]);

  useEffect(() => {
    return () => {
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
      }
    };
  }, []);

  // Auto-scroll ONLY inside the isolated lyrics container when active line changes
  useEffect(() => {
    if (status !== "synced") return;
    if (isAutoScrollPaused) return;
    if (activeLineIndex < 0) return;
    if (activeLineIndex === lastScrolledIndexRef.current) return;

    lastScrolledIndexRef.current = activeLineIndex;
    scrollToActiveLine(activeLineIndex);
  }, [activeLineIndex, isAutoScrollPaused, scrollToActiveLine, status]);

  const handleManualScrollIntent = useCallback(() => {
    if (status !== "synced") return;

    setIsAutoScrollPaused(true);
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
    }
    pauseTimerRef.current = window.setTimeout(() => {
      setIsAutoScrollPaused(false);
      pauseTimerRef.current = null;
    }, 3000);
  }, [status]);

  const handleResyncClick = useCallback(() => {
    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }
    setIsAutoScrollPaused(false);
    if (activeLineIndex >= 0) {
      lastScrolledIndexRef.current = activeLineIndex;
      scrollToActiveLine(activeLineIndex);
    }
  }, [activeLineIndex, scrollToActiveLine]);

  const audioThumbUrl = activeVideoId
    ? `https://i.ytimg.com/vi/${activeVideoId}/mqdefault.jpg`
    : track?.artworkUrl || "";
  const audioTitle = activeVideoMeta?.title || track?.title || "No audio loaded";
  const audioChannel = activeVideoMeta?.channel || track?.artist || "";
  const copyrightLine = albumCopyright || track?.copyright;
  const youtubeWatchUrl = activeVideoId
    ? `https://www.youtube.com/watch?v=${activeVideoId}`
    : "https://www.youtube.com";

  const resolvedSource = source && source !== "None" ? source : "LRCLIB";
  const sourceHref = SOURCE_LINKS[resolvedSource];
  const sourcePrefix =
    status === "synced"
      ? "Lyrics synced via "
      : status === "ai-fallback"
        ? "Static lyrics via "
        : status === "unsynced"
          ? "Plain lyrics via "
          : "Lyrics powered by ";

  return (
    <section
      aria-label="Live synced lyrics and attribution"
      className="flex flex-col h-[72vh] lg:h-[calc(100vh-180px)] min-h-[500px] rounded-2xl bg-white/[0.04] border border-white/[0.09] backdrop-blur-2xl shadow-2xl overflow-hidden"
    >
      {/* Top Header */}
      <div className="flex items-center justify-between gap-4 px-6 sm:px-8 py-4 border-b border-white/[0.07] shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="font-display text-sm font-semibold text-zinc-200 whitespace-nowrap">
            {status === "ai-fallback" ? "Static Lyrics" : "Lyrics"}
          </h2>
          {track && (
            <>
              <span aria-hidden="true" className="text-zinc-600">
                ·
              </span>
              <span className="text-xs text-zinc-400 truncate">
                {track.title} — {track.artist}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {status === "synced" && (
            <>
              <span className="font-mono tabular-nums text-xs text-zinc-400">
                {formatTime(Math.max(0, currentTime))}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
                Exact Sync
              </span>
            </>
          )}
          {status === "unsynced" && (
            <span className="px-2.5 py-0.5 rounded-full bg-white/[0.1] border border-white/15 text-[11px] font-medium text-zinc-200 whitespace-nowrap">
              Plain Lyrics
            </span>
          )}
          {status === "ai-fallback" && (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-[11px] font-medium text-amber-200 whitespace-nowrap">
              AI Fallback
            </span>
          )}
        </div>
      </div>

      {/* Independent Scrollable Lyrics Area (flex-1) */}
      <div className="relative flex-1 min-h-0">
        {status === "idle" && (
          <div className="h-full flex flex-col items-center justify-center px-8 text-center">
            <Music2 className="w-10 h-10 text-zinc-500 mb-3" aria-hidden="true" />
            <p className="font-display text-lg font-semibold text-white">
              Ready for Live Lyrics
            </p>
            <p className="text-sm text-zinc-400 mt-1 max-w-md">
              Search for any song in the top bar and pick a track to stream full
              audio with real-time synchronized lyrics.
            </p>
          </div>
        )}

        {status === "loading" && (
          <div className="h-full flex flex-col items-center justify-center px-8 text-center">
            <Loader2
              className="w-8 h-8 text-emerald-400 animate-spin mb-3"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-zinc-300">
              Searching lyrics across LRCLIB, JioSaavn, Lyrics.ovh & AI...
            </p>
          </div>
        )}

        {(status === "not-found" || status === "error") && (
          <div className="h-full flex flex-col items-center justify-center px-8 text-center">
            <Music2 className="w-9 h-9 text-zinc-500 mb-3" aria-hidden="true" />
            <p className="font-display text-lg font-semibold text-white">
              {status === "error" ? "Unable to Load Lyrics" : "No Lyrics Found"}
            </p>
            <p className="text-sm text-zinc-400 mt-1 max-w-md">
              {status === "error"
                ? "Lyrics providers did not respond. You can keep listening via the YouTube player."
                : "No lyrics were found across our open-source databases or AI lookup for this track."}
            </p>
          </div>
        )}

        {status === "synced" && (
          <div
            ref={containerRef}
            onWheel={handleManualScrollIntent}
            onTouchMove={handleManualScrollIntent}
            className="h-full overflow-y-auto relative lyrics-scroll lyrics-mask px-6 sm:px-10 md:px-12 py-[24vh]"
          >
            <div className="flex flex-col gap-5 sm:gap-6 max-w-3xl">
              {syncedLines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                const isPast = activeLineIndex >= 0 && idx < activeLineIndex;
                const isInstrumental =
                  Boolean(line.isInstrumental) || line.text.trim() === "";

                const stateClasses = isActive
                  ? isInstrumental
                    ? "text-white opacity-100 font-bold drop-shadow-[0_0_20px_rgba(255,255,255,0.55)]"
                    : "text-white opacity-100 scale-105 font-bold drop-shadow-[0_0_24px_rgba(255,255,255,0.45)]"
                  : isPast
                    ? "text-white opacity-100 hover:opacity-90 font-semibold"
                    : "text-white/35 hover:text-white/80 font-semibold";

                return (
                  <button
                    key={`${line.time}-${idx}`}
                    ref={(el) => {
                      lineRefs.current[idx] = el;
                    }}
                    type="button"
                    aria-label={
                      isInstrumental
                        ? `Instrumental break at ${formatTime(line.time)}`
                        : undefined
                    }
                    onClick={() => {
                      setIsAutoScrollPaused(false);
                      onSeekToLine(line.time);
                    }}
                    className={`group text-left transition-all duration-300 ease-out origin-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded-lg py-1 ${stateClasses}`}
                  >
                    {isInstrumental ? (
                      <span
                        className={`inline-block text-[1.25rem] font-bold leading-none select-none ${
                          isActive ? "note-break-pulse" : ""
                        }`}
                        aria-hidden="true"
                      >
                        ♪
                      </span>
                    ) : (
                      <span className="block font-display text-2xl sm:text-3xl lg:text-[2.15rem] leading-snug tracking-tight">
                        {line.text}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {(status === "unsynced" || status === "ai-fallback") && (
          <div className="h-full overflow-y-auto relative lyrics-scroll px-6 sm:px-10 md:px-12 py-8">
            <div className="flex flex-col gap-3 max-w-2xl">
              {plainLines.map((line, idx) =>
                line === "" ? (
                  <div key={idx} className="h-3" aria-hidden="true" />
                ) : (
                  <p
                    key={idx}
                    className="font-display text-xl sm:text-2xl font-medium text-zinc-100 leading-relaxed"
                  >
                    {line}
                  </p>
                )
              )}
            </div>
          </div>
        )}

        {/* Floating Re-sync Scroll Pill Button */}
        {status === "synced" && isAutoScrollPaused && (
          <div className="pointer-events-none absolute bottom-5 inset-x-0 flex justify-center z-20">
            <button
              type="button"
              onClick={handleResyncClick}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-zinc-900/90 hover:bg-zinc-800 border border-white/20 text-xs font-semibold text-white shadow-xl backdrop-blur-xl transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <ArrowDownUp
                className="w-3.5 h-3.5 text-emerald-400"
                aria-hidden="true"
              />
              <span>Re-sync Scroll</span>
            </button>
          </div>
        )}
      </div>

      {/* Persistent Bottom-Right Credits & Attribution Bar */}
      <div
        aria-label="Credits and attribution"
        className="shrink-0 border-t border-white/[0.08] bg-black/45 backdrop-blur-xl px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        {/* Audio Source Thumbnail + Channel/Title + Attribution Badge */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
            {audioThumbUrl ? (
              <img
                src={audioThumbUrl}
                alt={`${audioTitle} source thumbnail`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-500">
                <Disc3 className="w-4 h-4" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {audioTitle}
              </p>
              <a
                href={youtubeWatchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-[10px] font-medium text-zinc-200 whitespace-nowrap shrink-0 transition-colors"
              >
                <span>Audio via YouTube Embed</span>
                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
              </a>
            </div>
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">
              {audioChannel || "Studio audio stream"}
              {track?.releaseYear ? ` · ${track.releaseYear}` : ""}
              {copyrightLine ? ` · ${copyrightLine}` : ""}
            </p>
          </div>
        </div>

        {/* Dynamic Lyrics Source & Metadata Provider Credits */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-400 shrink-0 sm:text-right">
          <span>
            {sourcePrefix}
            <a
              href={sourceHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-200 hover:text-white underline decoration-white/25 underline-offset-2"
            >
              {resolvedSource}
            </a>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Metadata via{" "}
            <a
              href={
                track?.trackViewUrl ||
                "https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/"
              }
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-200 hover:text-white underline decoration-white/25 underline-offset-2"
            >
              iTunes API
            </a>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            built by{" "}
            <a
              href="https://darshitsarma.ai.studio/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-zinc-200 hover:text-white underline decoration-white/25 underline-offset-2"
            >
              Darshit
            </a>
          </span>
        </div>
      </div>
    </section>
  );
}
