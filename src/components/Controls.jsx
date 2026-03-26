import React from 'react';

function MuteIcon({ muted }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="control-mute-icon">
      <g className="control-mute-body">
        <path d="M12 4a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3Z" fill="currentColor" />
        <path d="M7 11a1 1 0 1 0-2 0 7 7 0 0 0 12.12 4.83l-1.43-1.42A5 5 0 0 1 7 11Z" fill="currentColor" />
        <path d="M12 19a8 8 0 0 1-8-8 1 1 0 1 1 2 0 6 6 0 0 0 10.54 3.96l1.43 1.43A7.94 7.94 0 0 1 13 20.93V23h-2v-2.07A8.01 8.01 0 0 1 12 19Z" fill="currentColor" />
      </g>
      <path
        d="M5 4.5 19 18.5"
        className={muted ? 'control-mute-slash control-mute-slash-visible' : 'control-mute-slash'}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function Controls({
  hasVideo,
  isPlaying,
  isMuted,
  canReplay,
  onPlay,
  onPause,
  onReplay,
  onToggleMute,
  onSkip,
}) {
  const primaryLabel = canReplay ? 'Replay' : (isPlaying ? 'Pause' : 'Play');
  const primaryAction = canReplay ? onReplay : (isPlaying ? onPause : onPlay);

  return (
    <div className="controls-row">
      <button
        className={`secondary-button control-mute${isMuted ? ' control-mute-active' : ''}`}
        onClick={onToggleMute}
        disabled={!hasVideo}
        aria-label={isMuted ? 'Unmute' : 'Mute'}
        title={isMuted ? 'Unmute' : 'Mute'}
      >
        <MuteIcon muted={isMuted} />
      </button>
      <button className="primary-button control-primary" onClick={primaryAction} disabled={!hasVideo}>
        {primaryLabel}
      </button>
      <button className="secondary-button" onClick={onSkip} disabled={!hasVideo}>
        Skip Next
      </button>
    </div>
  );
}
