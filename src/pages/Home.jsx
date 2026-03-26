import React from 'react';
import { get, ref, serverTimestamp, set } from 'firebase/database';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { database, firebaseConfigError, isFirebaseConfigured } from '../firebase';

const ROOM_ID_LENGTH = 6;
const ROOM_ID_ATTEMPTS = 12;
const USERNAME_STORAGE_KEY = 'jamtube-username';
const CLIENT_ID_STORAGE_KEY = 'jamtube-client-id';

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

function createEmptyRoomPayload(hostClientId, hostName) {
  return {
    currentVideoId: '',
    currentVideoTitle: '',
    queue: {},
    users: {},
    createdAt: serverTimestamp(),
    hostClientId,
    hostName,
    playerState: {
      videoId: '',
      isPlaying: false,
      startedAt: null,
      seekOffset: 0,
      updatedBy: '',
      ended: false,
    },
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
      await set(roomRef, createEmptyRoomPayload(hostClientId, hostName));
      return roomId;
    }
  }

  throw new Error('Unable to generate a unique room ID.');
}

function normalizeUsername(value) {
  return value.trim().replace(/\s+/g, ' ').slice(0, 24);
}

export default function Home() {
  const navigate = useNavigate();
  const [username, setUsername] = useState(() => window.sessionStorage.getItem(USERNAME_STORAGE_KEY) || '');
  const [joinRoomId, setJoinRoomId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const appError = useMemo(() => {
    if (!isFirebaseConfigured) {
      return firebaseConfigError;
    }

    return error;
  }, [error]);

  const persistUsername = () => {
    const normalizedUsername = normalizeUsername(username);
    if (!normalizedUsername) {
      setError('Enter a username first.');
      return '';
    }

    window.sessionStorage.setItem(USERNAME_STORAGE_KEY, normalizedUsername);
    return normalizedUsername;
  };

  const handleCreateRoom = async () => {
    if (!database) {
      setError(firebaseConfigError);
      return;
    }

    const normalizedUsername = persistUsername();
    if (!normalizedUsername) {
      return;
    }

    setLoading(true);
    setError('');

    try {
      const hostClientId = getOrCreateClientId();
      const roomId = await createUniqueRoom(database, hostClientId, normalizedUsername);
      navigate(`/room/${roomId}`);
    } catch (createError) {
      setError('Failed to create room. Check your Firebase setup and try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinRoom = (event) => {
    event.preventDefault();

    const normalizedUsername = persistUsername();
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
          </div>

          <aside className="card hero-side-panel">
            <div className="surface-section">
              <div>
                <p className="eyebrow">Start a session</p>
                <h2>Create or Join</h2>
              </div>

              <div className="home-actions">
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
