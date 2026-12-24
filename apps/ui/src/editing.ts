/**
 * Whether editing is on. It is off when the app starts, and the PIN turns it on, for this window
 * only. Pages that manage the library are hidden without it, and a title keeps only a small button.
 */
import { editingPinSchema, sharedSettingsSchema, type EditingPin } from "@vlm/core";
import { useEffect, useSyncExternalStore } from "react";
import { runTransaction } from "./metered.ts";
import { settingsOf, type Store } from "./shared-settings.ts";

/** Kept when the page loads again, and gone when the window is closed. */
const KEY = "vlm.editing";
/** Without a key, a click or a touch for this long, editing goes off. */
export const IDLE_MS = 30 * 60_000;

export type Asked = {
  /** `choose` is for another PIN, by someone who has turned on editing. */
  why: "edit" | "choose";
  run: () => void;
} | null;

let isOn = sessionStorage.getItem(KEY) !== null;
let asked: Asked = null;
const listeners = new Set<() => void>();
const publish = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const isEditing = (): boolean => isOn;
export const useEditing = (): boolean => useSyncExternalStore(subscribe, isEditing);
export const useAsked = (): Asked => useSyncExternalStore(subscribe, () => asked);

export function startEditing(): void {
  isOn = true;
  sessionStorage.setItem(KEY, "on");
  publish();
}

export function stopEditing(): void {
  isOn = false;
  asked = null;
  sessionStorage.removeItem(KEY);
  publish();
}

/** Does something that changes the library, after the PIN if editing is off. */
export function whenEditing(run: () => void): void {
  if (isOn) run();
  else ask({ why: "edit", run });
}

export function ask(next: Asked): void {
  asked = next;
  publish();
}

/** Turns editing off when nobody has used the app for a while. Used once, by App. */
export function useEditingEnds(): void {
  const editing = useEditing();
  useEffect(() => {
    if (!editing) return;
    let last = Date.now();
    const used = () => (last = Date.now());
    const events = ["keydown", "pointerdown", "wheel", "touchmove"] as const;
    for (const event of events)
      window.addEventListener(event, used, { capture: true, passive: true });
    const timer = setInterval(() => {
      // What is being typed in a dialog is not thrown away.
      if (Date.now() - last >= IDLE_MS && !document.querySelector("dialog:modal")) stopEditing();
    }, 60_000);
    return () => {
      clearInterval(timer);
      for (const event of events) window.removeEventListener(event, used, { capture: true });
    };
  }, [editing]);
}

export const isPin = (text: string): boolean => /^\d{4,8}$/.test(text);

const ROUNDS = 200_000;
const toHex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

async function hashOf(pin: string, salt: string, rounds: number): Promise<string> {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", text.encode(pin), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: rounds },
    key,
    256,
  );
  return toHex(new Uint8Array(bits));
}

export async function hashPin(pin: string): Promise<EditingPin> {
  const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
  return editingPinSchema.parse({ salt, hash: await hashOf(pin, salt, ROUNDS), rounds: ROUNDS });
}

export const matchesPin = async (pin: string, saved: EditingPin): Promise<boolean> =>
  (await hashOf(pin, saved.salt, saved.rounds)) === saved.hash;

/**
 * Saves a PIN. The first one is refused, with false, when there is one already: this device may not
 * have heard of it yet. It needs a connection for the same reason.
 */
export async function savePin(store: Store, pin: string, isFirst: boolean): Promise<boolean> {
  const editingPin = await hashPin(pin);
  return runTransaction(store.db, async (transaction) => {
    const record = settingsOf(store);
    if (isFirst) {
      const now = sharedSettingsSchema.safeParse((await transaction.get(record)).data() ?? {});
      if (now.data?.editingPin) return false;
    }
    transaction.set(record, { editingPin }, { merge: true });
    return true;
  });
}
