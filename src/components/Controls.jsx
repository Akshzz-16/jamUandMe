import React from 'react';

export default function Controls({ hasVideo, isPlaying, onPlay, onPause, onSkip }) {
  return (
    <div className="controls-row">
      <button className="primary-button control-primary" onClick={isPlaying ? onPause : onPlay} disabled={!hasVideo}>
        {isPlaying ? 'Pause' : 'Play'}
      </button>
      <button className="secondary-button" onClick={onSkip} disabled={!hasVideo}>
        Skip Next
      </button>
    </div>
  );
}
