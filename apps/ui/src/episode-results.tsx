/** The episodes that a search finds. Each leads to its place on the page of its series. */
import {
  searchEpisodes,
  searchable,
  seasonNumber,
  isNamed,
  type FoundEpisode,
  type Item,
} from "@vlm/core";
import { useMemo } from "react";
import { useCatalog } from "./catalog.ts";
import { useLibrary } from "./library-index.ts";
import { Poster } from "./poster.tsx";
import { TvdbCredit } from "./releases.tsx";
import { href, replace, type Route } from "./route.ts";
import { formatNumber } from "./text.ts";

/** How many are shown at first. Fewer when a title has the name, because that one is likely meant. */
const FEW = 6;
const FEWEST = 3;
/** More are of no use to anyone, and would make the page slow. */
const MOST = 200;

/** In the address, so that Back returns to the whole list. */
export const ALL_EPISODES = "episodes";

export function episodeHref({ item, season, episode, fileId }: FoundEpisode): string {
  const place: Record<string, string> =
    season === null || episode === null
      ? { file: fileId ?? "" }
      : { season: String(season), episode: String(episode) };
  return href("title", item.target.id, new URLSearchParams(place));
}

/** "Harbor · S2 E5" */
export function episodePlace({ item, season, episode }: FoundEpisode): string {
  const number =
    season === null || episode === null
      ? null
      : season === 0
        ? `Special ${episode}`
        : `S${seasonNumber(season)} E${episode}`;
  return [item.name, number].filter(Boolean).join(" · ");
}

export function EpisodeResults({ items, route }: { items: Item[]; route: Route }) {
  const catalog = useCatalog();
  const library = useLibrary();
  const typed = route.query.get("q") ?? "";
  const found = useMemo(() => searchEpisodes(catalog, typed, items), [catalog, typed, items]);
  const isTitle = useMemo(
    () => searchable(typed) !== "" && items.some((item) => isNamed(item, typed)),
    [items, typed],
  );
  if (found.length === 0) return null;
  const few = isTitle ? FEWEST : FEW;
  const shown = found.slice(0, route.query.has(ALL_EPISODES) ? MOST : few);
  const showAll = () => {
    const query = new URLSearchParams(route.query);
    query.set(ALL_EPISODES, "all");
    replace(href(route.page, null, query));
  };
  return (
    <section className={isTitle ? "episode-results" : "episode-results best"}>
      <h2>
        Episodes <small>{formatNumber(found.length)}</small>
      </h2>
      <ul>
        {shown.map((one) => (
          <li key={one.key}>
            <a href={episodeHref(one)}>
              <Poster item={one.item} />
              <span className="episode-words">
                <span className="card-name" dir="auto">
                  {one.name}
                </span>
                <span className="card-more" dir="auto">
                  {episodePlace(one)}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
      {shown.length < Math.min(found.length, MOST) && (
        <button onClick={showAll}>
          {found.length > MOST
            ? `Show the first ${MOST} episodes`
            : `Show all ${found.length} episodes`}
        </button>
      )}
      {shown.length === MOST && found.length > MOST && (
        <p className="hint">These are the first {MOST}. Type more of the name to find others.</p>
      )}
      {shown.some(({ item }) => typeof library.titles.get(item.target.id)?.tvdb === "string") && (
        <TvdbCredit />
      )}
      <h2>Titles</h2>
    </section>
  );
}
