import React from 'react';
import { get, ref, serverTimestamp, set } from 'firebase/database';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { database, firebaseConfigError, isFirebaseConfigured } from '../firebase';

const ROOM_ID_LENGTH = 6;
const ROOM_ID_ATTEMPTS = 12;
const USERNAME_STORAGE_KEY = 'jamtube-username';
const CLIENT_ID_STORAGE_KEY = 'jamtube-client-id';
const AVATAR_STORAGE_KEY = 'jamtube-avatar-seed';
const AVATAR_STYLE_STORAGE_KEY = 'jamtube-avatar-style';
const AVATAR_STYLE_OPTIONS = [
  { id: 'adventurer', label: 'Adventurer' },
  { id: 'bottts-neutral', label: 'Bot' },
  { id: 'fun-emoji', label: 'Emoji' },
  { id: 'pixel-art', label: 'Pixel' },
];
const DICEBEAR_BASE_URL = 'https://api.dicebear.com/9.x';

function getOrCreateClientId() {
  const existingId = window.sessionStorage.getItem(CLIENT_ID_STORAGE_KEY);
  if (existingId) {
    return existingId;
  }

  const generatedId = typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `client-${Math.random().toString(36).slice(2, 10)}`;

  window.sessionStorage.setItem(CLIENT_ID_STORAGE_KEY, generatedId);
  return generatedId;
}

function normalizeUsername(value) {
  return value.trim().replace(/\s+/g, ' ').slice(0, 24);
}

function createAvatarSeed() {
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return `avatar-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getRandomAvatarStyle() {
  const randomIndex = Math.floor(Math.random() * AVATAR_STYLE_OPTIONS.length);
  return AVATAR_STYLE_OPTIONS[randomIndex]?.id || AVATAR_STYLE_OPTIONS[0].id;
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
  const normalizedStyle = String(styleValue || '').trim() || getRandomAvatarStyle();
  const normalizedSeed = String(seedValue || '').trim() || 'jamtube-avatar';
  return `${DICEBEAR_BASE_URL}/${encodeURIComponent(normalizedStyle)}/svg?seed=${encodeURIComponent(normalizedSeed)}&backgroundType=gradientLinear`;
}

function createInitialPlayerState(hostClientId, initialTrack) {
  if (!initialTrack?.videoId) {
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
    videoId: initialTrack.videoId,
    isPlaying: true,
    startedAt: serverTimestamp(),
    seekOffset: 0,
    updatedBy: hostClientId,
    ended: false,
  };
}

function createRoomPayload(hostClientId, hostName, initialTrack = null) {
  return {
    currentVideoId: initialTrack?.videoId || '',
    currentVideoTitle: initialTrack?.title || '',
    currentVideoArtist: initialTrack?.artist || '',
    queue: {},
    users: {},
    createdAt: serverTimestamp(),
    hostClientId,
    hostName,
    playerState: createInitialPlayerState(hostClientId, initialTrack),
  };
}

function createRoomId() {
  const min = 10 ** (ROOM_ID_LENGTH - 1);
  const max = (10 ** ROOM_ID_LENGTH) - 1;
  return String(Math.floor(Math.random() * (max - min + 1)) + min);
}

async function createUniqueRoom(databaseInstance, hostClientId, hostName) {
  for (let attempt = 0; attempt < ROOM_ID_ATTEMPTS; attempt += 1) {
    const roomId = createRoomId();
    const roomRef = ref(databaseInstance, `rooms/${roomId}`);
    const existingRoom = await get(roomRef);

    if (!existingRoom.exists()) {
      await set(roomRef, createRoomPayload(hostClientId, hostName));
      return roomId;
    }
  }

  throw new Error('Unable to generate a unique room ID.');
}

export default function Home() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [username, setUsername] = useState(() => window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '');
  const [joinRoomId, setJoinRoomId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [currentAvatarSeed, setCurrentAvatarSeed] = useState(() => getOrCreateAvatarSeed());
  const [currentAvatarStyle, setCurrentAvatarStyle] = useState(() => getOrCreateAvatarStyle());
  const autoCreateTriggeredRef = useRef(false);

  const appError = useMemo(() => {
    if (!isFirebaseConfigured) {
      return firebaseConfigError;
    }

    return error;
  }, [error]);

  const bridgeUsername = useMemo(() => normalizeUsername(searchParams.get('u') || ''), [searchParams]);
  const currentAvatarUrl = useMemo(
    () => buildDiceBearAvatarUrl(currentAvatarStyle, currentAvatarSeed),
    [currentAvatarSeed, currentAvatarStyle],
  );

  const initialTrack = useMemo(() => {
    const videoId = searchParams.get('v')?.trim() || '';
    const title = searchParams.get('t')?.trim() || '';

    if (!videoId || !title) {
      return null;
    }

    return {
      videoId,
      title,
      artist: '',
    };
  }, [searchParams]);

  const getHostUsername = ({ useDefaultName = false, preferredUsername = '' } = {}) => {
    const normalizedPreferredUsername = normalizeUsername(preferredUsername);
    if (normalizedPreferredUsername) {
      window.sessionStorage.setItem(USERNAME_STORAGE_KEY, normalizedPreferredUsername);
      setUsername(normalizedPreferredUsername);
      return normalizedPreferredUsername;
    }

    const normalizedUsername = normalizeUsername(username);
    if (normalizedUsername) {
      window.sessionStorage.setItem(USERNAME_STORAGE_KEY, normalizedUsername);
      return normalizedUsername;
    }

    if (!useDefaultName) {
      setError('Enter a username first.');
      return '';
    }

    const fallbackUsername = 'Host';
    window.sessionStorage.setItem(USERNAME_STORAGE_KEY, fallbackUsername);
    setUsername(fallbackUsername);
    return fallbackUsername;
  };

  const createRoomAndNavigate = async ({ initialTrack: nextInitialTrack = null, useDefaultName = false, preferredUsername = '' } = {}) => {
    if (!database) {
      setError(firebaseConfigError);
      return;
    }

    const normalizedUsername = getHostUsername({ useDefaultName, preferredUsername });
    if (!normalizedUsername) {
      return;
    }

    setLoading(true);
    setError('');

    try {
      const hostClientId = getOrCreateClientId();
      const roomId = await createUniqueRoom(database, hostClientId, normalizedUsername);

      if (nextInitialTrack?.videoId && nextInitialTrack?.title) {
        const roomUrl = new URL(`/room/${roomId}`, window.location.origin);
        roomUrl.searchParams.set('addV', nextInitialTrack.videoId);
        roomUrl.searchParams.set('addT', nextInitialTrack.title);
        roomUrl.searchParams.set('u', normalizedUsername);
        roomUrl.searchParams.set('req', `create-${Date.now()}`);
        navigate(`${roomUrl.pathname}${roomUrl.search}`);
        return;
      }

      navigate(`/room/${roomId}`);
    } catch {
      setError('Failed to create room. Check your Firebase setup and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRoom = async () => {
    await createRoomAndNavigate();
  };

  const handleSelectAvatarStyle = (styleId) => {
    window.sessionStorage.setItem(AVATAR_STYLE_STORAGE_KEY, styleId);
    setCurrentAvatarStyle(styleId);
  };

  const handleShuffleAvatar = () => {
    const nextAvatarSeed = createAvatarSeed();
    const nextAvatarStyle = getRandomAvatarStyle();
    window.sessionStorage.setItem(AVATAR_STORAGE_KEY, nextAvatarSeed);
    window.sessionStorage.setItem(AVATAR_STYLE_STORAGE_KEY, nextAvatarStyle);
    setCurrentAvatarSeed(nextAvatarSeed);
    setCurrentAvatarStyle(nextAvatarStyle);
  };

  const renderAvatarPicker = () => (
    <div className="avatar-picker">
      <div className="avatar-picker-header">
        <div className="avatar-picker-preview">
          <img className="avatar-picker-image" src={currentAvatarUrl} alt="" loading="lazy" decoding="async" aria-hidden="true" />
          <div>
            <p className="eyebrow">Your avatar</p>
            <p className="muted-text">Pick one here. If you ignore it, JamTube keeps the random one.</p>
          </div>
        </div>
        <button type="button" className="secondary-button avatar-reroll-button" onClick={handleShuffleAvatar}>
          Shuffle
        </button>
      </div>
      <div className="avatar-style-grid">
        {AVATAR_STYLE_OPTIONS.map((style) => (
          <button
            key={style.id}
            type="button"
            className={`avatar-style-option${currentAvatarStyle === style.id ? ' avatar-style-option-active' : ''}`}
            onClick={() => handleSelectAvatarStyle(style.id)}
            aria-pressed={currentAvatarStyle === style.id}
          >
            <img
              className="avatar-style-image"
              src={buildDiceBearAvatarUrl(style.id, currentAvatarSeed)}
              alt=""
              loading="lazy"
              decoding="async"
              aria-hidden="true"
            />
            <span>{style.label}</span>
          </button>
        ))}
      </div>
    </div>
  );

  const handleJoinRoom = (event) => {
    event.preventDefault();

    const normalizedUsername = getHostUsername();
    if (!normalizedUsername) {
      return;
    }

    const normalizedRoomId = joinRoomId.trim().replace(/\D/g, '').slice(0, ROOM_ID_LENGTH);
    if (!normalizedRoomId) {
      setError('Enter a room ID first.');
      return;
    }

    setError('');
    navigate(`/room/${normalizedRoomId}`);
  };

  useEffect(() => {
    if (!bridgeUsername) {
      return;
    }

    window.sessionStorage.setItem(USERNAME_STORAGE_KEY, bridgeUsername);
    setUsername(bridgeUsername);
  }, [bridgeUsername]);

  useEffect(() => {
    if (!initialTrack || autoCreateTriggeredRef.current) {
      return;
    }

    autoCreateTriggeredRef.current = true;
    createRoomAndNavigate({
      initialTrack,
      preferredUsername: bridgeUsername,
      useDefaultName: true,
    });
  }, [bridgeUsername, initialTrack]);

  return (
    <main className="page-shell">
      <section className="card hero-card">
        <div className="home-hero-grid">
          <div className="hero-copy-block">
            <p className="eyebrow">Collaborative listening, refined</p>
            <h1>JamTube</h1>
            <p className="hero-copy">
              Spin up a room, drop in YouTube tracks, and keep every listener locked to the same playback state in
              real time.
            </p>
            <div className="hero-feature-strip">
              <span className="hero-feature">Live synced playback</span>
              <span className="hero-feature">Shared queue control</span>
              <span className="hero-feature">Private 6-digit room IDs</span>
            </div>
            <a
              className="support-cta"
              href="https://buymeachai.ezee.li/akashhh"
              target="_blank"
              rel="noreferrer"
            >
              Buy Me a Chai
            </a>
          </div>

          <aside className="card hero-side-panel">
            <div className="surface-section">
              <div>
                <p className="eyebrow">Start a session</p>
                <h2>Create or Join</h2>
              </div>

              <div className="home-actions">
                {renderAvatarPicker()}

                <input
                  type="text"
                  maxLength={24}
                  placeholder="Choose a username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                />

                <button className="primary-button" onClick={handleCreateRoom} disabled={loading || !isFirebaseConfigured}>
                  {loading ? 'Creating...' : 'Create Room'}
                </button>

                <form className="join-form" onSubmit={handleJoinRoom}>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={ROOM_ID_LENGTH}
                    placeholder="Enter 6-digit room ID"
                    value={joinRoomId}
                    onChange={(event) => setJoinRoomId(event.target.value.replace(/\D/g, '').slice(0, ROOM_ID_LENGTH))}
                  />
                  <button className="secondary-button" type="submit">
                    Join Room
                  </button>
                </form>
              </div>

              {appError ? <p className="error-text">{appError}</p> : null}
            </div>

            <div className="hero-stat-grid">
              <div className="hero-stat">
                <span className="hero-stat-value">Instant</span>
                <span className="hero-stat-label">6-digit room creation with sharable links</span>
              </div>
              <div className="hero-stat">
                <span className="hero-stat-value">Synced</span>
                <span className="hero-stat-label">Playback timing across everyone in the room</span>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}


