import React from 'react';
import {
  goOffline,
  goOnline,
  get,
  onDisconnect,
  onValue,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  set,
  update,
} from 'firebase/database';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Controls from '../components/Controls';
import Player from '../components/Player';
import Queue from '../components/Queue';
import { database, firebaseConfigError, isFirebaseConfigured } from '../firebase';
import { extractVideoId, fetchTrackMetadata, searchYouTubeTracks } from '../lib/youtube';

const USERNAME_STORAGE_KEY = 'jamtube-username';
const AVATAR_STORAGE_KEY = 'jamtube-avatar-seed';
const AVATAR_STYLE_STORAGE_KEY = 'jamtube-avatar-style';
const SHOW_AVATARS_STORAGE_KEY = 'jamtube-show-avatars';
const DEFAULT_AVATAR_STYLE = 'adventurer';
const AVATAR_STYLE_OPTIONS = [
  { id: 'adventurer', label: 'Adventurer' },
  { id: 'bottts-neutral', label: 'Bot' },
  { id: 'fun-emoji', label: 'Emoji' },
  { id: 'pixel-art', label: 'Pixel' },
];
const DICEBEAR_BASE_URL = 'https://api.dicebear.com/9.x';

function sortQueue(queueMap) {
  return Object.entries(queueMap || {})
    .map(([key, value]) => ({
      id: key,
      ...value,
    }))
    .sort((left, right) => {
      const leftOrder = Number.isFinite(left.order) ? left.order : Number.MAX_SAFE_INTEGER;
      const rightOrder = Number.isFinite(right.order) ? right.order : Number.MAX_SAFE_INTEGER;

      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }

      const leftTime = left.createdAt || 0;
      const rightTime = right.createdAt || 0;

      if (leftTime === rightTime) {
        return left.id.localeCompare(right.id);
      }

      return leftTime - rightTime;
    });
}

function buildQueueMap(queueItems) {
  return queueItems.reduce((accumulator, item, index) => {
    accumulator[item.id] = {
      videoId: item.videoId,
      title: item.title,
      artist: item.artist || 'Unknown artist',
      url: item.url,
      createdAt: item.createdAt,
      addedBy: item.addedBy,
      addedByClientId: item.addedByClientId,
      order: index,
    };

    return accumulator;
  }, {});
}

function createQueueItem({
  videoId,
  title,
  artist,
  addedBy,
  addedByClientId,
  createdAt = Date.now(),
  url = '',
}) {
  return {
    id: `${createdAt}-${addedByClientId.slice(0, 6)}`,
    videoId,
    title,
    artist: artist || 'Unknown artist',
    url: url || `https://www.youtube.com/watch?v=${videoId}`,
    createdAt,
    addedBy,
    addedByClientId,
  };
}

function getOrCreateClientId() {
  const storageKey = 'jamtube-client-id';
  const existingId = window.sessionStorage.getItem(storageKey);

  if (existingId) {
    return existingId;
  }

  const generatedId = typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Math.random().toString(36).slice(2, 10)}`;

  window.sessionStorage.setItem(storageKey, generatedId);
  return generatedId;
}

function createAvatarSeed() {
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `avatar-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getOrCreateAvatarSeed() {
  const existingSeed = window.sessionStorage.getItem(AVATAR_STORAGE_KEY);
  if (existingSeed) {
    return existingSeed;
  }

  const avatarSeed = createAvatarSeed();
  window.sessionStorage.setItem(AVATAR_STORAGE_KEY, avatarSeed);
  return avatarSeed;
}

function getRandomAvatarStyle() {
  const randomIndex = Math.floor(Math.random() * AVATAR_STYLE_OPTIONS.length);
  return AVATAR_STYLE_OPTIONS[randomIndex]?.id || DEFAULT_AVATAR_STYLE;
}

function getOrCreateAvatarStyle() {
  const existingStyle = window.sessionStorage.getItem(AVATAR_STYLE_STORAGE_KEY);
  if (existingStyle) {
    return existingStyle;
  }

  const avatarStyle = getRandomAvatarStyle();
  window.sessionStorage.setItem(AVATAR_STYLE_STORAGE_KEY, avatarStyle);
  return avatarStyle;
}

function buildDiceBearAvatarUrl(styleValue, seedValue) {
  const normalizedStyle = String(styleValue || '').trim() || DEFAULT_AVATAR_STYLE;
  const normalizedSeed = String(seedValue || '').trim() || 'jamtube-avatar';
  return `${DICEBEAR_BASE_URL}/${encodeURIComponent(normalizedStyle)}/svg?seed=${encodeURIComponent(normalizedSeed)}&backgroundType=gradientLinear`;
}

function getInitialShowAvatars() {
  if (typeof window === 'undefined') {
    return true;
  }

  const storedValue = window.localStorage.getItem(SHOW_AVATARS_STORAGE_KEY);
  return storedValue !== 'false';
}

function createPlayerState(videoId = '', isPlaying = false, seekOffset = 0, updatedBy = '', startedAt = null, ended = false) {
  return {
    videoId,
    isPlaying,
    startedAt,
    seekOffset,
    updatedBy,
    ended,
  };
}

function normalizePlayerState(value) {
  if (!value) {
    return createPlayerState();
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

function reorderQueueItems(queueItems, sourceId, targetId) {
  const sourceIndex = queueItems.findIndex((item) => item.id === sourceId);
  const targetIndex = queueItems.findIndex((item) => item.id === targetId);

  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
    return queueItems;
  }

  const nextQueue = [...queueItems];
  const [movedItem] = nextQueue.splice(sourceIndex, 1);
  nextQueue.splice(targetIndex, 0, movedItem);
  return nextQueue;
}

function extractListenerUsers(usersMap) {
  return Object.values(usersMap || {})
    .map((user) => {
      const name = user?.name?.trim();
      if (!name) {
        return null;
      }

      const avatarSeed = String(user?.avatarSeed || user?.avatarId || user?.clientId || name).trim();
      const avatarStyle = String(user?.avatarStyle || DEFAULT_AVATAR_STYLE).trim() || DEFAULT_AVATAR_STYLE;

      return {
        name,
        clientId: String(user?.clientId || '').trim(),
        avatarSeed,
        avatarStyle,
        avatarUrl: buildDiceBearAvatarUrl(avatarStyle, avatarSeed),
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.name.localeCompare(right.name));
}

function normalizeUsername(value) {
  return value.trim().replace(/\s+/g, ' ').slice(0, 24);
}

export default function Room() {
  const { id: roomId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [playerState, setPlayerState] = useState(() => createPlayerState());
  const [currentVideoTitle, setCurrentVideoTitle] = useState('');
  const [currentVideoArtist, setCurrentVideoArtist] = useState('');
  const [queue, setQueue] = useState([]);
  const [userCount, setUserCount] = useState(0);
  const [listenerUsers, setListenerUsers] = useState([]);
  const [showListenerList, setShowListenerList] = useState(false);
  const [shouldRenderListenerDropdown, setShouldRenderListenerDropdown] = useState(false);
  const [isListenerDropdownVisible, setIsListenerDropdownVisible] = useState(false);
  const [roomHostClientId, setRoomHostClientId] = useState('');
  const [usernameInput, setUsernameInput] = useState(() => (window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '').trim());
  const [feedbackFading, setFeedbackFading] = useState(false);
  const [shouldRenderFeedback, setShouldRenderFeedback] = useState(false);
  const [shouldRenderSearchDropdown, setShouldRenderSearchDropdown] = useState(false);
  const [isSearchDropdownVisible, setIsSearchDropdownVisible] = useState(false);
  const [songInput, setSongInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isAddingSong, setIsAddingSong] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [searchNotice, setSearchNotice] = useState('');
  const [feedback, setFeedback] = useState('');
  const [manualStartNotice, setManualStartNotice] = useState('');
  const [error, setError] = useState('');
  const [roomResolved, setRoomResolved] = useState(false);
  const [roomMissing, setRoomMissing] = useState(false);
  const [endingRoom, setEndingRoom] = useState(false);
  const [roomLinkCopied, setRoomLinkCopied] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [showAvatars, setShowAvatars] = useState(() => getInitialShowAvatars());
  const [currentAvatarSeed, setCurrentAvatarSeed] = useState(() => (typeof window === 'undefined' ? 'server-avatar' : getOrCreateAvatarSeed()));
  const [currentAvatarStyle, setCurrentAvatarStyle] = useState(() => (typeof window === 'undefined' ? DEFAULT_AVATAR_STYLE : getOrCreateAvatarStyle()));
  const [currentUsername, setCurrentUsername] = useState(() => (window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '').trim());
  const presenceRef = useRef(null);
  const playerApiRef = useRef(null);
  const listenerPanelRef = useRef(null);
  const clientIdRef = useRef(typeof window === 'undefined' ? 'server' : getOrCreateClientId());
  const rtdbWarmListenerRef = useRef(() => {});
  const searchRequestIdRef = useRef(0);
  const feedbackTimeoutRef = useRef(null);
  const feedbackFadeTimeoutRef = useRef(null);
  const feedbackCollapseTimeoutRef = useRef(null);
  const searchDropdownTimeoutRef = useRef(null);
  const listenerDropdownTimeoutRef = useRef(null);
  const roomLinkCopiedTimeoutRef = useRef(null);
  const manualStartNoticeTimeoutRef = useRef(null);
  const processedBridgeRequestRef = useRef('');
  const processedForcePlayRef = useRef('');

  const roomRef = useMemo(() => {
    if (!database || !roomId) {
      return null;
    }

    return ref(database, `rooms/${roomId}`);
  }, [roomId]);

  const queueTitles = useMemo(() => queue.map((item) => item.title).filter(Boolean), [queue]);
  const currentUserAvatarUrl = useMemo(() => {
    const matchingUser = listenerUsers.find((user) => user.clientId === clientIdRef.current);
    return buildDiceBearAvatarUrl(
      matchingUser?.avatarStyle || currentAvatarStyle,
      matchingUser?.avatarSeed || currentAvatarSeed || `${clientIdRef.current}:${currentUsername}`,
    );
  }, [currentAvatarSeed, currentAvatarStyle, currentUsername, listenerUsers]);
  const bridgeUsername = useMemo(() => normalizeUsername(searchParams.get('u') || ''), [searchParams]);
  const bridgeTrack = useMemo(() => {
    const videoId = searchParams.get('addV')?.trim() || '';
    const title = searchParams.get('addT')?.trim() || '';

    if (!videoId || !title) {
      return null;
    }

    return {
      videoId,
      title,
      artist: '',
      url: `https://www.youtube.com/watch?v=${videoId}`,
    };
  }, [searchParams]);
  const bridgeRequestId = searchParams.get('req') || '';
  const isDirectLinkInput = Boolean(extractVideoId(songInput));
  const showSearchDropdown = !isSearching && !isDirectLinkInput && songInput.trim().length >= 2;

  useEffect(() => {
    if (feedbackTimeoutRef.current) {
      window.clearTimeout(feedbackTimeoutRef.current);
      feedbackTimeoutRef.current = null;
    }
    if (feedbackFadeTimeoutRef.current) {
      window.clearTimeout(feedbackFadeTimeoutRef.current);
      feedbackFadeTimeoutRef.current = null;
    }
    if (feedbackCollapseTimeoutRef.current) {
      window.clearTimeout(feedbackCollapseTimeoutRef.current);
      feedbackCollapseTimeoutRef.current = null;
    }

    if (!feedback) {
      setFeedbackFading(false);
      if (shouldRenderFeedback) {
        feedbackCollapseTimeoutRef.current = window.setTimeout(() => {
          setShouldRenderFeedback(false);
          feedbackCollapseTimeoutRef.current = null;
        }, 220);
      }
      return undefined;
    }

    setShouldRenderFeedback(true);
    setFeedbackFading(false);
    feedbackFadeTimeoutRef.current = window.setTimeout(() => {
      setFeedbackFading(true);
      feedbackFadeTimeoutRef.current = null;
    }, 2400);
    feedbackTimeoutRef.current = window.setTimeout(() => {
      setFeedback('');
      feedbackTimeoutRef.current = null;
    }, 3200);

    return () => {
      if (feedbackTimeoutRef.current) {
        window.clearTimeout(feedbackTimeoutRef.current);
        feedbackTimeoutRef.current = null;
      }
      if (feedbackFadeTimeoutRef.current) {
        window.clearTimeout(feedbackFadeTimeoutRef.current);
        feedbackFadeTimeoutRef.current = null;
      }
      if (feedbackCollapseTimeoutRef.current) {
        window.clearTimeout(feedbackCollapseTimeoutRef.current);
        feedbackCollapseTimeoutRef.current = null;
      }
    };
  }, [feedback, shouldRenderFeedback]);

  useEffect(() => {
    return () => {
      if (roomLinkCopiedTimeoutRef.current) {
        window.clearTimeout(roomLinkCopiedTimeoutRef.current);
      }

      if (manualStartNoticeTimeoutRef.current) {
        window.clearTimeout(manualStartNoticeTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    window.localStorage.setItem(SHOW_AVATARS_STORAGE_KEY, String(showAvatars));
  }, [showAvatars]);

  useEffect(() => {
    if (!bridgeUsername || bridgeUsername === currentUsername) {
      return;
    }

    window.sessionStorage.setItem(USERNAME_STORAGE_KEY, bridgeUsername);
    setCurrentUsername(bridgeUsername);
    setUsernameInput(bridgeUsername);
    setError('');
  }, [bridgeUsername, currentUsername]);

  useEffect(() => {
    if (searchDropdownTimeoutRef.current) {
      window.clearTimeout(searchDropdownTimeoutRef.current);
      searchDropdownTimeoutRef.current = null;
    }

    if (showSearchDropdown) {
      setShouldRenderSearchDropdown(true);
      window.requestAnimationFrame(() => {
        setIsSearchDropdownVisible(true);
      });
      return undefined;
    }

    setIsSearchDropdownVisible(false);
    if (shouldRenderSearchDropdown) {
      searchDropdownTimeoutRef.current = window.setTimeout(() => {
        setShouldRenderSearchDropdown(false);
        searchDropdownTimeoutRef.current = null;
      }, 220);
    }

    return () => {
      if (searchDropdownTimeoutRef.current) {
        window.clearTimeout(searchDropdownTimeoutRef.current);
        searchDropdownTimeoutRef.current = null;
      }
    };
  }, [showSearchDropdown, shouldRenderSearchDropdown]);

  useEffect(() => {
    if (listenerDropdownTimeoutRef.current) {
      window.clearTimeout(listenerDropdownTimeoutRef.current);
      listenerDropdownTimeoutRef.current = null;
    }

    if (showListenerList) {
      setShouldRenderListenerDropdown(true);
      window.requestAnimationFrame(() => {
        setIsListenerDropdownVisible(true);
      });
      return undefined;
    }

    setIsListenerDropdownVisible(false);
    if (shouldRenderListenerDropdown) {
      listenerDropdownTimeoutRef.current = window.setTimeout(() => {
        setShouldRenderListenerDropdown(false);
        listenerDropdownTimeoutRef.current = null;
      }, 180);
    }

    return () => {
      if (listenerDropdownTimeoutRef.current) {
        window.clearTimeout(listenerDropdownTimeoutRef.current);
        listenerDropdownTimeoutRef.current = null;
      }
    };
  }, [showListenerList, shouldRenderListenerDropdown]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (!listenerPanelRef.current?.contains(event.target)) {
        setShowListenerList(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setError(firebaseConfigError);
      return undefined;
    }

    if (!roomRef) {
      setError('Missing room ID.');
      return undefined;
    }

    setError('');
    setRoomResolved(false);

    const unsubscribeRoom = onValue(roomRef, (snapshot) => {
      setRoomResolved(true);
      if (!snapshot.exists()) {
        setRoomMissing(true);
        setPlayerState(createPlayerState());
        setCurrentVideoTitle('');
        setCurrentVideoArtist('');
        setQueue([]);
        setUserCount(0);
        setListenerUsers([]);
        return;
      }

      const value = snapshot.val();
      setRoomMissing(false);
      setPlayerState(normalizePlayerState(value.playerState));
      setCurrentVideoTitle(value.currentVideoTitle || '');
      setCurrentVideoArtist(value.currentVideoArtist || '');
      setQueue(sortQueue(value.queue));
      const users = extractListenerUsers(value.users);
      setListenerUsers(users);
      setUserCount(users.length);
      setRoomHostClientId(value.hostClientId || '');
    });

    return () => {
      unsubscribeRoom();
    };
  }, [roomRef]);

  useEffect(() => {
    if (!database || !roomId || !roomRef || !roomResolved || roomMissing || !currentUsername) {
      return undefined;
    }

    const connectedRef = ref(database, '.info/connected');
    const stableUserRef = ref(database, `rooms/${roomId}/users/${clientIdRef.current}`);
    let unsubscribeConnected = () => {};

    unsubscribeConnected = onValue(connectedRef, async (snapshot) => {
      if (!snapshot.val()) {
        return;
      }

      try {
        const roomSnapshot = await get(roomRef);
        if (!roomSnapshot.exists()) {
          return;
        }

        const roomValue = roomSnapshot.val();
        presenceRef.current = stableUserRef;

        await onDisconnect(stableUserRef).remove();

        await set(stableUserRef, {
          joinedAt: Date.now(),
          name: currentUsername,
          clientId: clientIdRef.current,
          avatarSeed: currentAvatarSeed,
          avatarStyle: currentAvatarStyle,
        });
      } catch {
        setError('Failed to register room presence.');
      }
    });

    return () => {
      unsubscribeConnected();

      if (presenceRef.current) {
        remove(presenceRef.current).catch(() => {});
        presenceRef.current = null;
      }
    };
  }, [currentUsername, roomId, roomMissing, roomRef, roomResolved]);

  useEffect(() => {
    if (!presenceRef.current || !currentUsername) {
      return;
    }

    update(presenceRef.current, {
      name: currentUsername,
      clientId: clientIdRef.current,
      avatarSeed: currentAvatarSeed,
      avatarStyle: currentAvatarStyle,
    }).catch(() => {
      setError('Failed to update avatar.');
    });
  }, [currentAvatarSeed, currentAvatarStyle, currentUsername]);

  useEffect(() => {
    if (!roomRef || !database || !roomResolved || roomMissing) {
      return undefined;
    }

    const keepAliveRef = ref(database, `rooms/${roomId}/keepAlive`);

    const updateKeepAlive = async () => {
      try {
        await set(keepAliveRef, serverTimestamp());
      } catch {
        // no-op
      }
    };

    updateKeepAlive();
    const intervalId = window.setInterval(updateKeepAlive, 45_000);

    return () => {
      clearInterval(intervalId);
    };
  }, [database, roomId, roomMissing, roomRef, roomResolved]);

  useEffect(() => {
    const query = songInput.trim();
    const videoId = extractVideoId(query);
    const requestId = ++searchRequestIdRef.current;

    setSearchError('');
    setSearchNotice('');

    if (!query || videoId || query.length < 2) {
      setIsSearching(false);
      setSearchResults([]);
      return undefined;
    }

    const controller = new AbortController();

    const timeoutId = window.setTimeout(async () => {
      setIsSearching(true);

      try {
        const result = await searchYouTubeTracks({
          query,
          currentTitle: currentVideoTitle,
          queueTitles,
          signal: controller.signal,
        });

        if (requestId !== searchRequestIdRef.current) {
          return;
        }

        setSearchResults(Array.isArray(result.results) ? result.results : []);
        setSearchNotice(result.warning || '');
      } catch (searchFailure) {
        if (controller.signal.aborted || requestId !== searchRequestIdRef.current) {
          return;
        }

        setSearchResults([]);
        setSearchError(searchFailure.message || 'Failed to search for songs.');
      } finally {
        if (requestId === searchRequestIdRef.current) {
          setIsSearching(false);
        }
      }
    }, 320);

    return () => {
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [songInput, currentVideoTitle, queueTitles]);

  const writePlayerState = async (nextState) => {
    if (!roomRef) {
      return;
    }

    setError('');

    try {
      await runTransaction(roomRef, (currentRoom) => {
        if (!currentRoom) {
          return currentRoom;
        }

        return {
          ...currentRoom,
          currentVideoId: nextState.videoId,
          playerState: nextState,
        };
      });
    } catch {
      setError('Failed to update playback state.');
    }
  };

  const handleReorderQueue = async (sourceId, targetId) => {
    if (!roomRef || !sourceId || !targetId || sourceId === targetId) {
      return;
    }

    try {
      await runTransaction(roomRef, (currentRoom) => {
        if (!currentRoom) {
          return currentRoom;
        }

        const currentQueueItems = sortQueue(currentRoom.queue);
        const reorderedQueue = reorderQueueItems(currentQueueItems, sourceId, targetId);

        return {
          ...currentRoom,
          queue: buildQueueMap(reorderedQueue),
        };
      });
    } catch {
      setError('Failed to reorder the queue.');
    }
  };

  const handleRemoveQueueItem = async (itemId) => {
    if (!roomRef || !itemId) {
      return;
    }

    try {
      await runTransaction(roomRef, (currentRoom) => {
        if (!currentRoom) {
          return currentRoom;
        }

        const currentQueueItems = sortQueue(currentRoom.queue).filter((item) => item.id !== itemId);
        return {
          ...currentRoom,
          queue: buildQueueMap(currentQueueItems),
        };
      });
    } catch {
      setError('Failed to remove the song from the queue.');
    }
  };

  const getPlayerTime = () => {
    const rawTime = playerApiRef.current?.getCurrentTime?.();
    return Number.isFinite(rawTime) ? rawTime : Number(playerState.seekOffset) || 0;
  };

  const handlePlay = async () => {
    if (!playerState.videoId) {
      return;
    }

    await writePlayerState({
      videoId: playerState.videoId,
      isPlaying: true,
      startedAt: serverTimestamp(),
      seekOffset: getPlayerTime(),
      updatedBy: clientIdRef.current,
      ended: false,
    });
  };

  const handlePause = async () => {
    if (!playerState.videoId) {
      return;
    }

    await writePlayerState({
      videoId: playerState.videoId,
      isPlaying: false,
      startedAt: null,
      seekOffset: getPlayerTime(),
      updatedBy: clientIdRef.current,
      ended: false,
    });
  };

  const handleReplay = async () => {
    if (!playerState.videoId) {
      return;
    }

    await writePlayerState({
      videoId: playerState.videoId,
      isPlaying: true,
      startedAt: serverTimestamp(),
      seekOffset: 0,
      updatedBy: clientIdRef.current,
      ended: false,
    });
  };

  const handleToggleMute = () => {
    const nextMuted = !isMuted;

    if (nextMuted) {
      playerApiRef.current?.mute?.();
      setIsMuted(true);
      return;
    }

    playerApiRef.current?.unMute?.();
    playerApiRef.current?.syncToRoom?.();
    setIsMuted(false);
  };

  const handleTrackEnded = async () => {
    if (!roomRef) {
      return;
    }

    setError('');

    try {
      await runTransaction(roomRef, (currentRoom) => {
        if (!currentRoom) {
          return currentRoom;
        }

        const queueItems = sortQueue(currentRoom.queue);
        const [nextTrack, ...remainingQueue] = queueItems;
        const currentPlayerState = normalizePlayerState(currentRoom.playerState);

        if (nextTrack) {
          return {
            ...currentRoom,
            currentVideoId: nextTrack.videoId,
            currentVideoTitle: nextTrack.title || '',
            currentVideoArtist: nextTrack.artist || '',
            queue: buildQueueMap(remainingQueue),
            playerState: createPlayerState(nextTrack.videoId, true, 0, clientIdRef.current, serverTimestamp(), false),
          };
        }

        if (!currentPlayerState.videoId) {
          return currentRoom;
        }

        return {
          ...currentRoom,
          playerState: createPlayerState(currentPlayerState.videoId, false, 0, clientIdRef.current, null, true),
        };
      });
    } catch {
      setError('Failed to update playback state.');
    }
  };

  const handleSkip = async () => {
    if (!roomRef) {
      return;
    }

    setError('');

    try {
      await runTransaction(roomRef, (currentRoom) => {
        if (!currentRoom) {
          return currentRoom;
        }

        const queueItems = sortQueue(currentRoom.queue);
        const [nextTrack, ...remainingQueue] = queueItems;

        return {
          ...currentRoom,
          currentVideoId: nextTrack?.videoId || '',
          currentVideoTitle: nextTrack?.title || '',
          currentVideoArtist: nextTrack?.artist || '',
          queue: buildQueueMap(remainingQueue),
          playerState: nextTrack
            ? createPlayerState(nextTrack.videoId, true, 0, clientIdRef.current, serverTimestamp(), false)
            : createPlayerState('', false, 0, clientIdRef.current, null, false),
        };
      });
    } catch {
      setError('Failed to skip to the next song.');
    }
  };

  const forcePlayCurrentTrack = () => {
    if (!playerState.videoId) {
      return;
    }

    try {
      playerApiRef.current?.syncToRoom?.();
      playerApiRef.current?.play?.();
    } catch {
      // no-op
    }
  };

  const addBridgeTrackToQueue = async ({ requestId, track, username }) => {
    if (!track?.videoId || !track?.title) {
      return;
    }

    if (requestId && processedBridgeRequestRef.current === requestId) {
      return;
    }

    if (requestId) {
      processedBridgeRequestRef.current = requestId;
    }

    setIsAddingSong(true);
    setError('');
    setFeedback('');
    setManualStartNotice('');

    try {
      const shouldShowManualStartNotice = !playerState.videoId && queue.length === 0;
      const addedTrack = await addTrackToRoom({
        videoId: track.videoId,
        title: track.title,
        artist: track.artist || '',
        url: track.url || `https://www.youtube.com/watch?v=${track.videoId}`,
        addedBy: username || currentUsername,
      });

      setFeedback(`Added "${addedTrack.title}"`);
      if (shouldShowManualStartNotice) {
        setManualStartNotice('Start the first song manually.');
        if (manualStartNoticeTimeoutRef.current) {
          window.clearTimeout(manualStartNoticeTimeoutRef.current);
        }
        manualStartNoticeTimeoutRef.current = window.setTimeout(() => {
          setManualStartNotice('');
          manualStartNoticeTimeoutRef.current = null;
        }, 4200);
      }
    } catch {
      setError('Failed to add the song from the extension.');
    } finally {
      setIsAddingSong(false);
    }
  };

  const addTrackToRoom = async ({ videoId, title, artist, url = '', addedBy = currentUsername }) => {
    if (!database || !roomRef) {
      throw new Error('Room is not ready.');
    }

    const queueItem = createQueueItem({
      videoId,
      title,
      artist,
      url,
      addedBy,
      addedByClientId: clientIdRef.current,
      createdAt: Date.now(),
    });

    await runTransaction(roomRef, (currentRoom) => {
      if (!currentRoom) {
        return currentRoom;
      }

      const currentQueue = currentRoom.queue || {};
      const currentPlayerState = normalizePlayerState(currentRoom.playerState);
      const hasActiveTrack = Boolean(currentPlayerState.videoId);
      const hasQueuedTrack = Object.keys(currentQueue).length > 0;
      const orderedQueueItems = sortQueue(currentQueue);

      if ((!hasActiveTrack && !hasQueuedTrack) || (currentPlayerState.ended && !hasQueuedTrack)) {
        return {
          ...currentRoom,
          currentVideoId: queueItem.videoId,
          currentVideoTitle: queueItem.title,
          currentVideoArtist: queueItem.artist,
          playerState: createPlayerState(queueItem.videoId, true, 0, clientIdRef.current, serverTimestamp(), false),
        };
      }

      return {
        ...currentRoom,
        queue: buildQueueMap([...orderedQueueItems, queueItem]),
      };
    });

    return queueItem;
  };

  useEffect(() => {
    if (!bridgeTrack || !bridgeRequestId || !roomResolved || roomMissing || !currentUsername) {
      return;
    }

    addBridgeTrackToQueue({
      requestId: bridgeRequestId,
      track: bridgeTrack,
      username: bridgeUsername || currentUsername,
    }).finally(() => {
      navigate(`/room/${roomId}`, { replace: true });
    });
  }, [bridgeRequestId, bridgeTrack, bridgeUsername, currentUsername, navigate, roomId, roomMissing, roomResolved]);

  useEffect(() => {
    const handleBridgeQueueTrack = (event) => {
      if (!roomResolved || roomMissing || !currentUsername) {
        return;
      }

      const detail = event.detail || {};
      addBridgeTrackToQueue({
        requestId: detail.requestId || '',
        track: detail.track || null,
        username: detail.username || currentUsername,
      });
    };

    const handleForcePlay = (event) => {
      const requestId = event.detail?.requestId || '';
      if (requestId && processedForcePlayRef.current === requestId) {
        return;
      }

      if (requestId) {
        processedForcePlayRef.current = requestId;
      }

      forcePlayCurrentTrack();
      window.setTimeout(forcePlayCurrentTrack, 300);
      window.setTimeout(forcePlayCurrentTrack, 900);
    };

    const handleLocalStateRequest = (event) => {
      const requestId = event.detail?.requestId || '';
      window.dispatchEvent(new CustomEvent('jamtube-extension-local-state-response', {
        detail: {
          requestId,
          isMuted,
        },
      }));
    };

    const handleRoomControl = async (event) => {
      const action = event.detail?.action || '';
      const requestId = event.detail?.requestId || '';
      const respond = (ok, error = '') => {
        window.dispatchEvent(new CustomEvent('jamtube-extension-room-control-response', {
          detail: {
            requestId,
            ok,
            error,
          },
        }));
      };

      if (action === 'play') {
        await handlePlay();
        respond(true);
        return;
      }

      if (action === 'pause') {
        await handlePause();
        respond(true);
        return;
      }

      if (action === 'skip') {
        await handleSkip();
        respond(true);
        return;
      }

      if (action === 'toggle-local-mute') {
        handleToggleMute();
        window.setTimeout(() => respond(true), 0);
        return;
      }

      if (action === 'leave-room') {
        const ok = await handleLeaveRoom({ skipConfirm: true });
        respond(ok, ok ? '' : 'Failed to leave room.');
        return;
      }

      if (action === 'end-room') {
        const ok = await handleEndRoom({ skipConfirm: true });
        respond(ok, ok ? '' : 'Failed to end room.');
        return;
      }

      if (action === 'reorder') {
        const sourceId = event.detail?.sourceId || '';
        const targetId = event.detail?.targetId || '';
        await handleReorderQueue(sourceId, targetId);
        respond(true);
        return;
      }

      respond(false, 'Unknown room action.');
    };

    window.addEventListener('jamtube-extension-queue-track', handleBridgeQueueTrack);
    window.addEventListener('jamtube-extension-force-play', handleForcePlay);
    window.addEventListener('jamtube-extension-request-local-state', handleLocalStateRequest);
    window.addEventListener('jamtube-extension-room-control', handleRoomControl);
    return () => {
      window.removeEventListener('jamtube-extension-queue-track', handleBridgeQueueTrack);
      window.removeEventListener('jamtube-extension-force-play', handleForcePlay);
      window.removeEventListener('jamtube-extension-request-local-state', handleLocalStateRequest);
      window.removeEventListener('jamtube-extension-room-control', handleRoomControl);
    };
  }, [currentUsername, isMuted, roomMissing, roomResolved, playerState.videoId]);

  const handleSelectSearchSong = async (song) => {
    if (!song?.videoId) {
      return;
    }

    setIsAddingSong(true);
    setError('');
    setFeedback('');
    setManualStartNotice('');

    try {
      const addedTrack = await addTrackToRoom({
        videoId: song.videoId,
        title: song.title,
        artist: song.artist || 'Unknown artist',
        url: song.url || `https://www.youtube.com/watch?v=${song.videoId}`,
      });

      setFeedback(`Added "${addedTrack.title}"`);
      setSongInput('');
      setSearchResults([]);
    } catch {
      setError('Failed to add the selected song.');
    } finally {
      setIsAddingSong(false);
    }
  };

  const handleAddFromInput = async (event) => {
    event.preventDefault();

    const trimmedInput = songInput.trim();
    const videoId = extractVideoId(trimmedInput);

    if (!videoId) {
      if (trimmedInput.length < 2) {
        setSearchError('Type a song name or paste a YouTube link.');
      } else {
        setSearchError('Select a result below, or paste a YouTube link to add immediately.');
      }
      return;
    }

    setIsAddingSong(true);
    setError('');
    setFeedback('');
    setManualStartNotice('');
    setSearchError('');

    try {
      const metadata = await fetchTrackMetadata(videoId);
      const addedTrack = await addTrackToRoom({
        videoId,
        title: metadata.title,
        artist: metadata.artist,
        url: `https://www.youtube.com/watch?v=${videoId}`,
      });

      setFeedback(`Added "${addedTrack.title}"`);
      setSongInput('');
      setSearchResults([]);
    } catch {
      setError('Failed to add the song.');
    } finally {
      setIsAddingSong(false);
    }
  };

  const handleCopyRoomLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      if (roomLinkCopiedTimeoutRef.current) {
        window.clearTimeout(roomLinkCopiedTimeoutRef.current);
      }
      setRoomLinkCopied(true);
      roomLinkCopiedTimeoutRef.current = window.setTimeout(() => {
        setRoomLinkCopied(false);
        roomLinkCopiedTimeoutRef.current = null;
      }, 1800);
      setError('');
    } catch {
      setError('Failed to copy room link.');
    }
  };

  const handleJoinRoomFromLink = (event) => {
    event.preventDefault();

    const normalizedUsername = usernameInput.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!normalizedUsername) {
      setError('Enter a username first.');
      return;
    }

    window.sessionStorage.setItem(USERNAME_STORAGE_KEY, normalizedUsername);
    setCurrentUsername(normalizedUsername);
    setError('');
  };

  const handleLeaveRoom = async ({ skipConfirm = false } = {}) => {
    if (!skipConfirm) {
      const confirmed = window.confirm('Leave this room?');
      if (!confirmed) {
        return false;
      }
    }

    try {
      if (presenceRef.current) {
        await remove(presenceRef.current);
        presenceRef.current = null;
      }
    } catch {
      // no-op
    }

    navigate('/');
    return true;
  };

  const handleEndRoom = async ({ skipConfirm = false } = {}) => {
    if (!roomRef || endingRoom) {
      return false;
    }

    if (!skipConfirm) {
      const confirmed = window.confirm('End this room for everyone? This will delete the room and its queue.');
      if (!confirmed) {
        return false;
      }
    }

    setEndingRoom(true);
    setError('');

    try {
      await remove(roomRef);
      rtdbWarmListenerRef.current?.();
      rtdbWarmListenerRef.current = () => {};
      goOffline(database);
      navigate('/');
      return true;
    } catch {
      setError('Failed to end the room.');
      setEndingRoom(false);
      return false;
    }
  };

  const renderFeedback = () => (
    <>
      {error ? <p className="error-text">{error}</p> : null}
      {shouldRenderFeedback ? (
        <div className={`feedback-slot${feedback ? ' feedback-slot-visible' : ''}${feedbackFading ? ' feedback-slot-fade' : ''}`}>
          {!error && feedback ? <p className={`success-text${feedbackFading ? ' success-text-fade' : ''}`}>{feedback}</p> : null}
        </div>
      ) : null}
    </>
  );

  const renderListenerToggle = () => (
    <div className="listener-panel" ref={listenerPanelRef}>
      <button type="button" className="listener-toggle" onClick={() => setShowListenerList((current) => !current)}>
        {userCount} listener{userCount === 1 ? '' : 's'}
      </button>
      {shouldRenderListenerDropdown ? (
        <div className={`listener-dropdown${isListenerDropdownVisible ? ' listener-dropdown-visible' : ''}`}>
          {listenerUsers.length === 0 ? (
            <p className="listener-empty">No listeners connected.</p>
          ) : (
            <ul className="listener-list">
              {listenerUsers.map((user) => {
                const isCurrentUser = user.clientId === clientIdRef.current;

                return (
                  <li key={user.clientId || user.name} className={`listener-item${showAvatars ? ' listener-item-avatars-visible' : ''}`}>
                    <span className={`listener-avatar-slot${showAvatars ? ' listener-avatar-slot-visible' : ''}`} aria-hidden="true">
                      <img className="listener-avatar" src={user.avatarUrl} alt="" loading="lazy" decoding="async" />
                    </span>
                    <span className="listener-name">{user.name}</span>
                    {isCurrentUser ? <span className="listener-badge">You</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );

  const renderSearchDropdown = () => (
    <div className={`song-search-dropdown song-search-dropdown-overlay${isSearchDropdownVisible ? ' song-search-dropdown-visible' : ''}`} role="listbox" aria-label="Song search results">
      {searchResults.length === 0 ? (
        <p className="song-search-empty">No songs found for this search.</p>
      ) : (
        <ul className="song-search-results">
          {searchResults.map((result) => (
            <li key={result.videoId} className="song-search-result-item">
              <div className="song-search-result-copy">
                <p className="song-search-result-title">{result.title}</p>
                <p className="song-search-result-meta">{result.artist || 'Unknown artist'}</p>
              </div>
              <button
                type="button"
                className="song-search-add"
                onClick={() => handleSelectSearchSong(result)}
                disabled={isAddingSong}
              >
                Add
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );


  const renderAddSongPanel = () => (
    <div className="card surface-section add-song-panel">
      <div>
        <p className="eyebrow">Add Tracks</p>
        <h2>Queue the next song</h2>
      </div>

      <form className="add-song-form" onSubmit={handleAddFromInput}>
        <span className="form-caption">Type to auto-search YouTube, or paste a YouTube link and press Add.</span>
        <div className="song-input-row">
          <input
            id="song-input"
            type="text"
            placeholder="Search songs or paste YouTube link"
            value={songInput}
            onChange={(event) => {
              setSongInput(event.target.value);
              setFeedback('');
              setError('');
            }}
          />
          <button className="primary-button" type="submit" disabled={isAddingSong || !songInput.trim()}>
            {isAddingSong ? 'Adding...' : (isDirectLinkInput ? 'Add Song' : 'Add Link')}
          </button>
        </div>
      </form>

      {renderFeedback()}
      {searchError ? <p className="error-text">{searchError}</p> : null}
      {manualStartNotice ? <p className="muted-text">{manualStartNotice}</p> : null}
      {searchNotice ? <p className="muted-text">{searchNotice}</p> : null}
      {isSearching ? <p className="song-search-status">Searching YouTube...</p> : null}
    </div>
  );

    const renderNowPlayingText = (fallbackTitle) => {
    const showEndedState = Boolean(playerState.ended) && queue.length === 0;
    const hasStartedPlayback = Boolean(currentVideoTitle || playerState.videoId);

    return (
      <div className="now-playing">
        <p className="eyebrow">Now playing</p>
        <h2>{showEndedState ? 'Song ended' : (currentVideoTitle || fallbackTitle)}</h2>
        <p className="now-playing-artist">
          {showEndedState
            ? 'Nothing in queue to cook'
            : (currentVideoTitle ? (currentVideoArtist || 'Unknown artist') : 'Add a song to start playback.')}
        </p>
        {!hasStartedPlayback ? <p className="room-subtitle">Shared playback stays aligned for everyone in the room, including late joiners.</p> : null}
      </div>
    );
  };

  const renderHiddenPlayer = () => (
    <div className="audio-player-hidden" aria-hidden="true">
      <Player
        roomId={roomId}
        audioOnly
        onPlayerApi={(api) => {
          playerApiRef.current = api;
        }}
        onVideoEnded={handleTrackEnded}
      />
    </div>
  );

  const renderRoomLayout = () => (
    <div className="website-mode-stage">
      <div className="website-mode-layout room-shell">
        <section className="room-header">
          <div className="room-title-stack">
            <p className="eyebrow">Listening Room</p>
            <h1>{roomId}</h1>
            <div className="room-id-line">
              <span className={`status-pill status-pill-user${showAvatars ? ' status-pill-user-avatars-visible' : ''}`}>
                <span className={`status-pill-avatar-slot${showAvatars ? ' status-pill-avatar-slot-visible' : ''}`} aria-hidden="true">
                  <img className="status-pill-avatar" src={currentUserAvatarUrl} alt="" loading="lazy" decoding="async" />
                </span>
                <span>{currentUsername}</span>
              </span>
              {renderListenerToggle()}
              <button
                type="button"
                className="avatar-visibility-toggle"
                onClick={() => setShowAvatars((current) => !current)}
                role="switch"
                aria-checked={showAvatars}
                aria-label={showAvatars ? 'Turn avatars off' : 'Turn avatars on'}
              >
                <span className="avatar-visibility-label">Avatars</span>
                <span className={`avatar-visibility-switch${showAvatars ? ' avatar-visibility-switch-on' : ''}`} aria-hidden="true">
                  <span className="avatar-visibility-thumb" />
                </span>
              </button>
            </div>
          </div>
          <div className="room-header-actions">
            <button className={`secondary-button${roomLinkCopied ? ' secondary-button-copied' : ''}`} onClick={handleCopyRoomLink}>
              {roomLinkCopied ? '✓ Copied' : 'Copy Room Link'}
            </button>
            <button className="secondary-button" onClick={handleLeaveRoom}>
              Leave Room
            </button>
            {roomHostClientId === clientIdRef.current ? (
              <button className="secondary-button danger-button" onClick={handleEndRoom} disabled={endingRoom}>
                {endingRoom ? 'Ending...' : 'End Room'}
              </button>
            ) : null}
          </div>
        </section>

        <section className="room-grid">
          <div className="left-column">
            <div className="card surface-section feature-panel">
              <div className="feature-panel-main">
                {renderNowPlayingText('Ready to Jam')}
                <Controls
                  hasVideo={Boolean(playerState.videoId)}
                  isPlaying={Boolean(playerState.isPlaying)}
                  isMuted={isMuted}
                  canReplay={Boolean(playerState.ended) && queue.length === 0}
                  onPlay={handlePlay}
                  onPause={handlePause}
                  onReplay={handleReplay}
                  onToggleMute={handleToggleMute}
                  onSkip={handleSkip}
                />
              </div>
            </div>
          </div>

          <div className="right-column">
            {renderAddSongPanel()}
            <div className="queue-stack">
              {shouldRenderSearchDropdown ? renderSearchDropdown() : null}
              <Queue items={queue} onReorder={handleReorderQueue} onRemove={handleRemoveQueueItem} />
            </div>
          </div>
        </section>
      </div>
    </div>
  );

  if (!isFirebaseConfigured) {
    return (
      <main className="page-shell">
        <section className="card">
          <h1>Room unavailable</h1>
          <p className="error-text">{firebaseConfigError}</p>
          <Link className="text-link" to="/">
            Back to home
          </Link>
        </section>
      </main>
    );
  }

  if (!roomId) {
    return (
      <main className="page-shell">
        <section className="card">
          <h1>Missing room ID</h1>
          <button className="secondary-button" onClick={() => navigate('/')}>
            Back to home
          </button>
        </section>
      </main>
    );
  }

  if (roomResolved && roomMissing) {
    return (
      <main className="page-shell">
        <section className="card">
          <h1>Room not found</h1>
          <p className="muted-text">The room ID "{roomId}" does not exist.</p>
          <button className="secondary-button" onClick={() => navigate('/')}>
            Back to home
          </button>
        </section>
      </main>
    );
  }

  if (!currentUsername) {
    return (
      <main className="page-shell">
        <section className="card">
          <h1>Join Room</h1>
          <p className="muted-text">Enter a username to join room {roomId}.</p>
          <form className="add-song-form" onSubmit={handleJoinRoomFromLink}>
            <input
              type="text"
              maxLength={24}
              placeholder="Choose a username"
              value={usernameInput}
              onChange={(event) => {
                setUsernameInput(event.target.value);
                setError('');
              }}
            />
            {error ? <p className="error-text">{error}</p> : null}
            <button className="primary-button" type="submit">Join Room</button>
          </form>
        </section>
      </main>
    );
  }


  return (
    <main className="page-shell">
      {renderHiddenPlayer()}
      <div className="room-layout">{renderRoomLayout()}</div>
    </main>
  );
}
