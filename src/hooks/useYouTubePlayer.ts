import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted?: () => boolean;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  loadVideoById: (videoId: string) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    elementId: string | HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeAPI(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (previousCallback) previousCallback();
      if (window.YT) resolve(window.YT);
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    } else if (window.YT && window.YT.Player) {
      resolve(window.YT);
    }
  });

  return ytApiPromise;
}

interface UseYouTubePlayerOptions {
  containerId: string;
  videoId: string | null;
  active: boolean;
  volume: number;
  muted: boolean;
  onPlayStateChange: (playing: boolean) => void;
  onDurationChange: (duration: number) => void;
  onError: (code: number) => void;
}

export function useYouTubePlayer({
  containerId,
  videoId,
  active,
  volume,
  muted,
  onPlayStateChange,
  onDurationChange,
  onError,
}: UseYouTubePlayerOptions) {
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const isReadyRef = useRef(false);
  const isInitializingRef = useRef(false);
  const unmountedRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);
  const pendingVideoIdRef = useRef<string | null>(null);

  const [isReady, setIsReady] = useState(false);

  const callbacksRef = useRef({
    onPlayStateChange,
    onDurationChange,
    onError,
  });
  callbacksRef.current = { onPlayStateChange, onDurationChange, onError };

  const volumeRef = useRef({ volume, muted });
  volumeRef.current = { volume, muted };

  const activeRef = useRef(active);
  activeRef.current = active;

  // Reset unmount ref cleanly across StrictMode double-invocations
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      isReadyRef.current = false;
      isInitializingRef.current = false;
      loadedVideoIdRef.current = null;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // ignore
        }
        playerRef.current = null;
      }
    };
  }, []);

  // Initialize player once and load new videoIds cleanly via loadVideoById
  useEffect(() => {
    if (!active || !videoId) {
      if (playerRef.current && isReadyRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {
          // ignore
        }
      }
      return;
    }

    pendingVideoIdRef.current = videoId;

    if (playerRef.current && isReadyRef.current) {
      if (loadedVideoIdRef.current !== videoId) {
        loadedVideoIdRef.current = videoId;
        try {
          playerRef.current.loadVideoById(videoId);
          if (volumeRef.current.muted) {
            playerRef.current.mute();
          } else {
            playerRef.current.unMute();
            playerRef.current.setVolume(volumeRef.current.volume);
          }
        } catch {
          // ignore
        }
      }
      return;
    }

    if (isInitializingRef.current) {
      return;
    }
    isInitializingRef.current = true;

    loadYouTubeIframeAPI()
      .then((YT) => {
        if (unmountedRef.current) return;

        const el = document.getElementById(containerId);
        if (!el) {
          isInitializingRef.current = false;
          return;
        }

        const initialVideoId = pendingVideoIdRef.current ?? videoId;
        loadedVideoIdRef.current = initialVideoId;

        playerRef.current = new YT.Player(containerId, {
          width: "100%",
          height: "100%",
          videoId: initialVideoId,
          playerVars: {
            autoplay: 1,
            controls: 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event) => {
              if (unmountedRef.current) return;
              playerRef.current = event.target;
              isReadyRef.current = true;
              isInitializingRef.current = false;
              setIsReady(true);

              if (volumeRef.current.muted) {
                event.target.mute();
              } else {
                event.target.unMute();
                event.target.setVolume(volumeRef.current.volume);
              }

              // If user switched tracks while API was initializing, load the latest videoId
              const latestVideoId = pendingVideoIdRef.current;
              if (latestVideoId && latestVideoId !== loadedVideoIdRef.current) {
                loadedVideoIdRef.current = latestVideoId;
                event.target.loadVideoById(latestVideoId);
              } else if (activeRef.current) {
                event.target.playVideo();
              }

              const dur = event.target.getDuration();
              if (dur > 0) callbacksRef.current.onDurationChange(dur);
            },
            onStateChange: (event) => {
              if (unmountedRef.current || !activeRef.current) return;
              const state = event.data;
              if (state === YT.PlayerState.PLAYING) {
                callbacksRef.current.onPlayStateChange(true);
                const dur = event.target.getDuration();
                if (dur > 0) callbacksRef.current.onDurationChange(dur);
              } else if (
                state === YT.PlayerState.PAUSED ||
                state === YT.PlayerState.ENDED
              ) {
                callbacksRef.current.onPlayStateChange(false);
              }
            },
            onError: (event) => {
              if (unmountedRef.current || !activeRef.current) return;
              callbacksRef.current.onError(event.data);
            },
          },
        });
      })
      .catch(() => {
        isInitializingRef.current = false;
        if (!unmountedRef.current && activeRef.current) {
          callbacksRef.current.onError(-1);
        }
      });
  }, [active, containerId, videoId]);

  // Sync volume & mute changes directly to playerRef.current
  useEffect(() => {
    if (!playerRef.current || !isReadyRef.current) return;
    try {
      if (muted) {
        playerRef.current.mute();
      } else {
        playerRef.current.unMute();
        playerRef.current.setVolume(volume);
      }
    } catch {
      // ignore if player not ready
    }
  }, [volume, muted, isReady]);

  const play = useCallback(() => {
    try {
      playerRef.current?.playVideo();
    } catch {
      // ignore
    }
  }, []);

  const pause = useCallback(() => {
    try {
      playerRef.current?.pauseVideo();
    } catch {
      // ignore
    }
  }, []);

  const seekTo = useCallback((seconds: number, allowSeekAhead = true) => {
    try {
      playerRef.current?.seekTo(seconds, allowSeekAhead);
    } catch {
      // ignore
    }
  }, []);

  const setPlayerVolume = useCallback((val: number) => {
    try {
      if (val <= 0) {
        playerRef.current?.mute();
      } else {
        playerRef.current?.unMute();
        playerRef.current?.setVolume(val);
      }
    } catch {
      // ignore
    }
  }, []);

  const mutePlayer = useCallback(() => {
    try {
      playerRef.current?.mute();
    } catch {
      // ignore
    }
  }, []);

  const unMutePlayer = useCallback(() => {
    try {
      playerRef.current?.unMute();
    } catch {
      // ignore
    }
  }, []);

  const getCurrentTime = useCallback(() => {
    try {
      return playerRef.current?.getCurrentTime() ?? 0;
    } catch {
      return 0;
    }
  }, []);

  const getDuration = useCallback(() => {
    try {
      return playerRef.current?.getDuration() ?? 0;
    } catch {
      return 0;
    }
  }, []);

  const getPlayerState = useCallback(() => {
    try {
      return playerRef.current?.getPlayerState() ?? -1;
    } catch {
      return -1;
    }
  }, []);

  return useMemo(
    () => ({
      playerRef,
      isReady,
      play,
      pause,
      seekTo,
      setVolume: setPlayerVolume,
      mute: mutePlayer,
      unMute: unMutePlayer,
      getCurrentTime,
      getDuration,
      getPlayerState,
    }),
    [
      isReady,
      play,
      pause,
      seekTo,
      setPlayerVolume,
      mutePlayer,
      unMutePlayer,
      getCurrentTime,
      getDuration,
      getPlayerState,
    ]
  );
}
