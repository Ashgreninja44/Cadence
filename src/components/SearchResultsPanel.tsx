import { Disc3, Play, X } from "lucide-react";
import type { Track } from "../types/music";
import { formatTime } from "../utils/lrcParser";

interface SearchResultsPanelProps {
  results: Track[];
  isOpen: boolean;
  isSearching: boolean;
  error: string | null;
  activeTrackId?: string;
  onSelectTrack: (track: Track) => void;
  onClose: () => void;
  onQuickSearch: (term: string) => void;
}

const QUICK_PICKS = [
  "Beat It Michael Jackson",
  "golden hour JVKE",
  "Blinding Lights The Weeknd",
  "Bohemian Rhapsody Queen",
];

export function SearchResultsPanel({
  results,
  isOpen,
  isSearching,
  error,
  activeTrackId,
  onSelectTrack,
  onClose,
  onQuickSearch,
}: SearchResultsPanelProps) {
  if (!isOpen) return null;

  return (
    <section
      aria-label="Search results"
      className="relative z-20 mx-auto w-full max-w-[1360px] px-4 sm:px-8 pt-4"
    >
      <div className="rounded-2xl bg-[#0e0f13]/90 border border-white/10 backdrop-blur-2xl shadow-2xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-zinc-300">
              {isSearching
                ? "Searching iTunes catalog..."
                : results.length > 0
                  ? `${results.length} songs found`
                  : "Try a search"}
            </span>
            <span aria-hidden="true" className="text-zinc-600 hidden sm:inline">
              ·
            </span>
            <div className="hidden sm:flex items-center gap-1.5">
              {QUICK_PICKS.map((pick) => (
                <button
                  key={pick}
                  type="button"
                  onClick={() => onQuickSearch(pick)}
                  className="px-2.5 py-1 rounded-md text-xs text-zinc-300 bg-white/[0.06] hover:bg-white/[0.12] hover:text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  {pick}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close search results"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            <span>Close</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {error ? (
          <div className="px-5 py-6 text-sm text-rose-300">{error}</div>
        ) : results.length === 0 && !isSearching ? (
          <div className="px-5 py-8 text-sm text-zinc-400 text-center">
            No matching songs found. Try another song title or artist name.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 max-h-[58vh] overflow-y-auto lyrics-scroll">
            {results.map((track) => {
              const isSelected = track.id === activeTrackId;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => onSelectTrack(track)}
                  className={`group flex items-center gap-3.5 p-3 rounded-xl text-left border transition-all duration-150 cursor-pointer ${
                    isSelected
                      ? "bg-white/[0.14] border-white/25"
                      : "bg-white/[0.04] border-white/[0.06] hover:bg-white/[0.1] hover:border-white/15"
                  }`}
                >
                  <div className="relative w-14 h-14 rounded-lg overflow-hidden bg-zinc-800 shrink-0">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt={`${track.album} cover`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-500">
                        <Disc3 className="w-6 h-6" />
                      </div>
                    )}
                    <div
                      className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity ${
                        isSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                      }`}
                    >
                      <Play className="w-4 h-4 text-white fill-white" />
                    </div>
                  </div>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-semibold truncate ${
                        isSelected ? "text-emerald-400" : "text-white"
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="text-xs text-zinc-300 truncate mt-0.5">
                      {track.artist}
                    </p>
                    <p className="text-xs text-zinc-400 truncate mt-0.5 flex items-center gap-1.5">
                      <span className="truncate">{track.album}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatTime(track.durationMs / 1000)}
                      </span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
