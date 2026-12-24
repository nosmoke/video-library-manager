/** The last choices on each page, such as its sort. Each device remembers its own. */
import type { Route } from "./route.ts";

const KEY = "vlm.pageChoices";

/** The parts of the address that are remembered. Those of one choice belong together. */
const CHOICES = { sort: ["sort", "reverse"], view: ["view"] };

type Choice = keyof typeof CHOICES;

/** By page, each choice as a piece of an address: `{ movies: { sort: "sort=year" } }`. */
type Saved = Record<string, Partial<Record<Choice, string>>>;

function read(): Saved {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return typeof saved === "object" && saved !== null ? (saved as Saved) : {};
  } catch {
    return {};
  }
}

/** Saves a choice that the user just made on a page. `query` has to name it, even if it is the default. */
export function remember(page: string, query: URLSearchParams, choice: Choice): void {
  const chosen = new URLSearchParams();
  for (const name of CHOICES[choice])
    for (const value of query.getAll(name)) chosen.append(name, value);
  const saved = read();
  saved[page] = { ...saved[page], [choice]: chosen.toString() };
  localStorage.setItem(KEY, JSON.stringify(saved));
}

/** The same route with the remembered choices that its address leaves open. */
export function recall(route: Route): Route {
  const saved = read()[route.page];
  if (!saved) return route;
  const query = new URLSearchParams(route.query);
  for (const [choice, names] of Object.entries(CHOICES)) {
    if (names.some((name) => query.has(name))) continue;
    for (const [name, value] of new URLSearchParams(saved[choice as Choice]))
      query.append(name, value);
  }
  return { ...route, query };
}
