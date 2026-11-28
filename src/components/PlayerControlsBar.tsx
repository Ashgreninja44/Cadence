import { useEffect, useRef, useState } from "react";
import {
  Disc3,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Track } from "../types/music";
import { formatTime } from "../utils/lrcParser";

interface PlayerControlsBarProps {
  track: Track | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  hasPlayer: boolean;
  canSwitchTrack: boolean;
  onTogglePlay: () => void;
  onSeek: (seconds: number) => void;
  onRewind10: () => void;
  onForward10: () => void;
  onPrevTrack: () => void;
  onNextTrack: () => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}

export function PlayerControlsBar({
  track,
  isPlaying,
  currentTime,
  duration,
  volume,
  muted,
  hasPlayer,
  canSwitchTrack,
  onTogglePlay,
  onSeek,
  onRewind10,
  onForward10,
  onPrevTrack,
  onNextTrack,
  onVolumeChange,
  onToggleMute,
}: PlayerControlsBarProps) {
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const scrubValueRef = useRef(0);
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const safeDuration = duration > 0 ? duration : 0;
  const displayedTime = isScrubbing
    ? scrubValue
    : Math.min(Math.max(0, currentTime), safeDuration || Math.max(0, currentTime));

  useEffect(() => {
    if (!isScrubbing) {
      setScrubValue(currentTime);
      scrubValueRef.current = currentTime;
    }
  }, [currentTime, isScrubbing]);

  // Commit seek even if user releases pointer outside the slider track
  useEffect(() => {
    if (!isScrubbing) return;
    const handlePointerUp = () => {
      setIsScrubbing(false);
      onSeekRef.current(scrubValueRef.current);
    };
    window.addEventListener("pointerup", handlePointerUp);
    return () => window.removeEventListener("pointerup", handlePointerUp);
  }, [isScrubbing]);

  const progressPercent =
    safeDuration > 0 ? Math.min(100, (displayedTime / safeDuration) * 100) : 0;
  const effectiveVolume = muted ? 0 : volume;

  return (
    <footer
      aria-label="Playback controls"
      className="fixed bottom-0 inset-x-0 z-30 border-t border-white/[0.1] bg-[#08090d]/85 backdrop-blur-2xl shadow-[0_-12px_40px_rgba(0,0,0,0.6)]"
    >
      <div className="max-w-[1360px] mx-auto px-3 sm:px-8 py-2.5 sm:py-3 grid grid-cols-1 md:grid-cols-[240px_1fr_200px] lg:grid-cols-[280px_1fr_240px] items-center gap-2.5 md:gap-6">
        {/* Left: Active Track Summary */}
        <div className="hidden md:flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-900 border border-white/10 shrink-0">
            {track?.artworkUrl ? (
              <img
                src={track.artworkUrl}
                alt={`${track.album} cover`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-zinc-500">
                <Disc3 className="w-5 h-5" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white truncate">
              {track?.title ?? "No track selected"}
            </p>
            <p className="text-xs text-zinc-400 truncate">
              {track?.artist ?? "Search above to play"}
            </p>
          </div>
        </div>

        {/* Center: Transport Controls + Progress Scrubber */}
        <div className="flex flex-col items-center gap-1.5 w-full max-w-2xl mx-auto">
          <div className="flex items-center justify-center gap-2 sm:gap-3.5">
            <button
              type="button"
              onClick={onPrevTrack}
              disabled={!canSwitchTrack}
              aria-label="Previous track"
              title="Previous track"
              className="p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onRewind10}
              disabled={!hasPlayer}
              aria-label="Rewind 10 seconds"
              title="Rewind 10s"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span className="font-mono tabular-nums text-[11px] font-medium">
                10s
              </span>
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!hasPlayer}
              aria-label={isPlaying ? "Pause" : "Play"}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100 disabled:cursor-not-allowed flex items-center justify-center transition-all shadow-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={onForward10}
              disabled={!hasPlayer}
              aria-label="Forward 10 seconds"
              title="Forward 10s"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <span className="font-mono tabular-nums text-[11px] font-medium">
                10s
              </span>
              <RotateCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onNextTrack}
              disabled={!canSwitchTrack}
              aria-label="Next track"
              title="Next track"
              className="p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
              className="md:hidden p-2 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              {muted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2.5 w-full">
            <span className="font-mono tabular-nums text-[11px] text-zinc-400 w-10 text-right shrink-0">
              {formatTime(displayedTime)}
            </span>

            <input
              type="range"
              aria-label="Playback progress"
              min={0}
              max={safeDuration > 0 ? safeDuration : 100}
              step={0.1}
              disabled={!hasPlayer || safeDuration <= 0}
              value={safeDuration > 0 ? displayedTime : 0}
              onPointerDown={() => setIsScrubbing(true)}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setScrubValue(val);
                scrubValueRef.current = val;
                if (!isScrubbing) {
                  onSeek(val);
                }
              }}
              style={{
                background: `linear-gradient(to right, #ffffff 0%, #ffffff ${progressPercent}%, rgba(255, 255, 255, 0.18) ${progressPercent}%, rgba(255, 255, 255, 0.18) 100%)`,
              }}
              className="cadence-slider flex-1 h-1 rounded-full disabled:opacity-40"
            />

            <span className="font-mono tabular-nums text-[11px] text-zinc-400 w-10 shrink-0">
              {formatTime(safeDuration)}
            </span>
          </div>
        </div>

        {/* Right: Mute Toggle & Volume Slider */}
        <div className="hidden md:flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted || volume === 0 ? "Unmute" : "Mute"}
            className="p-2 rounded-lg text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            {muted || volume === 0 ? (
              <VolumeX className="w-4 h-4" />
            ) : (
              <Volume2 className="w-4 h-4" />
            )}
          </button>

          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={100}
            step={1}
            value={effectiveVolume}
            onChange={(e) => onVolumeChange(parseInt(e.target.value, 10))}
            style={{
              background: `linear-gradient(to right, rgba(52, 211, 153, 0.9) 0%, rgba(52, 211, 153, 0.9) ${effectiveVolume}%, rgba(255, 255, 255, 0.18) ${effectiveVolume}%, rgba(255, 255, 255, 0.18) 100%)`,
            }}
            className="cadence-slider w-24 lg:w-28 h-1 rounded-full"
          />
        </div>
      </div>
    </footer>
  );
}
