import React from 'react';
import { onValue, ref } from 'firebase/database';
import { useEffect, useRef, useState } from 'react';
import { database } from '../firebase';

const DRIFT_TOLERANCE_SECONDS = 0.5;
const DRIFT_CHECK_INTERVAL_MS = 4000;
const REMOTE_UPDATE_WINDOW_MS = 400;

let youtubeApiPromise = null;

function loadYoutubeApi() {
  if (youtubeApiPromise) {
    return youtubeApiPromise;
  }

  youtubeApiPromise = new Promise((resolve) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }

    const existingScript = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      document.body.appendChild(script);
    }

    const previousHandler = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previousHandler === 'function') {
        previousHandler();
      }

      resolve(window.YT);
    };
  });

  return youtubeApiPromise;
}

function normalizePlayerState(value) {
  if (!value) {
    return {
      videoId: '',
      isPlaying: false,
      startedAt: null,
      seekOffset: 0,
      updatedBy: '',
      ended: false,
    };
  }

  return {
    videoId: value.videoId || '',
    isPlaying: Boolean(value.isPlaying),
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : null,
    seekOffset: Number(value.seekOffset) || 0,
    updatedBy: value.updatedBy || '',
    ended: Boolean(value.ended),
  };
}

function getDesiredTime(playerState, serverTimeOffset) {
  if (!playerState.videoId) {
    return 0;
  }

  if (!playerState.isPlaying || playerState.startedAt == null) {
    return Math.max(0, playerState.seekOffset || 0);
  }

  const syncedNow = Date.now() + serverTimeOffset;
  return Math.max(0, (syncedNow - playerState.startedAt) / 1000 + (playerState.seekOffset || 0));
}

function getCurrentVideoId(player) {
  return player.getVideoData?.()?.video_id || '';
}

export default function Player({ roomId, onPlayerApi, onVideoEnded, audioOnly = false }) {
  const playerContainerRef = useRef(null);
  const playerRef = useRef(null);
  const readyRef = useRef(false);
  const isRemoteUpdateRef = useRef(false);
  const remoteUpdateTimeoutRef = useRef(null);
  const onPlayerApiRef = useRef(onPlayerApi);
  const onVideoEndedRef = useRef(onVideoEnded);
  const playerStateRef = useRef(normalizePlayerState(null));
  const [apiReady, setApiReady] = useState(false);
  const [playerState, setPlayerState] = useState(() => normalizePlayerState(null));
  const [serverTimeOffset, setServerTimeOffset] = useState(0);

  const clearRemoteUpdateWindow = () => {
    if (remoteUpdateTimeoutRef.current) {
      window.clearTimeout(remoteUpdateTimeoutRef.current);
      remoteUpdateTimeoutRef.current = null;
    }
  };

  const markRemoteUpdate = () => {
    isRemoteUpdateRef.current = true;
    clearRemoteUpdateWindow();
    remoteUpdateTimeoutRef.current = window.setTimeout(() => {
      isRemoteUpdateRef.current = false;
      remoteUpdateTimeoutRef.current = null;
    }, REMOTE_UPDATE_WINDOW_MS);
  };

  const syncPlayer = (nextState) => {
    const player = playerRef.current;
    if (!player || !readyRef.current) {
      return;
    }

    if (!nextState.videoId) {
      markRemoteUpdate();
      try {
        player.stopVideo();
      } catch {
        return;
      }
      return;
    }

    const desiredTime = getDesiredTime(nextState, serverTimeOffset);
    const currentVideoId = getCurrentVideoId(player);
    const currentTime = player.getCurrentTime?.() || 0;
    const playerStatus = player.getPlayerState?.();

    markRemoteUpdate();

    if (currentVideoId !== nextState.videoId) {
      if (nextState.isPlaying) {
        player.loadVideoById({
          videoId: nextState.videoId,
          startSeconds: desiredTime,
        });

        window.setTimeout(() => {
          try {
            player.playVideo?.();
          } catch {
            // no-op
          }
        }, 120);
      } else {
        player.cueVideoById({
          videoId: nextState.videoId,
          startSeconds: desiredTime,
        });
      }
      return;
    }

    if (nextState.ended) {
      player.cueVideoById({
        videoId: nextState.videoId,
        startSeconds: 0,
      });
      return;
    }

    if (Math.abs(currentTime - desiredTime) > DRIFT_TOLERANCE_SECONDS) {
      player.seekTo(desiredTime, true);
    }

    if (nextState.isPlaying) {
      if (playerStatus !== window.YT.PlayerState.PLAYING) {
        player.playVideo();
      }
      return;
    }

    if (playerStatus === window.YT.PlayerState.PLAYING || playerStatus === window.YT.PlayerState.BUFFERING) {
      player.pauseVideo();
    }
  };

  useEffect(() => {
    onPlayerApiRef.current = onPlayerApi;
  }, [onPlayerApi]);

  useEffect(() => {
    onVideoEndedRef.current = onVideoEnded;
  }, [onVideoEnded]);

  useEffect(() => {
    playerStateRef.current = playerState;
  }, [playerState]);

  useEffect(() => {
    let mounted = true;

    loadYoutubeApi().then(() => {
      if (mounted) {
        setApiReady(true);
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!database || !roomId) {
      return undefined;
    }

    const unsubscribePlayerState = onValue(ref(database, `rooms/${roomId}/playerState`), (snapshot) => {
      setPlayerState(normalizePlayerState(snapshot.val()));
    });

    const unsubscribeOffset = onValue(ref(database, '.info/serverTimeOffset'), (snapshot) => {
      setServerTimeOffset(Number(snapshot.val()) || 0);
    });

    return () => {
      unsubscribePlayerState();
      unsubscribeOffset();
    };
  }, [roomId]);

  useEffect(() => {
    if (!apiReady || !playerContainerRef.current || playerRef.current) {
      return undefined;
    }

    playerRef.current = new window.YT.Player(playerContainerRef.current, {
      height: audioOnly ? '1' : '360',
      width: audioOnly ? '1' : '100%',
      videoId: '',
      playerVars: {
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
      },
      events: {
        onReady: () => {
          readyRef.current = true;
          onPlayerApiRef.current?.({
            getCurrentTime: () => playerRef.current?.getCurrentTime?.() || 0,
            getVideoId: () => getCurrentVideoId(playerRef.current),
            mute: () => playerRef.current?.mute?.(),
            unMute: () => playerRef.current?.unMute?.(),
            isMuted: () => Boolean(playerRef.current?.isMuted?.()),
            play: () => playerRef.current?.playVideo?.(),
            syncToRoom: () => syncPlayer(playerStateRef.current),
          });
          syncPlayer(playerStateRef.current);

          if (playerStateRef.current.videoId && playerStateRef.current.isPlaying) {
            window.setTimeout(() => {
              try {
                playerRef.current?.playVideo?.();
              } catch {
                // no-op
              }
            }, 180);
          }
        },
        onStateChange: (event) => {
          if (isRemoteUpdateRef.current) {
            return;
          }

          if (event.data === window.YT.PlayerState.ENDED) {
            onVideoEndedRef.current?.();
          }
        },
      },
    });

    return () => {
      clearRemoteUpdateWindow();
      isRemoteUpdateRef.current = false;
      onPlayerApiRef.current?.(null);

      if (playerRef.current?.destroy) {
        playerRef.current.destroy();
      }

      playerRef.current = null;
      readyRef.current = false;
    };
  }, [apiReady, audioOnly]);

  useEffect(() => {
    if (!readyRef.current || !playerRef.current) {
      return undefined;
    }

    syncPlayer(playerState);
    return undefined;
  }, [playerState, serverTimeOffset]);

  useEffect(() => {
    if (!readyRef.current || !playerRef.current || !playerState.videoId || !playerState.isPlaying) {
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      syncPlayer(playerStateRef.current);
    }, DRIFT_CHECK_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [playerState.videoId, playerState.isPlaying, serverTimeOffset]);

  return (
    <div className={audioOnly ? 'player-shell player-shell-audio-only' : 'player-shell'}>
      <div className="player-frame" ref={playerContainerRef} />
      {!audioOnly && !playerState.videoId ? (
        <div className="player-placeholder">
          <p>Queue a track to start the room.</p>
        </div>
      ) : null}
    </div>
  );
}
