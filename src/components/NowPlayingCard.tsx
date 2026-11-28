import { useState } from "react";
import {
  CheckCircle2,
  Disc3,
  Link2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import type { LyricsStatus, Track } from "../types/music";
import { formatTime } from "../utils/lrcParser";

interface NowPlayingCardProps {
  track: Track | null;
  youtubeContainerId: string;
  activeVideoId: string | null;
  candidateCount: number;
  activeCandidateIndex: number;
  isResolvingVideo: boolean;
  videoError: string | null;
  lyricsStatus: LyricsStatus;
  onManualVideoSubmit: (input: string) => boolean;
  onCycleCandidate: () => void;
}

export function NowPlayingCard({
  track,
  youtubeContainerId,
  activeVideoId,
  candidateCount,
  activeCandidateIndex,
  isResolvingVideo,
  videoError,
  lyricsStatus,
  onManualVideoSubmit,
  onCycleCandidate,
}: NowPlayingCardProps) {
  const [manualInput, setManualInput] = useState("");
  const [manualFeedback, setManualFeedback] = useState<string | null>(null);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    const accepted = onManualVideoSubmit(manualInput.trim());
    if (accepted) {
      setManualInput("");
      setManualFeedback(null);
    } else {
      setManualFeedback("Enter a valid YouTube URL or 11-character video ID.");
    }
  };

  return (
    <aside className="flex flex-col gap-4 w-full">
      {/* Left-hand Now Playing Glassmorphic Card */}
      <div className="rounded-2xl bg-white/[0.06] border border-white/[0.1] backdrop-blur-2xl p-4 sm:p-5 shadow-2xl flex flex-col gap-5">
        {/* Track Header: High-res 600x600 Album Cover + Metadata */}
        {track ? (
          <div className="flex items-center gap-4 min-w-0">
            <div className="w-20 h-20 rounded-xl overflow-hidden bg-zinc-900 border border-white/10 shrink-0 shadow-lg">
              {track.artworkUrl ? (
                <img
                  src={track.artworkUrl}
                  alt={`${track.album} album art`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-zinc-500">
                  <Disc3 className="w-8 h-8" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 mb-1">
                <p className="text-xs font-medium text-emerald-400">
                  Studio Audio
                </p>

                {lyricsStatus === "synced" && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/25 text-[11px] font-medium text-emerald-300 whitespace-nowrap">
                    <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>Exact Sync</span>
                  </span>
                )}
                {lyricsStatus === "unsynced" && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-white/[0.1] border border-white/15 text-[11px] font-medium text-zinc-200 whitespace-nowrap">
                    Plain Lyrics
                  </span>
                )}
                {lyricsStatus === "ai-fallback" && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/25 text-[11px] font-medium text-amber-200 whitespace-nowrap">
                    AI Fallback
                  </span>
                )}
              </div>

              <h1 className="font-display text-lg sm:text-xl font-bold text-white leading-tight truncate">
                {track.title}
              </h1>
              <p className="text-sm text-zinc-200 truncate mt-0.5">
                {track.artist}
              </p>
              <p className="text-xs text-zinc-400 truncate mt-1 flex items-center gap-1.5">
                <span className="truncate">{track.album}</span>
                {track.durationMs > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {formatTime(Math.round(track.durationMs / 1000))}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-4">
            <div className="w-20 h-20 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center text-zinc-500 shrink-0">
              <Disc3 className="w-8 h-8" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-white">
                Select a Song
              </h1>
              <p className="text-sm text-zinc-400 mt-0.5">
                Search above to stream studio audio with live lyrics
              </p>
            </div>
          </div>
        )}

        {/* Visible Album-Art-Style Square Audio Card (>= 220px x 220px, zero overlays) */}
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              {isResolvingVideo && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
              )}
              <span>
                {isResolvingVideo
                  ? "Matching studio master audio..."
                  : activeVideoId
                    ? "YouTube Studio Audio"
                    : "Audio Player Ready"}
              </span>
            </span>

            {candidateCount > 1 && (
              <button
                type="button"
                onClick={onCycleCandidate}
                className="inline-flex items-center gap-1 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
                title="Try next studio audio upload"
              >
                <RefreshCw className="w-3 h-3" />
                <span>
                  Alt Audio ({activeCandidateIndex + 1}/{candidateCount})
                </span>
              </button>
            )}
          </div>

          <div className="w-full min-w-[220px] min-h-[220px] max-w-[340px] mx-auto aspect-square rounded-xl overflow-hidden bg-black border border-white/[0.1] shadow-xl">
            <div id={youtubeContainerId} className="w-full h-full" />
          </div>

          {videoError && (
            <p className="text-xs text-amber-300/90 leading-relaxed">
              {videoError}
            </p>
          )}
        </div>

        {/* Optional Manual YouTube URL / Video ID Paste Box */}
        <form onSubmit={handleManualSubmit} className="flex flex-col gap-1.5">
          <label
            htmlFor="manual-youtube-input"
            className="text-xs text-zinc-400 flex items-center gap-1.5"
          >
            <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Optional: Paste YouTube URL or Video ID</span>
          </label>
          <div className="flex items-center gap-2">
            <input
              id="manual-youtube-input"
              type="text"
              value={manualInput}
              onChange={(e) => {
                setManualInput(e.target.value);
                if (manualFeedback) setManualFeedback(null);
              }}
              placeholder="youtube.com/watch?v=... or video ID"
              className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-black/40 border border-white/[0.1] text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30 transition-colors"
            />
            <button
              type="submit"
              disabled={!manualInput.trim()}
              className="h-9 px-3.5 rounded-lg bg-white/[0.12] hover:bg-white/[0.2] text-xs font-semibold text-white transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              Load
            </button>
          </div>
          {manualFeedback && (
            <p className="text-xs text-rose-300">{manualFeedback}</p>
          )}
        </form>
      </div>
    </aside>
  );
}
