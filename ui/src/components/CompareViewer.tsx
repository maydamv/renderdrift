import React, { useCallback, useRef, useState } from 'react';
import { toImageUrl } from '../utils';

export type CompareMode = 'side' | 'slider' | 'overlay';

export const COMPARE_MODES: { value: CompareMode; label: string }[] = [
  { value: 'side', label: 'Side by side' },
  { value: 'slider', label: 'Slider' },
  { value: 'overlay', label: 'Diff overlay' },
];

interface Props {
  baselinePath: string | null;
  currentPath: string | null;
  diffPath: string | null;
  mode: CompareMode;
}

/**
 * Baseline vs current viewer for one page result. "Slider" and "Diff
 * overlay" stack both screenshots in the same grid cell so pixels line up
 * exactly; they need both images, otherwise we fall back to side by side.
 */
export function CompareViewer({ baselinePath, currentPath, diffPath, mode }: Props) {
  const baseline = toImageUrl(baselinePath);
  const current = toImageUrl(currentPath);
  const diff = toImageUrl(diffPath);
  const canStack = Boolean(baseline && current);

  if (mode === 'slider' && canStack) {
    return <SliderCompare baseline={baseline!} current={current!} />;
  }
  if (mode === 'overlay' && canStack && diff) {
    return <OverlayCompare current={current!} diff={diff} />;
  }

  return (
    <div className="screenshots">
      <Column title="Baseline" src={baseline} alt="baseline" empty="No baseline" />
      <Column title="Current" src={current} alt="current" empty="No screenshot" />
      <Column title="Diff" src={diff} alt="diff" empty="No diff" />
    </div>
  );
}

function Column({ title, src, alt, empty }) {
  return (
    <div className="screenshot-col">
      <h4>{title}</h4>
      {src ? <img src={src} loading="lazy" alt={alt} /> : <div className="no-image">{empty}</div>}
    </div>
  );
}

function SliderCompare({ baseline, current }: { baseline: string; current: string }) {
  const [pos, setPos] = useState(50);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const moveTo = useCallback((clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.min(100, Math.max(0, pct)));
  }, []);

  return (
    <div className="compare">
      <div className="compare-legend">
        <span>&larr; Baseline</span>
        <span className="compare-legend-hint">Drag the handle or use &larr; &rarr;</span>
        <span>Current &rarr;</span>
      </div>
      <div className="compare-scroll">
        <div
          ref={stageRef}
          className="compare-stage compare-stage--slider"
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            moveTo(e.clientX);
          }}
          onPointerMove={(e) => { if (dragging.current) moveTo(e.clientX); }}
          onPointerUp={() => { dragging.current = false; }}
          onPointerCancel={() => { dragging.current = false; }}
        >
          <img src={current} alt="current" draggable={false} />
          <img
            src={baseline}
            alt="baseline"
            draggable={false}
            style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
          />
          <div
            className="compare-handle"
            style={{ left: `${pos}%` }}
            role="slider"
            tabIndex={0}
            aria-label="Baseline / current split"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pos)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); setPos((p) => Math.max(0, p - 2)); }
              if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); setPos((p) => Math.min(100, p + 2)); }
            }}
          >
            <span className="compare-handle-grip" />
          </div>
        </div>
      </div>
    </div>
  );
}

function OverlayCompare({ current, diff }: { current: string; diff: string }) {
  const [opacity, setOpacity] = useState(70);

  return (
    <div className="compare">
      <div className="compare-legend">
        <span>Current</span>
        <label className="compare-opacity">
          Diff opacity
          <input
            type="range"
            min={0}
            max={100}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
          <span className="compare-opacity-val">{opacity}%</span>
        </label>
        <span>Changed pixels in red</span>
      </div>
      <div className="compare-scroll">
        <div className="compare-stage">
          <img src={current} alt="current" draggable={false} />
          <img src={diff} alt="diff" draggable={false} style={{ opacity: opacity / 100 }} />
        </div>
      </div>
    </div>
  );
}
