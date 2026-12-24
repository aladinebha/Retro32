/** "Find or do": one field that finds whatever has a name and does whatever the menus can do. Arrow keys choose, Enter opens, Escape closes. */
import { useMemo, useRef, useState } from 'preact/hooks';
import { keysText } from './actions.ts';
import { useEscape, useModal } from './dialogs.tsx';
import type { Found, Group } from './finder.ts';
import { iconOfFound } from './found-icon.ts';
import { IconZoom } from './icons.tsx';

export interface PaletteProps {
  label: string;
  placeholder: string;
  /** What fits what is typed. */
  find(typed: string): readonly Group[];
  /** What the line at the bottom says. */
  foot?: readonly string[];
  /** Said when nothing fits. */
  none?: string;
  onOpen(found: Found): void;
  onClose(): void;
}

const FOOT = ['Arrow keys choose', 'Enter opens', 'Everything the menus can do is here, too'];
const NONE = 'Nothing found. Try the name of a thing, a word somebody says, or a verb such as “add”.';

export function Palette({ label, placeholder, find, foot = FOOT, none = NONE, onOpen, onClose }: PaletteProps) {
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useModal(dialog, input);
  useEscape(onClose);
  const groups = useMemo(() => find(typed), [typed, find]);
  const all = groups.flatMap((g) => g.entries);
  const now = Math.min(at, all.length - 1);
  const go = (i: number): void => {
    const next = (i + all.length) % Math.max(1, all.length);
    setAt(next);
    list.current?.querySelectorAll('[role=option]')[next]?.scrollIntoView({ block: 'nearest' });
  };
  const open = (found: Found | undefined): void => {
    if (!found) return;
    onClose();
    onOpen(found);
  };
  const id = (i: number): string => `found-${i}`;
  let n = -1;
  return (
    <div class="scrim top" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div class="palette" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}>
        <label class="palette-field">
          <IconZoom />
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label={label}
            aria-expanded={all.length > 0}
            aria-controls="found"
            aria-activedescendant={now >= 0 ? id(now) : undefined}
            autoComplete="off"
            spellcheck={false}
            placeholder={placeholder}
            value={typed}
            onInput={(e) => {
              setTyped(e.currentTarget.value);
              setAt(0);
              if (list.current) list.current.scrollTop = 0;
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') go(now + 1);
              else if (e.key === 'ArrowUp') go(now - 1);
              else if (e.key === 'Enter') open(all[now]);
              else return;
              e.preventDefault();
            }}
          />
          <button type="button" class="key" aria-label="Close" onClick={onClose}>
            Esc
          </button>
        </label>
        <div class="palette-list" id="found" role="listbox" aria-label="Found" ref={list}>
          {groups.map((g) => (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is no part of a list to choose from
            <div key={g.title} role="group" aria-label={g.title}>
              <div class="palette-group" aria-hidden="true">
                {g.title}
              </div>
              {g.entries.map((f) => {
                n++;
                const i = n;
                const Icon = iconOfFound(f);
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the field above has the keys of the list
                  // biome-ignore lint/a11y/useFocusableInteractive: the field above keeps the focus and names the chosen row
                  <div
                    key={f.key}
                    id={id(i)}
                    role="option"
                    aria-selected={i === now}
                    class="palette-row"
                    onPointerMove={() => i !== now && setAt(i)}
                    onClick={() => open(f)}
                  >
                    <Icon />
                    <span class="name">{f.name}</span>
                    <span class="note">{f.where}</span>
                    {f.keys ? <kbd>{keysText(f.keys)}</kbd> : null}
                  </div>
                );
              })}
            </div>
          ))}
          {all.length === 0 ? <p class="muted palette-none">{none}</p> : null}
        </div>
        <p class="palette-foot">
          {foot.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </p>
      </div>
    </div>
  );
}
