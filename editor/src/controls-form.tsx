/**
 * The game's controls in the inspector: whether it is played with the mouse and fingers, and which buttons a tap presses. Keys and gamepads are
 * listed, and edited as JSON.
 */
import type { Json } from '@retro32/commands';
import { DEFAULT_ACTIONS, keyLabel } from '@retro32/runtime';
import { isObject, JsonInput } from './schema-form.tsx';

interface ButtonJson {
  keys?: readonly string[];
  gamepad?: readonly string[];
  mouse?: readonly string[] | boolean;
  pointer?: boolean;
  axis?: unknown;
}

/** What presses a button: "Space or Z". */
const waysOf = (b: ButtonJson): string =>
  [...(b.keys ?? []).map(keyLabel), ...(Array.isArray(b.mouse) ? b.mouse : []).map((m) => `mouse ${m}`), ...(b.gamepad ?? []).map((g) => `gamepad ${g}`)].join(
    ', ',
  );

function Toggle(p: { id: string; on: boolean; label: string; onChange(on: boolean): void }) {
  return (
    <label class="switch" for={p.id}>
      <input id={p.id} type="checkbox" role="switch" aria-checked={p.on} checked={p.on} onChange={(e) => p.onChange(e.currentTarget.checked)} />
      <span>{p.label}</span>
    </label>
  );
}

export function ControlsInput({ id, value, onCommit }: { id: string; value: unknown; onCommit(next: Json): void }) {
  const input = isObject(value) ? value : {};
  // A project that says nothing about its buttons has the engine's usual ones; a change to one of them writes all of them down.
  const own = isObject(input.actions) ? (input.actions as Record<string, ButtonJson>) : undefined;
  const all: Readonly<Record<string, ButtonJson>> = own ?? DEFAULT_ACTIONS;
  const buttons = Object.entries(all).filter(([name, a]) => a.axis === undefined && name !== 'move' && name !== 'look');
  const setTap = (name: string, on: boolean): void => {
    const change = { [name]: { ...(own ? {} : all[name]), pointer: on ? true : null } };
    onCommit({ actions: { ...(own ? {} : all), ...change } as unknown as Json });
  };
  const setMouse = (on: boolean): void => {
    onCommit({ actions: { ...(own ? {} : all), look: { ...(own ? {} : all['look']), mouse: on ? true : null } } as unknown as Json });
  };
  return (
    <div class="fields controls">
      <Toggle id={`${id}-look`} on={all['look']?.mouse === true} label="The mouse looks around" onChange={setMouse} />
      <p class="help">
        For games in the third or first person. A click on the picture gives the mouse to the game, and Escape gives it back. On a phone, a finger that is drawn
        over the right half does the same. Scripts read it as the axis “look”.
      </p>
      <Toggle id={id} on={input.pointer === true} label="Played with the mouse and fingers" onChange={(on) => onCommit({ pointer: on ? true : null })} />
      <p class="help">
        Scripts can ask where the game is clicked or tapped, and what is there. Phones show no stick and buttons over the picture then, and also when a tap is
        one of the buttons below.
      </p>
      {buttons.length > 0 ? (
        <ul class="control-list" aria-label="Buttons">
          {buttons.map(([name, b]) => (
            <li key={name}>
              <span>
                <strong>{name}</strong> <span class="muted">{waysOf(b) || 'no key'}</span>
              </span>
              <Toggle id={`${id}-tap-${name}`} on={b.pointer === true} label={`A tap is ${name} too`} onChange={(on) => setTap(name, on)} />
            </li>
          ))}
        </ul>
      ) : null}
      <details>
        <summary>All controls as JSON</summary>
        <JsonInput id={`${id}-json`} value={value} onCommit={onCommit} />
      </details>
    </div>
  );
}
