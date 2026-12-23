/**
 * The address after "#": `#/movies?genre=Drama` or `#/title/abc`. Everything
 * that decides what a page shows is in it, so that Back always works.
 */
import { useMemo, useSyncExternalStore } from "react";

export interface Route {
  page: string;
  /** The part after the page name, such as a title's ID. */
  id: string | null;
  query: URLSearchParams;
}

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#?\/?/, "").split(/\?(.*)/s);
  const [page = "", id] = path.split("/");
  return { page, id: id ? decode(id) : null, query: new URLSearchParams(query) };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text; // typed by hand
  }
}

export function href(page: string, id?: string | null, query?: URLSearchParams): string {
  const search = query?.toString();
  return `#/${page}${id ? `/${encodeURIComponent(id)}` : ""}${search ? `?${search}` : ""}`;
}

/** Kept by the browser for every step in its history. */
interface Step {
  key: string;
  /** Steps back to where the app was opened. */
  depth: number;
}

let lastDepth = -1;

/** The current step. It has the same key again after going back to it. */
export function currentStep(): Step {
  let step = window.history.state as Step | null;
  if (typeof step?.key !== "string") {
    step = { key: crypto.randomUUID(), depth: lastDepth + 1 };
    window.history.replaceState(step, "");
  }
  lastDepth = step.depth;
  return step;
}

const listeners = new Set<() => void>();
const notify = () => {
  currentStep();
  listeners.forEach((listener) => listener());
};

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener("hashchange", notify);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("hashchange", notify);
  };
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return useMemo(() => parseRoute(hash), [hash]);
}

export function go(address: string): void {
  window.location.hash = address;
}

/** Changes the address without a new step for Back, for filters and typing. */
export function replace(address: string): void {
  window.history.replaceState(window.history.state, "", address);
  notify();
}

/** Back within the app, and never out of it. */
export function goBack(): void {
  if (currentStep().depth > 0) window.history.back();
  else go(href("home"));
}
