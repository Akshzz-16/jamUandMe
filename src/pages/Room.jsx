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
} from 'firebase/database';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Controls from '../components/Controls';
import Player from '../components/Player';
import Queue from '../components/Queue';
import { database, firebaseConfigError, isFirebaseConfigured } from '../firebase';
import { extractVideoId, fetchTrackMetadata, searchYouTubeTracks } from '../lib/youtube';

const USERNAME_STORAGE_KEY = 'jamtube-username';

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

function createPlayerState(videoId = '', isPlaying = false, seekOffset = 0, updatedBy = '', startedAt = null) {
  return {
    videoId,
    isPlaying,
    startedAt,
    seekOffset,
    updatedBy,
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

function extractListenerNames(usersMap) {
  return Object.values(usersMap || {})
    .map((user) => user?.name?.trim())
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
}

export default function Room() {
  const { id: roomId } = useParams();
  const navigate = useNavigate();
  const [playerState, setPlayerState] = useState(() => createPlayerState());
  const [currentVideoTitle, setCurrentVideoTitle] = useState('');
  const [currentVideoArtist, setCurrentVideoArtist] = useState('');
  const [queue, setQueue] = useState([]);
  const [userCount, setUserCount] = useState(0);
  const [listenerNames, setListenerNames] = useState([]);
  const [showListenerList, setShowListenerList] = useState(false);
  const [songInput, setSongInput] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isAddingSong, setIsAddingSong] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [searchError, setSearchError] = useState('');
  const [searchNotice, setSearchNotice] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [roomMissing, setRoomMissing] = useState(false);
  const [endingRoom, setEndingRoom] = useState(false);
  const [currentUsername] = useState(() => (window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '').trim());
  const presenceRef = useRef(null);
  const playerApiRef = useRef(null);
  const listenerPanelRef = useRef(null);
  const clientIdRef = useRef(typeof window === 'undefined' ? 'server' : getOrCreateClientId());
  const rtdbWarmListenerRef = useRef(() => {});
  const searchRequestIdRef = useRef(0);

  const roomRef = useMemo(() => {
    if (!database || !roomId) {
      return null;
    }

    return ref(database, `rooms/${roomId}`);
  }, [roomId]);

  const queueTitles = useMemo(() => queue.map((item) => item.title).filter(Boolean), [queue]);

  useEffect(() => {
    if (!database) {
      return undefined;
    }

    goOnline(database);
    const warmPlaylistRef = ref(database, 'playlist');
    const unsubscribeWarmPlaylist = onValue(warmPlaylistRef, () => {});
    rtdbWarmListenerRef.current = unsubscribeWarmPlaylist;

    return () => {
      rtdbWarmListenerRef.current?.();
      rtdbWarmListenerRef.current = () => {};
      goOffline(database);
    };
  }, [database]);

  useEffect(() => {
    if (!currentUsername) {
      navigate('/');
    }
  }, [currentUsername, navigate]);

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

    const unsubscribeRoom = onValue(roomRef, (snapshot) => {
      if (!snapshot.exists()) {
        setRoomMissing(true);
        setPlayerState(createPlayerState());
        setCurrentVideoTitle('');
        setCurrentVideoArtist('');
        setQueue([]);
        setUserCount(0);
        setListenerNames([]);
        return;
      }

      const value = snapshot.val();
      setRoomMissing(false);
      setPlayerState(normalizePlayerState(value.playerState));
      setCurrentVideoTitle(value.currentVideoTitle || '');
      setCurrentVideoArtist(value.currentVideoArtist || '');
      setQueue(sortQueue(value.queue));
      const names = extractListenerNames(value.users);
      setListenerNames(names);
      setUserCount(names.length);
    });

    return () => {
      unsubscribeRoom();
    };
  }, [roomRef]);

  useEffect(() => {
    if (!database || !roomId || !roomRef || roomMissing || !currentUsername) {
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
        const isHost = roomValue.hostClientId === clientIdRef.current;
        presenceRef.current = stableUserRef;

        await onDisconnect(stableUserRef).remove();
        if (isHost) {
          await onDisconnect(roomRef).remove();
        }

        await set(stableUserRef, {
          joinedAt: Date.now(),
          name: currentUsername,
          clientId: clientIdRef.current,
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
  }, [currentUsername, roomId, roomMissing, roomRef]);

  useEffect(() => {
    if (!roomRef || !database) {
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
  }, [database, roomId, roomRef]);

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
    });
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
            ? createPlayerState(nextTrack.videoId, true, 0, clientIdRef.current, serverTimestamp())
            : createPlayerState('', false, 0, clientIdRef.current, null),
        };
      });
    } catch {
      setError('Failed to skip to the next song.');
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

      if (!hasActiveTrack && !hasQueuedTrack) {
        return {
          ...currentRoom,
          currentVideoId: queueItem.videoId,
          currentVideoTitle: queueItem.title,
          currentVideoArtist: queueItem.artist,
          playerState: createPlayerState(queueItem.videoId, true, 0, clientIdRef.current, serverTimestamp()),
        };
      }

      return {
        ...currentRoom,
        queue: buildQueueMap([...orderedQueueItems, queueItem]),
      };
    });

    return queueItem;
  };

  const handleSelectSearchSong = async (song) => {
    if (!song?.videoId) {
      return;
    }

    setIsAddingSong(true);
    setError('');
    setFeedback('');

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
      setFeedback('Room link copied.');
      setError('');
    } catch {
      setError('Failed to copy room link.');
    }
  };

  const handleEndRoom = async () => {
    if (!roomRef || endingRoom) {
      return;
    }

    const confirmed = window.confirm('End this room for everyone? This will delete the room and its queue.');
    if (!confirmed) {
      return;
    }

    setEndingRoom(true);
    setError('');

    try {
      await remove(roomRef);
      rtdbWarmListenerRef.current?.();
      rtdbWarmListenerRef.current = () => {};
      goOffline(database);
      navigate('/');
    } catch {
      setError('Failed to end the room.');
      setEndingRoom(false);
    }
  };

  const renderFeedback = () => (
    <>
      {error ? <p className="error-text">{error}</p> : null}
      {!error && feedback ? <p className="success-text">{feedback}</p> : null}
    </>
  );

  const renderListenerToggle = () => (
    <div className="listener-panel" ref={listenerPanelRef}>
      <button type="button" className="listener-toggle" onClick={() => setShowListenerList((current) => !current)}>
        {userCount} listener{userCount === 1 ? '' : 's'}
      </button>
      {showListenerList ? (
        <div className="listener-dropdown">
          {listenerNames.length === 0 ? (
            <p className="listener-empty">No listeners connected.</p>
          ) : (
            <ul className="listener-list">
              {listenerNames.map((name) => (
                <li key={name} className="listener-item">{name}</li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );

  const renderAddSongPanel = () => {
    const isDirectLinkInput = Boolean(extractVideoId(songInput));

    return (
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
        {searchNotice ? <p className="muted-text">{searchNotice}</p> : null}

        {isSearching ? <p className="song-search-status">Searching YouTube...</p> : null}

        {!isSearching && !isDirectLinkInput && songInput.trim().length >= 2 ? (
          <div className="song-search-dropdown" role="listbox" aria-label="Song search results">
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
        ) : null}
      </div>
    );
  };

    const renderNowPlayingText = (fallbackTitle) => (
    <div className="now-playing">
      <p className="eyebrow">Now playing</p>
      <h2>{currentVideoTitle || fallbackTitle}</h2>
      <p className="now-playing-artist">{currentVideoTitle ? (currentVideoArtist || 'Unknown artist') : 'Add a song to start playback.'}</p>
      <p className="room-subtitle">Shared playback stays aligned for everyone in the room, including late joiners.</p>
    </div>
  );

  const renderHiddenPlayer = () => (
    <div className="audio-player-hidden" aria-hidden="true">
      <Player
        roomId={roomId}
        audioOnly
        onPlayerApi={(api) => {
          playerApiRef.current = api;
        }}
        onVideoEnded={handleSkip}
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
              <span className="status-pill">{currentUsername}</span>
              {renderListenerToggle()}
            </div>
          </div>
          <div className="room-header-actions">
            <button className="secondary-button" onClick={handleCopyRoomLink}>
              Copy Room Link
            </button>
            <button className="secondary-button danger-button" onClick={handleEndRoom} disabled={endingRoom}>
              {endingRoom ? 'Ending...' : 'End Room'}
            </button>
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
                  onPlay={handlePlay}
                  onPause={handlePause}
                  onSkip={handleSkip}
                />
              </div>
            </div>
          </div>

          <div className="right-column">
            {renderAddSongPanel()}
            <Queue items={queue} onReorder={handleReorderQueue} onRemove={handleRemoveQueueItem} />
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

  if (roomMissing) {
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

  return (
    <main className="page-shell">
      {renderHiddenPlayer()}
      <div className="room-layout">{renderRoomLayout()}</div>
    </main>
  );
}


