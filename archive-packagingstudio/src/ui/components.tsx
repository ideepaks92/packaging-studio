// Small shared UI pieces: icons, menus, number fields and segmented controls.
import type {ComponentChildren} from 'preact';
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import icons from 'virtual:icons';

/**
 * Modal dialog behaviour: focus moves into the dialog (to a [data-autofocus] element if there is
 * one), Tab stays inside it, Esc closes it before anything behind sees the key, and focus goes
 * back where it was afterwards.
 */
export function useDialog(ref: {current: HTMLElement | null}, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  // Layout effect: the keys are caught from the moment the dialog is on screen.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const focusable = () => [...(el?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])') ?? [])]
      .filter(x => x.offsetParent !== null);
    (el?.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0])?.focus({preventScroll: true});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab' || !el) return;
      const list = focusable();
      if (!list.length) return;
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (i === list.length - 1 || i < 0)) { e.preventDefault(); list[0].focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (before && document.contains(before)) before.focus({preventScroll: true});
    };
  }, []);
}

export function Icon({name, size = 16}: {name: string; size?: number}) {
  return <span class="ic" style={{width: size, height: size}} aria-hidden="true" dangerouslySetInnerHTML={{__html: icons[name] ?? ''}} />;
}

export function IconButton(props: {
  icon: string; label: string; onClick: () => void; active?: boolean; disabled?: boolean; shortcut?: string; class?: string;
}) {
  const title = props.shortcut ? `${props.label} (${props.shortcut})` : props.label;
  return (
    <button type="button" class={'icon-btn ' + (props.active ? 'is-active ' : '') + (props.class ?? '')} aria-label={props.label}
      title={title} aria-pressed={props.active === undefined ? undefined : props.active} disabled={props.disabled} onClick={props.onClick}>
      <Icon name={props.icon} />
    </button>
  );
}

// ---------- dropdown menu ----------
export interface MenuItem {
  label: string;
  icon?: string;
  hint?: string;
  onSelect: () => void;
  testId?: string;
  disabled?: boolean;
}

export function Menu({label, icon, items, align = 'left', primary, testId, up}: {
  label: string; icon?: string; items: (MenuItem | '-')[]; align?: 'left' | 'right'; primary?: boolean; testId?: string;
  /** Open above the button (for toolbars at the bottom of the screen). */
  up?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // Keyboard: the first item takes focus; arrows move, Esc closes and returns focus to the button.
    ref.current?.querySelector<HTMLButtonElement>('.menu-item:not([disabled])')?.focus();
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [open]);
  return (
    <div class="menu" ref={ref}>
      <button type="button" class={'btn' + (primary ? ' btn-primary' : '')} aria-haspopup="menu" aria-expanded={open}
        data-testid={testId} onClick={() => setOpen(!open)}>
        {icon && <Icon name={icon} />}<span>{label}</span><Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <div class={'menu-pop menu-' + align + (up ? ' menu-up' : '')} role="menu" aria-label={label}
          onKeyDown={e => {
            const list = [...(ref.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not([disabled])') ?? [])];
            const i = list.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              e.stopPropagation();
              list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
            } else if (e.key === 'Home' || e.key === 'End') {
              e.preventDefault();
              e.stopPropagation();
              (e.key === 'Home' ? list[0] : list.at(-1))?.focus();
            } else if (e.key === 'Tab') {
              setOpen(false);
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              setOpen(false);
              ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
            }
          }}>
          {items.map((it, i) => it === '-' ? <div key={i} class="menu-sep" role="separator" /> : (
            <button key={it.label} type="button" role="menuitem" class="menu-item" data-testid={it.testId} disabled={it.disabled}
              onClick={() => { setOpen(false); it.onSelect(); }}>
              {it.icon && <Icon name={it.icon} />}<span class="menu-label">{it.label}</span>
              {it.hint && <span class="menu-hint">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- arithmetic for number fields ("120-2*3") ----------
export function evaluate(src: string): number | null {
  const s = src.replace(/\s+/g, '').replace(/,/g, '.');
  if (!s || !/^[0-9+\-*/().]+$/.test(s)) return null;
  let i = 0;
  const num = (): number => {
    if (s[i] === '(') {
      i++;
      const v = expr();
      if (s[i] !== ')') throw new Error('paren');
      i++;
      return v;
    }
    if (s[i] === '-') { i++; return -num(); }
    if (s[i] === '+') { i++; return num(); }
    const m = /^\d*\.?\d+(?:e[+-]?\d+)?|^\d+\./.exec(s.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const term = (): number => {
    let v = num();
    while (s[i] === '*' || s[i] === '/') {
      const op = s[i++];
      const r = num();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++];
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  try {
    const v = expr();
    return i === s.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export const fmt = (v: number, places = 2) => {
  const r = Math.round(v * 10 ** places) / 10 ** places;
  return (Object.is(r, -0) ? 0 : r).toString();
};

export function NumberField({label, value, unit = 'mm', step = 1, min, max, onChange, testId, compact}: {
  label: string; value: number; unit?: string; step?: number; min?: number; max?: number;
  onChange: (v: number, live: boolean) => void; testId?: string; compact?: boolean;
}) {
  const [text, setText] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
  const [bad, setBad] = useState(false);
  useEffect(() => { if (!focused) setText(fmt(value)); }, [value, focused]);
  const clamp = (v: number) => Math.min(max ?? Infinity, min !== undefined ? Math.max(min, v) : v);
  const apply = (live: boolean) => {
    const v = evaluate(text);
    if (v === null) { setBad(true); return; }
    setBad(false);
    const c = clamp(v);
    if (Math.abs(c - value) > 1e-9) onChange(Math.round(c * 1000) / 1000, live);
    if (!live) setText(fmt(c));
  };
  return (
    <label class={'field' + (compact ? ' field-compact' : '') + (bad ? ' is-bad' : '')}>
      <span class="field-label">{label}</span>
      <span class="field-box">
        <input type="text" inputMode="decimal" value={text} data-testid={testId} aria-invalid={bad}
          onFocus={e => { setFocused(true); (e.target as HTMLInputElement).select(); }}
          onBlur={() => { setFocused(false); apply(false); }}
          onInput={e => {
            const t = (e.target as HTMLInputElement).value;
            setText(t);
            const v = evaluate(t);
            setBad(v === null && t.trim() !== '');
            if (v !== null && /^-?\d*\.?\d+$/.test(t.trim())) onChange(clamp(v), true);
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') { apply(false); (e.target as HTMLInputElement).blur(); }
            if (e.key === 'Escape') { setText(fmt(value)); setBad(false); (e.target as HTMLInputElement).blur(); }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const k = (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * step * (e.key === 'ArrowUp' ? 1 : -1);
              const next = clamp(Math.round(((evaluate(text) ?? value) + k) * 1000) / 1000);
              setText(fmt(next));
              onChange(next, true);
            }
          }} />
        {unit && <span class="field-unit">{unit}</span>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({value, options, onChange, label}: {
  value: T; options: {value: T; label: string}[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div class="segmented" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value}
          class={o.value === value ? 'is-on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Section({title, children, aside}: {title: string; children: ComponentChildren; aside?: ComponentChildren}) {
  return (
    <section class="section">
      <div class="section-head"><h3>{title}</h3>{aside}</div>
      {children}
    </section>
  );
}
