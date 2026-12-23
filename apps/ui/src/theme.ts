/** Light, dark, or the same as the system. Each device remembers its own choice. */
import { useSyncExternalStore } from "react";
import { can, native } from "./platform.ts";

export const THEMES = { system: "Same as the system", light: "Light", dark: "Dark" } as const;
export type Theme = keyof typeof THEMES;

/** public/theme.js reads this too. */
const KEY = "vlm.theme";
const listeners = new Set<() => void>();
const systemIsLight = window.matchMedia("(prefers-color-scheme: light)");

export function getTheme(): Theme {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

/** What is on screen now. */
function shownTheme(): "light" | "dark" {
  const theme = getTheme();
  return theme === "system" ? (systemIsLight.matches ? "light" : "dark") : theme;
}

/** A phone's browser colors its own bars like the page. */
export function colorBrowser(): void {
  const ground = getComputedStyle(document.documentElement).backgroundColor;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ground);
}

function apply(): void {
  const theme = getTheme();
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  colorBrowser();
  for (const listener of listeners) listener();
}

/** The title bar belongs to Windows, which has to be told. */
function colorWindow(): void {
  if (!can("window")) return;
  native
    .setTheme(getTheme())
    .catch((error: unknown) => console.warn("The title bar kept its colors", error));
}

export function setTheme(theme: Theme): void {
  localStorage.setItem(KEY, theme);
  apply();
  colorWindow();
}

export const toggleTheme = (): void => setTheme(shownTheme() === "light" ? "dark" : "light");

export function startTheme(): void {
  apply();
  if (getTheme() !== "system") colorWindow();
  systemIsLight.addEventListener("change", apply);
  // Another tab changed it.
  window.addEventListener("storage", (event) => {
    if (event.key === KEY) apply();
  });
}

export const useTheme = (): Theme =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getTheme);
