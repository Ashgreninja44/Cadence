import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LandingPage } from "./components/LandingPage";
import { TopBar } from "./components/TopBar";
import { SearchResultsPanel } from "./components/SearchResultsPanel";
import { NowPlayingCard } from "./components/NowPlayingCard";
import { LyricsPanel } from "./components/LyricsPanel";
import { PlayerControlsBar } from "./components/PlayerControlsBar";
import { useYouTubePlayer } from "./hooks/useYouTubePlayer";
import {
  fetchAlbumCopyright,
  fetchFallbackLyrics,
  fetchLrclibLyrics,
  resolveYouTubeVideoIds,
  searchItunesTracks,
} from "./services/musicApi";
import type { LyricsState, Track, YouTubeCandidate } from "./types/music";

const YOUTUBE_CONTAINER_ID = "cadence-youtube-player";

function parseYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  const match = trimmed.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/
  );
  return match?.[1] ?? null;
}

export default function App() {
  const [view, setView] = useState<"landing" | "player">("landing");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Track[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isResultsOpen, setIsResultsOpen] = useState(false);

  const [activeTrack, setActiveTrack] = useState<Track | null>(null);
  const [albumCopyright, setAlbumCopyright] = useState<string | undefined>(undefined);
  const [lyrics, setLyrics] = useState<LyricsState>({
    status: "idle",
    syncedLines: [],
    plainLines: [],
  });

  const [candidateVideoIds, setCandidateVideoIds] = useState<string[]>([]);
  const [candidateMetas, setCandidateMetas] = useState<YouTubeCandidate[]>([]);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [isResolvingVideo, setIsResolvingVideo] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);

  const searchAbortRef = useRef<AbortController | null>(null);
  const trackAbortRef = useRef<AbortController | null>(null);
  const skipNextDebounceRef = useRef(false);

  const activeVideoId = candidateVideoIds[candidateIndex] ?? null;
  const activeVideoMeta =
    candidateMetas.find((c) => c.videoId === activeVideoId) ?? null;

  const handleYouTubeError = useCallback(
    (code: number) => {
      setCandidateIndex((prev) => {
        if (prev + 1 < candidateVideoIds.length) {
          setVideoError(null);
          return prev + 1;
        }
        setVideoError(
          `YouTube playback error (${code}). Paste an official audio YouTube URL or video ID below.`
        );
        return prev;
      });
    },
    [candidateVideoIds.length]
  );

  const handleDurationChange = useCallback((ytDuration: number) => {
    if (Number.isFinite(ytDuration) && ytDuration > 0) {
      setDuration(ytDuration);
    }
  }, []);

  const ytPlayer = useYouTubePlayer({
    containerId: YOUTUBE_CONTAINER_ID,
    videoId: activeVideoId,
    active: view === "player" && Boolean(activeVideoId),
    volume,
    muted,
    onPlayStateChange: setIsPlaying,
    onDurationChange: handleDurationChange,
    onError: handleYouTubeError,
  });

  const selectTrack = useCallback(async (track: Track) => {
    trackAbortRef.current?.abort();
    const controller = new AbortController();
    trackAbortRef.current = controller;

    const metadataDurationSec = Math.round(track.durationMs / 1000);

    setActiveTrack(track);
    setAlbumCopyright(track.copyright);
    setIsResultsOpen(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(metadataDurationSec > 0 ? metadataDurationSec : 0);
    setVideoError(null);
    setCandidateVideoIds([]);
    setCandidateMetas([]);
    setCandidateIndex(0);
    setIsResolvingVideo(true);
    setLyrics({ status: "loading", syncedLines: [], plainLines: [] });

    // Fetch album copyright line if available via collectionId
    if (track.collectionId) {
      fetchAlbumCopyright(track.collectionId, controller.signal).then((copy) => {
        if (!controller.signal.aborted && copy) {
          setAlbumCopyright(copy);
        }
      });
    }

    // 1. Fetch LRCLIB first so its authoritative duration locks YouTube audio matching
    let officialDurationSec = metadataDurationSec;
    let lrcMatched = false;

    try {
      const lrcResult = await fetchLrclibLyrics(
        track.artist,
        track.title,
        metadataDurationSec,
        undefined,
        controller.signal
      );
      if (controller.signal.aborted) return;

      if (lrcResult.status === "synced" || lrcResult.status === "unsynced") {
        lrcMatched = true;
        setLyrics(lrcResult);
        if (
          typeof lrcResult.matchedDuration === "number" &&
          lrcResult.matchedDuration > 0
        ) {
          officialDurationSec = Math.round(lrcResult.matchedDuration);
          setDuration((prev) => (prev > 0 ? prev : officialDurationSec));
        }
      }
    } catch (err) {
      if ((err as Error).name === "AbortError" || controller.signal.aborted) return;
    }

    // 2. Run fallback lyrics (JioSaavn -> Lyrics.ovh -> Gemini AI) if needed, alongside YouTube Art Track lookup
    if (!lrcMatched) {
      fetchFallbackLyrics(
        track.artist,
        track.title,
        undefined,
        controller.signal
      )
        .then((result) => {
          if (!controller.signal.aborted) {
            setLyrics(result);
          }
        })
        .catch((err) => {
          if ((err as Error).name !== "AbortError" && !controller.signal.aborted) {
            setLyrics({ status: "error", syncedLines: [], plainLines: [] });
          }
        });
    }

    resolveYouTubeVideoIds(
      track.artist,
      track.title,
      officialDurationSec,
      controller.signal
    )
      .then(({ videoIds, candidates }) => {
        if (controller.signal.aborted) return;
        setIsResolvingVideo(false);
        if (videoIds.length > 0) {
          setCandidateVideoIds(videoIds);
          setCandidateMetas(candidates);
          setCandidateIndex(0);
        } else {
          setVideoError(
            "No exact studio-duration YouTube audio upload matched (±5s). Paste a YouTube URL or ID below."
          );
        }
      })
      .catch((err) => {
        if ((err as Error).name !== "AbortError" && !controller.signal.aborted) {
          setIsResolvingVideo(false);
          setVideoError(
            "Studio audio lookup failed. Paste a YouTube URL or ID below."
          );
        }
      });
  }, []);

  const runSearch = useCallback(
    async (term: string, options?: { openPanel?: boolean; autoSelectFirst?: boolean }) => {
      const trimmed = term.trim();
      if (!trimmed) {
        setSearchResults([]);
        setSearchError(null);
        return;
      }

      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setIsSearching(true);
      setSearchError(null);
      if (options?.openPanel) {
        setIsResultsOpen(true);
      }

      try {
        const tracks = await searchItunesTracks(trimmed, controller.signal);
        if (controller.signal.aborted) return;
        setSearchResults(tracks);
        if (options?.autoSelectFirst && tracks.length > 0) {
          selectTrack(tracks[0]);
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setSearchError("Unable to search iTunes right now. Please try again.");
      } finally {
        if (!controller.signal.aborted) {
          setIsSearching(false);
        }
      }
    },
    [selectTrack]
  );

  const handleLaunchPlayer = useCallback(
    (initialSearch?: string) => {
      setView("player");
      const targetQuery = initialSearch?.trim() ?? "";
      if (targetQuery) {
        skipNextDebounceRef.current = true;
        setQuery(targetQuery);
        runSearch(targetQuery, { openPanel: false, autoSelectFirst: true });
      }
    },
    [runSearch]
  );

  // Debounced live search when user edits query inside player view
  useEffect(() => {
    if (view !== "player") return;
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }

    const timer = window.setTimeout(() => {
      runSearch(trimmed, { openPanel: isResultsOpen });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [view, query, isResultsOpen, runSearch]);

  // Poll YouTube player every 100ms for currentTime, duration, and playing state synchronization
  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!activeVideoId) return;
      const raw = ytPlayer.getCurrentTime();
      if (Number.isFinite(raw)) {
        setCurrentTime(raw);
      }
      const ytDur = ytPlayer.getDuration();
      if (Number.isFinite(ytDur) && ytDur > 0) {
        setDuration((prev) => (prev === ytDur ? prev : ytDur));
      }
      const state = ytPlayer.getPlayerState();
      if (state === 1) {
        setIsPlaying(true);
      } else if (state === 2 || state === 0) {
        setIsPlaying(false);
      }
    }, 100);

    return () => window.clearInterval(interval);
  }, [activeVideoId, ytPlayer]);

  // Determine currently active lyric index
  const activeLineIndex = useMemo(() => {
    if (lyrics.status !== "synced" || lyrics.syncedLines.length === 0) {
      return -1;
    }
    let activeIdx = -1;
    for (let i = 0; i < lyrics.syncedLines.length; i++) {
      if (lyrics.syncedLines[i].time <= currentTime) {
        activeIdx = i;
      } else {
        break;
      }
    }
    return activeIdx;
  }, [lyrics.status, lyrics.syncedLines, currentTime]);

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      const clamped = Math.max(0, targetSeconds);
      ytPlayer.seekTo(clamped, true);
      setCurrentTime(clamped);
    },
    [ytPlayer]
  );

  const handleSeekToLine = useCallback(
    (lineTime: number) => {
      const clamped = Math.max(0, lineTime);
      ytPlayer.seekTo(clamped, true);
      ytPlayer.play();
      setCurrentTime(clamped);
    },
    [ytPlayer]
  );

  const handleTogglePlay = useCallback(() => {
    if (!activeVideoId) return;
    if (isPlaying) {
      ytPlayer.pause();
      setIsPlaying(false);
    } else {
      ytPlayer.play();
      setIsPlaying(true);
    }
  }, [activeVideoId, isPlaying, ytPlayer]);

  const handleRewind10 = useCallback(() => {
    if (!activeVideoId) return;
    handleSeek(Math.max(0, currentTime - 10));
  }, [activeVideoId, currentTime, handleSeek]);

  const handleForward10 = useCallback(() => {
    if (!activeVideoId) return;
    const maxTime = duration > 0 ? duration : currentTime + 10;
    handleSeek(Math.min(maxTime, currentTime + 10));
  }, [activeVideoId, currentTime, duration, handleSeek]);

  const handlePrevTrack = useCallback(() => {
    if (searchResults.length <= 1) return;
    const idx = searchResults.findIndex((t) => t.id === activeTrack?.id);
    const prevIdx = idx <= 0 ? searchResults.length - 1 : idx - 1;
    selectTrack(searchResults[prevIdx]);
  }, [activeTrack?.id, searchResults, selectTrack]);

  const handleNextTrack = useCallback(() => {
    if (searchResults.length <= 1) return;
    const idx = searchResults.findIndex((t) => t.id === activeTrack?.id);
    const nextIdx = idx === -1 || idx >= searchResults.length - 1 ? 0 : idx + 1;
    selectTrack(searchResults[nextIdx]);
  }, [activeTrack?.id, searchResults, selectTrack]);

  const handleVolumeChange = useCallback(
    (nextVolume: number) => {
      const clamped = Math.max(0, Math.min(100, nextVolume));
      setVolume(clamped);
      ytPlayer.setVolume(clamped);
      if (clamped > 0) {
        setMuted(false);
      } else {
        setMuted(true);
      }
    },
    [ytPlayer]
  );

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const nextMuted = !prev;
      if (nextMuted) {
        ytPlayer.mute();
      } else {
        ytPlayer.unMute();
        if (volume === 0) {
          setVolume(75);
          ytPlayer.setVolume(75);
        } else {
          ytPlayer.setVolume(volume);
        }
      }
      return nextMuted;
    });
  }, [volume, ytPlayer]);

  const handleManualVideoSubmit = useCallback((rawInput: string): boolean => {
    const parsedId = parseYouTubeId(rawInput);
    if (!parsedId) return false;
    setVideoError(null);
    setIsResolvingVideo(false);
    setCandidateVideoIds((prev) => {
      const filtered = prev.filter((id) => id !== parsedId);
      return [parsedId, ...filtered];
    });
    setCandidateIndex(0);
    return true;
  }, []);

  const handleCycleCandidate = useCallback(() => {
    if (candidateVideoIds.length <= 1) return;
    setVideoError(null);
    setCandidateIndex((prev) => (prev + 1) % candidateVideoIds.length);
  }, [candidateVideoIds.length]);

  if (view === "landing") {
    return <LandingPage onLaunchPlayer={handleLaunchPlayer} />;
  }

  return (
    <div className="relative min-h-screen flex flex-col bg-[#060608] text-white overflow-x-hidden">
      {/* Full-Screen Blurred Ambient Album Cover Background */}
      <div
        className="fixed inset-0 z-0 overflow-hidden pointer-events-none bg-[#060608]"
        aria-hidden="true"
      >
        {activeTrack?.artworkUrl && (
          <img
            key={activeTrack.artworkUrl}
            src={activeTrack.artworkUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover scale-110 blur-3xl brightness-[0.3] transition-opacity duration-1000"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/25 to-black/75" />
      </div>

      {/* Top Search Bar */}
      <TopBar
        query={query}
        onQueryChange={(val) => {
          setQuery(val);
          if (val.trim()) setIsResultsOpen(true);
        }}
        onSubmitSearch={(q) => runSearch(q, { openPanel: true })}
        onClearSearch={() => {
          setQuery("");
          setSearchResults([]);
          setIsResultsOpen(false);
        }}
        isSearching={isSearching}
        hasResults={searchResults.length > 0}
        isResultsOpen={isResultsOpen}
        onToggleResults={() => setIsResultsOpen((prev) => !prev)}
        onFocusSearch={() => {
          if (searchResults.length > 0 || query.trim()) {
            setIsResultsOpen(true);
          }
        }}
        onGoHome={() => {
          ytPlayer.pause();
          setIsPlaying(false);
          setView("landing");
        }}
      />

      {/* iTunes Song Search Results */}
      <SearchResultsPanel
        results={searchResults}
        isOpen={isResultsOpen}
        isSearching={isSearching}
        error={searchError}
        activeTrackId={activeTrack?.id}
        onSelectTrack={selectTrack}
        onClose={() => setIsResultsOpen(false)}
        onQuickSearch={(term) => {
          setQuery(term);
          runSearch(term, { openPanel: true });
        }}
      />

      {/* Two-Column Glassmorphic Main Stage */}
      <main className="relative z-10 flex-1 w-full max-w-[1360px] mx-auto px-3 sm:px-8 pt-6 pb-28 md:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-[390px_1fr] xl:grid-cols-[410px_1fr] gap-6 items-start">
          <NowPlayingCard
            track={activeTrack}
            youtubeContainerId={YOUTUBE_CONTAINER_ID}
            activeVideoId={activeVideoId}
            candidateCount={candidateVideoIds.length}
            activeCandidateIndex={candidateIndex}
            isResolvingVideo={isResolvingVideo}
            videoError={videoError}
            lyricsStatus={lyrics.status}
            onManualVideoSubmit={handleManualVideoSubmit}
            onCycleCandidate={handleCycleCandidate}
          />

          <LyricsPanel
            track={activeTrack}
            status={lyrics.status}
            source={lyrics.source}
            syncedLines={lyrics.syncedLines}
            plainLines={lyrics.plainLines}
            activeLineIndex={activeLineIndex}
            currentTime={currentTime}
            activeVideoId={activeVideoId}
            activeVideoMeta={activeVideoMeta}
            albumCopyright={albumCopyright}
            onSeekToLine={handleSeekToLine}
          />
        </div>
      </main>

      {/* Bottom Glassmorphic Spotify-Style Player Controls Bar */}
      <PlayerControlsBar
        track={activeTrack}
        isPlaying={isPlaying}
        currentTime={currentTime}
        duration={duration}
        volume={volume}
        muted={muted}
        hasPlayer={Boolean(activeVideoId)}
        canSwitchTrack={searchResults.length > 1}
        onTogglePlay={handleTogglePlay}
        onSeek={handleSeek}
        onRewind10={handleRewind10}
        onForward10={handleForward10}
        onPrevTrack={handlePrevTrack}
        onNextTrack={handleNextTrack}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
      />
    </div>
  );
}
