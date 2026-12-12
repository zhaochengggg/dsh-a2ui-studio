import React, { useState, useEffect, useRef } from 'react';

const storageKey = 'machine-panel-width';
const minWidth = 480,
  maxWidth = 960,
  defaultWidth = 760;
function clamp(value) {
  return Math.min(window.innerWidth, Math.max(minWidth, Math.min(maxWidth, value)));
}
function preferredWidth() {
  try {
    return Number(localStorage.getItem(storageKey)) || defaultWidth;
  } catch {
    return defaultWidth;
  }
}

// Save only intentional changes. A transient narrow viewport must not replace
// the user's desktop width, including when storage is unavailable.
export function usePanelWidth() {
  const [preferred, setPreferred] = useState(preferredWidth);
  const [viewport, setViewport] = useState(window.innerWidth);
  useEffect(() => {
    const update = () => setViewport(window.innerWidth);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const resize = (value) => {
    const next = clamp(value);
    setPreferred(next);
    try {
      localStorage.setItem(storageKey, String(next));
    } catch {}
  };
  const width = Math.min(viewport, clamp(preferred));
  return { width, resize, narrow: width < 720 };
}

export function PanelHandle({ width, resize }) {
  const drag = useRef(null);
  return (
    <div
      className="mm-resizer"
      role="separator"
      aria-label="调整计算机面板宽度"
      aria-orientation="vertical"
      aria-valuemin={clamp(minWidth)}
      aria-valuemax={clamp(maxWidth)}
      aria-valuenow={width}
      tabIndex={0}
      onKeyDown={(e) => {
        if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          resize(width + (e.key === 'ArrowLeft' ? 16 : -16));
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width };
      }}
      onPointerMove={(e) => {
        if (drag.current) resize(drag.current.width + drag.current.x - e.clientX);
      }}
      onPointerUp={(e) => {
        drag.current = null;
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    />
  );
}
