# Contribute to JamTube

Free collaborative listening rooms powered by React, Firebase Realtime Database, and the YouTube IFrame Player API.

## Run locally

1. Install dependencies:

```bash
npm install
```

2. Create a `.env` file from `.env.example` and fill in your Firebase project values.

3. Start the app:

```bash
npm run dev
```

4. Build for production:

```bash
npm run build
```

## Firebase setup

1. Create a Firebase project.
2. Enable `Realtime Database` in production or test mode.
3. Copy your Firebase web app config into `.env`.
4. Add these Realtime Database rules for anonymous room usage:

```json
{
  "rules": {
    "rooms": {
      "$roomId": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

## File tree

```text
src/
  App.jsx
  main.jsx
  firebase.js
  pages/
    Home.jsx
    Room.jsx
  components/
    Player.jsx
    Queue.jsx
    Controls.jsx
  styles.css
```

## Notes

- Playback sync uses `lastUpdatedTimestamp` plus `playbackTime` to calculate current position for late joiners.
- Playback controls only write on explicit button actions, which avoids client-to-client feedback loops.
- The first song added to an empty room starts immediately. Later songs are appended to the shared queue.
