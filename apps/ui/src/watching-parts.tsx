/** The profile's marks and buttons, for posters, title pages and lists. */
import {
  FACETS,
  discFacet,
  targetKey,
  watchedAt,
  type EpisodeInfo,
  type Facet,
  type FilmSeries,
  type Gap,
  type Item,
  type ItemTarget,
} from "@vlm/core";
import { useMemo } from "react";
import { useCatalog } from "./catalog.ts";
import { useDiscs } from "./discs.ts";
import { ICONS } from "./icons.ts";
import { useLibrary } from "./library-index.ts";
import { WhoSeesThis } from "./limits.tsx";
import { can } from "./platform.ts";
import { Card } from "./poster.tsx";
import { Icon } from "./shell.tsx";
import { formatDay } from "./text.ts";
import {
  commands,
  continueWatching,
  episodeLabel,
  isWatched,
  itemName,
  nextOf,
  nextVideo,
  useWatching,
  type LibraryFile,
} from "./watching.ts";

export function useCommands() {
  const library = useLibrary();
  const watching = useWatching();
  return { library, watching, act: commands(library, watching) };
}

/** Small signs on a poster: watched, starred and on the wishlist. */
export function ItemMarks({ target }: { target: ItemTarget }) {
  const { library, watching } = useCommands();
  const item = watching.items.get(targetKey(target));
  const marks = [
    isWatched(library, watching.items, target) && (["Watched", ICONS.watched] as const),
    item?.favoriteAt != null && (["Favorite", ICONS.star] as const),
    item?.wishlistAt != null && (["On the wishlist", ICONS.wishlist] as const),
  ].filter((mark) => mark !== false);
  if (marks.length === 0) return null;
  return (
    <span className="marks">
      {marks.map(([label, icon]) => (
        <span key={label} role="img" aria-label={label} title={label}>
          <Icon path={icon} />
        </span>
      ))}
    </span>
  );
}

/** Shown when every movie of a film series is watched. */
export function FilmSeriesMark({ series }: { series: FilmSeries }) {
  const { library, watching } = useCommands();
  if (!series.movies.every(({ target }) => isWatched(library, watching.items, target))) return null;
  return (
    <span className="marks">
      <span role="img" aria-label="Watched" title="Watched">
        <Icon path={ICONS.watched} />
      </span>
    </span>
  );
}

/** The main buttons of a title or of a file without one. */
export function ItemActions({
  target,
  episodes,
}: {
  target: ItemTarget;
  /** The episode list of a series, where it is loaded anyway. */
  episodes?: readonly EpisodeInfo[] | undefined;
}) {
  const { library, watching, act } = useCommands();
  const { items, ready } = watching;
  const item = items.get(targetKey(target));
  const series = target.type === "title" && library.titles.get(target.id)?.kind === "series";
  const next = series ? nextOf(library, items, target, episodes) : null;
  const other = next?.state === "none" ? nextVideo(library, items, target) : null;
  const playLabel =
    next?.state === "play"
      ? `${next.started ? "Play next:" : "Play"} ${episodeLabel(next.episode)}`
      : other
        ? other.started
          ? "Play the next video"
          : "Play"
        : next === null
          ? "Play"
          : null;
  const toggles = [
    ["Watched", ICONS.watched, isWatched(library, items, target), act.toggleWatched],
    ["Favorite", ICONS.star, item?.favoriteAt != null, act.toggleFavorite],
    ["Wishlist", ICONS.wishlist, item?.wishlistAt != null, act.toggleWishlist],
  ] as const;
  return (
    <div className="item-actions">
      {can("play") && playLabel && (
        <button className="primary" disabled={!ready} onClick={() => act.playItem(target)}>
          <Icon path={ICONS.play} />
          {playLabel}
        </button>
      )}
      {toggles.map(([label, icon, on, toggle]) => (
        <button key={label} aria-pressed={on} disabled={!ready} onClick={() => toggle(target)}>
          <Icon path={icon} />
          {label}
        </button>
      ))}
      <WhoSeesThis target={target} name={itemName(library, target)} />
      {next && <NextNote next={next} />}
    </div>
  );
}

function NextNote({ next }: { next: ReturnType<typeof nextOf> }) {
  switch (next.state) {
    case "play":
      return next.gaps.length > 0 ? <p>{describeGaps(next.gaps)}</p> : null;
    case "not-in-library":
      return <p>Next is {episodeLabel(next.episode)}, which is not in your library.</p>;
    case "upcoming":
      return (
        <p>
          Next is {episodeLabel(next.episode)}
          {next.airDate ? `, expected on ${formatDay(next.airDate)}` : ", with no date yet"}.
        </p>
      );
    case "finished":
      return <p>You have watched everything up to the last episode.</p>;
    case "none":
      return null;
  }
}

export function describeGaps(gaps: readonly Gap[]): string {
  const names = gaps.map((gap) =>
    gap.episode === null
      ? `season ${gap.season}`
      : episodeLabel({ season: gap.season, episode: gap.episode }),
  );
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const list = new Intl.ListFormat("en").format(shown);
  return `Not in your library before that: ${list}.`;
}

/** Play and watched buttons for one file, such as an episode or a trailer. */
export function FileActions({ file, name }: { file: LibraryFile; name: string }) {
  const { watching, act } = useCommands();
  const watched = watchedAt(watching.items, file) !== null;
  return (
    <span className="file-actions">
      {can("play") && !file.missing && (
        <button
          aria-label={`Play ${name}`}
          title="Play"
          disabled={!watching.ready}
          onClick={() => void act.playFile(file)}
        >
          <Icon path={ICONS.play} />
        </button>
      )}
      <button
        aria-label={`Watched ${name}`}
        title="Watched"
        aria-pressed={watched}
        disabled={!watching.ready}
        onClick={() => act.setWatchedByHand(file, !watched)}
      >
        <Icon path={ICONS.watched} />
      </button>
    </span>
  );
}

/** The next episode of each series that was started. Nothing when there is none. */
export function ContinueWatching({ most = 24 }: { most?: number }) {
  const { library, watching, act } = useCommands();
  const { byKey } = useCatalog();
  const { items } = watching;
  const started = useMemo(() => continueWatching(library, items), [library, items]);
  const shown = started.flatMap(({ target, next }) => {
    const item = byKey.get(targetKey(target));
    return item ? [{ item, label: episodeLabel(next.episode) }] : [];
  });
  if (shown.length === 0) return null;
  return (
    <section className="poster-row continue" data-arrows>
      <header>
        <h2>Continue watching</h2>
      </header>
      <ul className="shape-poster">
        {shown.slice(0, most).map(({ item, label }) => (
          <li key={item.key}>
            <Card item={item} more={`Next: ${label}`} />
            {can("play") && (
              <button
                aria-label={`Play ${item.name} ${label}`}
                onClick={() => act.playNext(item.target)}
              >
                <Icon path={ICONS.play} />
                Play
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** All filters, with those that depend on the profile or on the discs. */
export function useFacets(): Facet[] {
  const library = useLibrary();
  const catalog = useCatalog();
  const { items, ready } = useWatching();
  const { groups } = useDiscs();
  const physical = useMemo(() => groups && discFacet(groups), [groups]);
  return useMemo(() => {
    const own = physical ? [...FACETS, physical] : FACETS;
    if (!ready) return own;
    const watched = new Set(
      catalog.items.filter(({ target }) => isWatched(library, items, target)).map(({ key }) => key),
    );
    const marked = ({ key }: Item) => {
      const item = items.get(key);
      return [
        ...(item?.favoriteAt != null ? ["Favorites"] : []),
        ...(item?.wishlistAt != null ? ["Wishlist"] : []),
      ];
    };
    return [
      {
        id: "watched",
        label: "Watched",
        values: ({ key }) => [watched.has(key) ? "Watched" : "Not watched"],
        order: ["Not watched", "Watched"],
      },
      { id: "marked", label: "Marked", values: marked, order: ["Favorites", "Wishlist"] },
      ...own,
    ];
  }, [library, catalog, items, ready, physical]);
}
