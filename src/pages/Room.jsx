import React from 'react';
import {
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

const USERNAME_STORAGE_KEY = 'jamtube-username';

function extractVideoId(input) {
  const trimmedInput = input.trim();
  if (!trimmedInput) {
    return '';
  }

  const directIdMatch = trimmedInput.match(/^[a-zA-Z0-9_-]{11}$/);
  if (directIdMatch) {
    return trimmedInput;
  }

  try {
    const url = new URL(trimmedInput);
    const host = url.hostname.replace('www.', '');

    if (host === 'youtu.be') {
      return url.pathname.slice(1, 12);
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      if (url.pathname === '/watch') {
        return url.searchParams.get('v') || '';
      }

      if (url.pathname.startsWith('/shorts/') || url.pathname.startsWith('/embed/')) {
        const [, , videoId] = url.pathname.split('/');
        return videoId || '';
      }
    }
  } catch (error) {
    return '';
  }

  return '';
}

async function fetchVideoTitle(videoId) {
  const endpoint = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`;
  const response = await fetch(endpoint);

  if (!response.ok) {
    throw new Error('Unable to fetch video metadata.');
  }

  const data = await response.json();
  return data.title;
}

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
      url: item.url,
      createdAt: item.createdAt,
      addedBy: item.addedBy,
      addedByClientId: item.addedByClientId,
      order: index,
    };

    return accumulator;
  }, {});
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
  const [viewMode, setViewMode] = useState('website');
  const [showVideo, setShowVideo] = useState(true);
  const [playerState, setPlayerState] = useState(() => createPlayerState());
  const [currentVideoTitle, setCurrentVideoTitle] = useState('');
  const [queue, setQueue] = useState([]);
  const [userCount, setUserCount] = useState(0);
  const [listenerNames, setListenerNames] = useState([]);
  const [showListenerList, setShowListenerList] = useState(false);
  const [songInput, setSongInput] = useState('');
  const [loadingSong, setLoadingSong] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [roomMissing, setRoomMissing] = useState(false);
  const [endingRoom, setEndingRoom] = useState(false);
  const [currentUsername] = useState(() => (window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '').trim());
  const presenceRef = useRef(null);
  const playerApiRef = useRef(null);
  const listenerPanelRef = useRef(null);
  const clientIdRef = useRef(typeof window === 'undefined' ? 'server' : getOrCreateClientId());

  const roomRef = useMemo(() => {
    if (!database || !roomId) {
      return null;
    }

    return ref(database, `rooms/${roomId}`);
  }, [roomId]);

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
        setQueue([]);
        setUserCount(0);
        setListenerNames([]);
        return;
      }

      const value = snapshot.val();
      setRoomMissing(false);
      setPlayerState(normalizePlayerState(value.playerState));
      setCurrentVideoTitle(value.currentVideoTitle || '');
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
      } catch (presenceError) {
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
    } catch (updateError) {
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
    } catch (reorderError) {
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
    } catch (removeError) {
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
          queue: buildQueueMap(remainingQueue),
          playerState: nextTrack
            ? createPlayerState(nextTrack.videoId, true, 0, clientIdRef.current, serverTimestamp())
            : createPlayerState('', false, 0, clientIdRef.current, null),
        };
      });
    } catch (skipError) {
      setError('Failed to skip to the next song.');
    }
  };

  const handleAddSong = async (event) => {
    event.preventDefault();

    if (!database || !roomRef) {
      return;
    }

    const videoId = extractVideoId(songInput);
    if (!videoId) {
      setError('Paste a valid YouTube link or video ID.');
      return;
    }

    setLoadingSong(true);
    setError('');
    setFeedback('');

    try {
      const title = await fetchVideoTitle(videoId);
      const queueItemRef = ref(database, `rooms/${roomId}/queue/${Date.now()}-${clientIdRef.current.slice(0, 6)}`);
      const queueItem = {
        id: queueItemRef.key,
        videoId,
        title,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        createdAt: Date.now(),
        addedBy: currentUsername,
        addedByClientId: clientIdRef.current,
      };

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
            playerState: createPlayerState(queueItem.videoId, true, 0, clientIdRef.current, serverTimestamp()),
          };
        }

        return {
          ...currentRoom,
          queue: buildQueueMap([...orderedQueueItems, queueItem]),
        };
      });

      setSongInput('');
      setFeedback(`Added "${title}"`);
    } catch (addError) {
      setError('Failed to add song. Check the YouTube link and try again.');
    } finally {
      setLoadingSong(false);
    }
  };

  const handleCopyRoomLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setFeedback('Room link copied.');
      setError('');
    } catch (copyError) {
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
      navigate('/');
    } catch (removeError) {
      setError('Failed to end the room.');
      setEndingRoom(false);
    }
  };

  const renderBackgroundPlayer = () => (
    <div className={showVideo ? 'background-player' : 'background-player background-player-hidden'} aria-hidden="true">
      <Player
        roomId={roomId}
        onPlayerApi={(api) => {
          playerApiRef.current = api;
        }}
        onVideoEnded={handleSkip}
      />
      <div className="background-player-scrim" />
    </div>
  );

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

  const renderAddSongPanel = () => (
    <div className="card surface-section">
      <div>
        <p className="eyebrow">Add Tracks</p>
        <h2>Queue the next song</h2>
      </div>
      <form className="add-song-form" onSubmit={handleAddSong}>
        <span className="form-caption">Paste a YouTube link or video ID and JamTube will line it up for the room.</span>
        <div className="input-row">
          <input
            id="song-url"
            type="text"
            placeholder="Paste YouTube link or video ID"
            value={songInput}
            onChange={(event) => setSongInput(event.target.value)}
          />
          <button className="primary-button" type="submit" disabled={loadingSong}>
            {loadingSong ? 'Adding...' : 'Add'}
          </button>
        </div>
      </form>
      {renderFeedback()}
    </div>
  );

  const renderTopBar = () => (
    <div className="mode-toggle-container room-toolbar">
      <button
        className={viewMode === 'website' ? 'primary-button mode-button' : 'secondary-button mode-button'}
        onClick={() => setViewMode('website')}
      >
        Website View
      </button>
      <button
        className={viewMode === 'app' ? 'primary-button mode-button' : 'secondary-button mode-button'}
        onClick={() => setViewMode('app')}
      >
        Mobile App View
      </button>
      <button className={showVideo ? 'primary-button mode-button' : 'secondary-button mode-button'} onClick={() => setShowVideo((current) => !current)}>
        {showVideo ? 'Hide Video' : 'Show Video'}
      </button>
    </div>
  );

  const renderWebsiteMode = () => (
    <div className="website-mode-stage">
      {renderBackgroundPlayer()}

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
              <div className="now-playing">
                <p className="eyebrow">Now playing</p>
                <h2>{currentVideoTitle || 'Ready to Jam'}</h2>
                <p className="room-subtitle">
                  Shared playback stays aligned for everyone in the room, including late joiners.
                </p>
              </div>
              <Controls
                hasVideo={Boolean(playerState.videoId)}
                isPlaying={Boolean(playerState.isPlaying)}
                onPlay={handlePlay}
                onPause={handlePause}
                onSkip={handleSkip}
              />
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

  const renderAppMode = () => (
    <div className="app-mode-stage">
      {renderBackgroundPlayer()}

      <div className="app-mode-layout">
        <section className="card app-header">
          <div className="app-room-meta">
            <p className="eyebrow">Room</p>
            <h2>{roomId}</h2>
            <div className="room-id-line">
              <span className="status-pill">{currentUsername}</span>
              {renderListenerToggle()}
            </div>
          </div>
        </section>

        <section className="card app-now-playing">
          <p className="eyebrow">Current song</p>
          <h2>{currentVideoTitle || 'Silence for now'}</h2>
          <p className="room-subtitle">The video keeps playing behind the interface while the room controls stay in front.</p>
        </section>

        <section className="card surface-section">
          <div>
            <p className="eyebrow">Controls</p>
            <h2>Session playback</h2>
          </div>
          <Controls
            hasVideo={Boolean(playerState.videoId)}
            isPlaying={Boolean(playerState.isPlaying)}
            onPlay={handlePlay}
            onPause={handlePause}
            onSkip={handleSkip}
          />
        </section>

        {renderAddSongPanel()}
        <Queue items={queue} onReorder={handleReorderQueue} onRemove={handleRemoveQueueItem} />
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
      {renderTopBar()}
      <div className="room-layout">{viewMode === 'app' ? renderAppMode() : renderWebsiteMode()}</div>
    </main>
  );
}
