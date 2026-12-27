/**
 * Everything the app can do on command. A component registers its actions with
 * useActions, and they then work by key, in the command box and in the list of
 * shortcuts, for as long as that component is on screen.
 *
 * Register an action that has keys from App, or from something else that is
 * always there, so that its keys can be seen and changed from every page.
 */
import { parseTargetKey, type Capability, type ItemTarget } from "@vlm/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { keyNames, matchKeys, shownKeys } from "./keys.ts";
import { can } from "./platform.ts";

/** In the order they are listed. */
export const GROUPS = ["Title", "Find", "Go to", "App"] as const;

interface ActionBase {
  /** Permanent, because the user's own keys are saved under it. */
  id: string;
  label: string;
  group: (typeof GROUPS)[number];
  /** See keys.ts for how to write them. */
  keys?: string[];
  /** Left out entirely where this ability is missing. */
  needs?: Capability;
  /** False while there is nothing to do. The list of shortcuts still shows it. */
  available?: boolean;
  /**
   * Its page is hidden in this profile. The keys stay its own but do nothing, and only the Settings
   * still list it.
   */
  silent?: boolean;
  /** Its keys also work while a dialog is open. */
  inDialogs?: boolean;
}

export type Action =
  | (ActionBase & { onItem?: false; run: () => void })
  /** Acts on the open title or the poster in focus, and is left out without one. */
  | (ActionBase & { onItem: true; run: (target: ItemTarget) => void });

const STORAGE_KEY = "vlm.shortcuts";

function readCustomKeys(): Record<string, string[]> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(
        ([, keys]) => Array.isArray(keys) && keys.every((key) => typeof key === "string"),
      ),
    );
  } catch {
    return {};
  }
}

interface Registered {
  actions: readonly Action[];
  /** Keys the user chose on this device, by action ID. */
  customKeys: Readonly<Record<string, string[]>>;
}

const registrations: (readonly Action[])[] = [];
let registered: Registered = { actions: [], customKeys: readCustomKeys() };
const listeners = new Set<() => void>();

function publish(customKeys = registered.customKeys): void {
  const byId = new Map(registrations.flat().map((action) => [action.id, action]));
  registered = {
    actions: [...byId.values()].filter((action) => !action.needs || can(action.needs)),
    customKeys,
  };
  listeners.forEach((listener) => listener());
}

export function useActions(actions: Action[]): void {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  // Functions change on every render, but only a visible change needs registering.
  const visible = JSON.stringify(actions);
  useEffect(() => {
    const stable = latest.current.map((action): Action => {
      const find = () => latest.current.find((other) => other.id === action.id);
      return action.onItem
        ? {
            ...action,
            run: (target: ItemTarget) => {
              const current = find();
              if (current?.onItem) current.run(target);
            },
          }
        : {
            ...action,
            run: () => {
              const current = find();
              if (current && !current.onItem) current.run();
            },
          };
    });
    registrations.push(stable);
    publish();
    return () => {
      registrations.splice(registrations.indexOf(stable), 1);
      publish();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [visible]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useRegisteredActions = (): Registered =>
  useSyncExternalStore(subscribe, () => registered);

export const keysOf = (action: Action, customKeys: Registered["customKeys"]): string[] =>
  customKeys[action.id] ?? action.keys ?? [];

/** The keys of an action as text for a tooltip, such as " (Shift+P)", or "" when it has none. */
export function useKeyHint(actionId: string): string {
  const { actions, customKeys } = useRegisteredActions();
  const action = actions.find(({ id }) => id === actionId);
  const [keys] = action ? keysOf(action, customKeys) : [];
  if (!keys) return "";
  const presses = shownKeys(keys).map((press) => press.join("+"));
  return ` (${presses.join(" then ")})`;
}

/** Null gives the action its original keys back. */
export function setCustomKeys(actionId: string, keys: string[] | null): void {
  const { [actionId]: _, ...others } = registered.customKeys;
  const customKeys = keys ? { ...others, [actionId]: keys } : others;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(customKeys));
  publish(customKeys);
}

let openItem: ItemTarget | null = null;

/** Declares which title or file the current page is about, or null for none. */
export function useOpenItem(target: ItemTarget | null): void {
  const { type = null, id = null } = target ?? {};
  useEffect(() => {
    openItem = type && id ? { type, id } : null;
    return () => {
      openItem = null;
    };
  }, [type, id]);
}

/** What an action applies to: an element with `data-target` in focus, or the open page. */
export function currentItem(): ItemTarget | null {
  const key = document.activeElement?.closest<HTMLElement>("[data-target]")?.dataset.target;
  return (key ? parseTargetKey(key) : null) ?? openItem;
}

/** Returns false if there was nothing to act on. */
export function runAction(action: Action, target = currentItem()): boolean {
  if (!action.onItem) action.run();
  else if (target) action.run(target);
  else return false;
  return true;
}

export function isTyping(element: Element | null): boolean {
  if (element instanceof HTMLInputElement)
    return !["checkbox", "radio", "button", "range"].includes(element.type);
  return (
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  );
}

/** Time to press the second key of a pair such as G then M. */
const PAIR_MS = 1500;

/** Listens for shortcuts. Used once, by App. */
export function useShortcutKeys(): void {
  useEffect(() => {
    let first: { name: string; at: number } | null = null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      // An open dialog has its own keys.
      const inDialog = document.querySelector("dialog:modal") !== null;
      const names = keyNames(event);
      if (names.length === 0) return;
      const plain = !/^(ctrl|alt)\+|^(shift\+)?f\d+$/.test(names[0]!);
      if (plain && isTyping(document.activeElement)) return;

      const bindings = new Map<string, Action>();
      for (const action of registered.actions.filter(
        ({ available, silent, inDialogs }) =>
          (available !== false || silent) && (!inDialog || inDialogs),
      ))
        for (const keys of keysOf(action, registered.customKeys)) bindings.set(keys, action);

      const waiting = first && event.timeStamp - first.at < PAIR_MS ? first.name : null;
      first = null;
      const match = matchKeys(names, waiting, bindings);
      if (!match) return;
      if ("waiting" in match) first = { name: match.waiting, at: event.timeStamp };
      else if (!match.found.silent && !runAction(match.found)) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

/**
 * In its own window, the app has nothing to print or save, and no menu of the browser that shows
 * it. Used once, by App, after useShortcutKeys: someone may have given these keys to an action.
 */
export function useNoBrowserMenus(): void {
  useEffect(() => {
    if (!can("window")) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (keyNames(event).some((name) => /^ctrl\+(shift\+)?[ps]$/.test(name)))
        event.preventDefault();
    };
    const onContextMenu = (event: Event) => event.preventDefault();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("contextmenu", onContextMenu);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("contextmenu", onContextMenu);
    };
  }, []);
}
