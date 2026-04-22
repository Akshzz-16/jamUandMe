import React, { useRef, useState } from 'react';

export default function Queue({ items, onReorder, onRemove }) {
  const [dropTargetId, setDropTargetId] = useState(null);
  const [draggedId, setDraggedId] = useState(null);
  const draggedIdRef = useRef(null);

  const moveItem = (sourceId, targetId) => {
    if (!sourceId || !targetId || sourceId === targetId) {
      return;
    }

    onReorder?.(sourceId, targetId);
  };

  const getQueueItemFromPoint = (touch) => {
    const target = document.elementFromPoint(touch.clientX, touch.clientY);
    return target?.closest?.('[data-queue-id]')?.dataset?.queueId || null;
  };

  return (
    <section className="card surface-section queue-panel">
      <div className="section-heading">
        <div>
          <p className="eyebrow">Coming Up</p>
          <h2>Queue</h2>
        </div>
        <span className="queue-count">{items.length} track{items.length === 1 ? '' : 's'}</span>
      </div>

      {items.length === 0 ? (
        <p className="muted-text">Queue is empty. Search for a song or paste a YouTube link.</p>
      ) : (
        <div className="queue-scroll">
          <ol className="queue-list">
            {items.map((item, index) => (
              <li
                key={item.id}
                data-queue-id={item.id}
                className={`queue-item${dropTargetId === item.id ? ' queue-item-target' : ''}${draggedId === item.id ? ' queue-item-dragging' : ''}`}
                draggable
                onDragStart={() => {
                  draggedIdRef.current = item.id;
                  setDraggedId(item.id);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (draggedIdRef.current && draggedIdRef.current !== item.id) {
                    setDropTargetId(item.id);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  moveItem(draggedIdRef.current, item.id);
                  draggedIdRef.current = null;
                  setDraggedId(null);
                  setDropTargetId(null);
                }}
                onDragEnd={() => {
                  draggedIdRef.current = null;
                  setDraggedId(null);
                  setDropTargetId(null);
                }}
                onTouchStart={() => {
                  draggedIdRef.current = item.id;
                  setDraggedId(item.id);
                  setDropTargetId(item.id);
                }}
                onTouchMove={(event) => {
                  const touch = event.touches[0];
                  const targetId = getQueueItemFromPoint(touch);
                  if (targetId && targetId !== draggedIdRef.current) {
                    setDropTargetId(targetId);
                  }
                }}
                onTouchEnd={() => {
                  moveItem(draggedIdRef.current, dropTargetId);
                  draggedIdRef.current = null;
                  setDraggedId(null);
                  setDropTargetId(null);
                }}
              >
                <button
                  type="button"
                  className="queue-drag-handle"
                  aria-label={`Drag ${item.title}`}
                >
                  <span />
                  <span />
                  <span />
                </button>
                <span className="queue-index">{index + 1}</span>
                <div className="queue-item-copy">
                  <p className="queue-item-title">{item.title}</p>
                  <p className="queue-item-meta">{item.artist || 'Unknown artist'}</p>
                  {item.addedBy ? <p className="queue-item-added-by">Added by {item.addedBy}</p> : null}
                </div>
                <button
                  type="button"
                  className="queue-remove-button"
                  aria-label={`Remove ${item.title}`}
                  onClick={() => onRemove?.(item.id)}
                >
                  ×
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}
