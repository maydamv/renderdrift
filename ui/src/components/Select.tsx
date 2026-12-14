import React, { useState, useRef, useEffect } from 'react';

function Chevron() {
  return (
    <svg className="custom-select-chevron" width="12" height="12" viewBox="0 0 24 24"
         fill="none" stroke="currentColor" strokeWidth="2.5"
         strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

function useClickOutside(ref, handler, active) {
  useEffect(() => {
    if (!active) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) handler(); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [ref, handler, active]);
}

export function Select({ value, onChange, options, className = '', placeholder = 'Select…', disabled = false, size = 'md' }) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const rootRef = useRef(null);
  const listRef = useRef(null);

  const current = options.find(o => o.value === value);
  useClickOutside(rootRef, () => setOpen(false), open);

  useEffect(() => {
    if (!open) return;
    const idx = options.findIndex(o => o.value === value);
    setHighlight(idx >= 0 ? idx : 0);
  }, [open, options, value]);

  useEffect(() => {
    if (!open || highlight < 0 || !listRef.current) return;
    const el = listRef.current.children[highlight];
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, highlight]);

  const choose = (v) => { onChange(v); setOpen(false); };

  const onKey = (e) => {
    if (disabled) return;
    if (!open) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(i => Math.min(options.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(i => Math.max(0, i - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setHighlight(0); }
    else if (e.key === 'End') { e.preventDefault(); setHighlight(options.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (highlight >= 0) choose(options[highlight].value); }
    else if (e.key === 'Tab') { setOpen(false); }
  };

  return (
    <div ref={rootRef}
         className={`custom-select size-${size} ${open ? 'open' : ''} ${disabled ? 'disabled' : ''} ${className}`}>
      <button type="button"
              className="custom-select-trigger"
              aria-haspopup="listbox"
              aria-expanded={open}
              disabled={disabled}
              onClick={() => !disabled && setOpen(o => !o)}
              onKeyDown={onKey}>
        <span className={current ? 'custom-select-value' : 'custom-select-placeholder'}>
          {current ? current.label : placeholder}
        </span>
        <Chevron />
      </button>
      {open && (
        <ul ref={listRef} className="custom-select-panel" role="listbox" tabIndex={-1}>
          {options.map((o, i) => (
            <li key={o.value}
                role="option"
                aria-selected={o.value === value}
                className={`custom-select-option${o.value === value ? ' selected' : ''}${i === highlight ? ' highlighted' : ''}`}
                onMouseEnter={() => setHighlight(i)}
                onMouseDown={(e) => { e.preventDefault(); choose(o.value); }}>
              <span className="custom-select-option-label">{o.label}</span>
              {o.meta != null && <span className="custom-select-option-meta">{o.meta}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

