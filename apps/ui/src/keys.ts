/**
 * Names of keys, as stored in shortcuts: "w", "shift+w", "?", "ctrl+k", "f5", "escape", or
 * two keys pressed one after the other, "g m".
 */
type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

const MODIFIERS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"]);

/**
 * The names a key press can match, best first. The second is where the key is
 * on a US keyboard, so that shortcuts also work in a Hebrew layout, where the
 * M key types "צ". A letter with Shift also matches its shortcut without, unless
 * it has one of its own.
 */
export function keyNames(event: KeyPress): string[] {
  if (MODIFIERS.has(event.key) || event.key === "Dead" || event.key === "Unidentified") return [];
  // Ctrl and Alt together are how Windows reports AltGr, which types characters.
  const typesText = event.ctrlKey && event.altKey;
  const prefix = typesText
    ? ""
    : `${event.ctrlKey || event.metaKey ? "ctrl+" : ""}${event.altKey ? "alt+" : ""}`;

  if (event.key.length > 1) {
    return [`${prefix}${event.shiftKey ? "shift+" : ""}${event.key.toLowerCase()}`];
  }
  const names = [event.key === " " ? "space" : event.key.toLowerCase()];
  if (!/^[a-z]$/i.test(event.key)) {
    const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
    if (letter) names.unshift(letter.toLowerCase());
    else if (event.code === "Slash") names.push(event.shiftKey ? "?" : "/");
  }
  const withShift =
    event.shiftKey && prefix === "" && !typesText
      ? names.filter((name) => /^[a-z]$/.test(name)).map((name) => `shift+${name}`)
      : [];
  return [...withShift, ...names.map((name) => prefix + name)];
}

const SHOWN: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  escape: "Esc",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  space: "Space",
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The keys to draw: "ctrl+k" is [["Ctrl", "K"]], and "g m" is [["G"], ["M"]]. */
export function shownKeys(keys: string): string[][] {
  return keys.split(" ").map((press) =>
    press === "+"
      ? ["+"]
      : press
          .replace(/\+\+$/, "+plus")
          .split("+")
          .map((part) => (part === "plus" ? "+" : (SHOWN[part] ?? capital(part)))),
  );
}

export type Match<T> = { found: T } | { waiting: string } | null;

/** Finds what a key press means, given the first key of a pair, if any. */
export function matchKeys<T>(
  names: string[],
  first: string | null,
  bindings: ReadonlyMap<string, T>,
): Match<T> {
  if (first !== null) {
    for (const name of names) {
      const found = bindings.get(`${first} ${name}`);
      if (found !== undefined) return { found };
    }
  }
  for (const name of names) {
    for (const keys of bindings.keys()) if (keys.startsWith(`${name} `)) return { waiting: name };
    const found = bindings.get(name);
    if (found !== undefined) return { found };
  }
  return null;
}
