/** The list of shortcuts behind "?", and the settings to change them. */
import { useEffect, useMemo, useState } from "react";
import { GROUPS, keysOf, setCustomKeys, useRegisteredActions } from "./actions.ts";
import { Dialog } from "./dialog.tsx";
import { Keys } from "./keys-view.tsx";
import { keyNames } from "./keys.ts";
import { href } from "./route.ts";

/** Every action that has or had keys, by group. */
function useShortcuts() {
  const { actions, customKeys } = useRegisteredActions();
  return useMemo(() => {
    const all = actions
      .filter((action) => action.keys?.length || customKeys[action.id])
      .map((action) => ({ action, keys: keysOf(action, customKeys) }));
    return {
      all,
      customKeys,
      groups: GROUPS.map((group) => ({
        group,
        shortcuts: all.filter(({ action }) => action.group === group),
      })).filter(({ shortcuts }) => shortcuts.length > 0),
    };
  }, [actions, customKeys]);
}

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const { groups } = useShortcuts();
  return (
    <Dialog label="Keyboard shortcuts" className="help" onClose={onClose}>
      <header className="page-header">
        <h2>Keyboard shortcuts</h2>
        <button onClick={onClose}>Close</button>
      </header>
      <div className="help-groups">
        <section>
          <h3>Move around</h3>
          <dl>
            <div>
              <dt>Between posters</dt>
              <dd>
                {["arrowleft", "arrowright", "arrowup", "arrowdown"].map((key) => (
                  <Keys key={key} keys={key} />
                ))}
              </dd>
            </div>
            <div>
              <dt>First or last poster</dt>
              <dd>
                <Keys keys="home" /> <Keys keys="end" />
              </dd>
            </div>
            <div>
              <dt>Open</dt>
              <dd>
                <Keys keys="enter" />
              </dd>
            </div>
          </dl>
        </section>
        {groups.map(({ group, shortcuts }) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {shortcuts
                .filter(({ action }) => !action.silent)
                .map(({ action, keys }) => (
                  <div key={action.id}>
                    <dt>{action.label}</dt>
                    <dd>{keys.length > 0 ? keys.map((k) => <Keys key={k} keys={k} />) : "None"}</dd>
                  </div>
                ))}
            </dl>
          </section>
        ))}
      </div>
      <p>
        <a href={href("settings")} onClick={onClose}>
          Change shortcuts in Settings
        </a>
      </p>
    </Dialog>
  );
}

export function ShortcutSettings() {
  const { all, customKeys, groups } = useShortcuts();
  const [changing, setChanging] = useState<string | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (changing === null) return;
    const others = all.filter(({ action }) => action.id !== changing);
    const onKeyDown = (event: KeyboardEvent) => {
      const [name] = keyNames(event);
      if (!name) return; // only Ctrl or Shift so far
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (name === "escape" || name === "tab") {
        setChanging(null);
        setMessage("");
        return;
      }
      const startsPair = (key: string) =>
        others.some(({ keys }) => keys.some((each) => each.startsWith(`${key} `)));
      if (first === null && startsPair(name)) {
        setFirst(name);
        return;
      }
      const wanted = first === null ? name : `${first} ${name}`;
      setFirst(null);
      const taken = others.find(({ keys }) => keys.includes(wanted));
      if (taken) {
        setMessage(`Those keys are already used for “${taken.action.label}”. Try others.`);
        return;
      }
      setCustomKeys(changing, [wanted]);
      setChanging(null);
      setMessage("Saved on this device.");
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [changing, first, all]);

  const start = (id: string) => {
    setChanging(id);
    setFirst(null);
    setMessage("");
  };

  return (
    <section className="shortcut-settings">
      <h2>Keyboard shortcuts</h2>
      <p>Your changes apply to this device.</p>
      <p role="status">{message}</p>
      {groups.map(({ group, shortcuts }) => (
        <section key={group}>
          <h3>{group}</h3>
          <ul>
            {shortcuts.map(({ action, keys }) => (
              <li key={action.id}>
                <span>{action.label}</span>
                {changing === action.id ? (
                  <span className="more">
                    {first === null ? (
                      "Press the new keys, or Esc to cancel"
                    ) : (
                      <>
                        <Keys keys={first} /> then…
                      </>
                    )}
                  </span>
                ) : (
                  <span className="more">
                    {keys.length > 0 ? keys.map((k) => <Keys key={k} keys={k} />) : "None"}
                  </span>
                )}
                <button
                  aria-label={`Change the keys for “${action.label}”`}
                  onClick={() => start(action.id)}
                >
                  Change
                </button>
                {customKeys[action.id] && (
                  <button
                    aria-label={`Reset the keys for “${action.label}”`}
                    onClick={() => {
                      const original = action.keys ?? [];
                      const taken = all.find(
                        (other) =>
                          other.action.id !== action.id &&
                          other.keys.some((key) => original.includes(key)),
                      );
                      if (taken)
                        setMessage(`Its original keys are now used for “${taken.action.label}”.`);
                      else {
                        setCustomKeys(action.id, null);
                        setMessage("The original keys are back.");
                      }
                    }}
                  >
                    Reset
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
