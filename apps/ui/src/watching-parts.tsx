/** The profile's marks and buttons, for posters, title pages and lists. */
import {
  FACETS,
  discFacet,
  purchaseFacet,
  isExtra,
  stopOf,
  targetKey,
  videoWatchedAt,
  watchedAt,
  type EpisodeInfo,
  type Facet,
  type FilmSeries,
  type Gap,
  type Item,
  type ItemTarget,
  type Stop,
  seasonNumber,
} from "@vlm/core";
import { useMemo, type ReactNode } from "react";
import { useKeyHint } from "./actions.ts";
import { useCatalog } from "./catalog.ts";
import { useDiscs } from "./discs.ts";
import { ICONS } from "./icons.ts";
import { useLibrary } from "./library-index.ts";
import { can } from "./platform.ts";
import { Icon } from "./shell.tsx";
import { useLocalSettings } from "./local-settings.ts";
import { canResume } from "./playback.ts";
import { formatDay, formatDuration } from "./text.ts";
import {
  commands,
  describeStop,
  episodeLabel,
  filesOf,
  isNextStopped,
  isPartWatched,
  isWatched,
  nextFile,
  nextOf,
  partLabel,
  stoppedIn,
  useWatching,
  type LibraryFile,
  type SeriesPart,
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
          <Icon path={icon} isFilled={icon !== ICONS.watched} />
        </span>
      ))}
    </span>
  );
}

/** How far a video was watched, for one that was stopped in the middle. */
export function StopBar({ target }: { target: ItemTarget }) {
  const { library, watching } = useCommands();
  const stopped = stoppedIn(library, watching.items, target);
  return stopped && <Bar stop={stopped.stop} />;
}

function Bar({ stop }: { stop: Stop }) {
  if (!stop.durationSeconds) return null;
  return (
    <span className="stop-bar" role="img" aria-label={`Stopped at ${describeStop(stop)}`}>
      <span style={{ width: `${Math.min(100, (stop.seconds / stop.durationSeconds) * 100)}%` }} />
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
  inShort = false,
  isNext = false,
  children,
}: {
  target: ItemTarget;
  /** Only the buttons, and those that switch something without a word. */
  inShort?: boolean;
  /** Offers what comes next in a series, also when another episode was stopped in the middle. */
  isNext?: boolean;
  /** The episode list of a series, where it is loaded anyway. */
  episodes?: readonly EpisodeInfo[] | undefined;
  /** One more button. */
  children?: ReactNode;
}) {
  const { library, watching, act } = useCommands();
  const { items, ready } = watching;
  const { player } = useLocalSettings();
  const hint = useKeyHint("play-from-start");
  const item = items.get(targetKey(target));
  const series = target.type === "title" && library.titles.get(target.id)?.kind === "series";
  const next = series ? nextOf(library, items, target, watching.whole, episodes) : null;
  const following = next && nextFile(library, items, target, next);
  const canStart = filesOf(library, target).some((file) => !file.missing && !isExtra(file.role));
  const nextLabel =
    next === null
      ? canStart && "Play"
      : following &&
        (next.state === "play"
          ? `${following.started ? "Play next:" : "Play"} ${episodeLabel(next.episode)}`
          : following.started
            ? "Play the next video"
            : "Play");
  // A video that is here looks better, and the app knows what was watched of it.
  const purchase = !canStart && watching.whole.byKey.get(targetKey(target))?.purchased;
  const stopped = stoppedIn(library, items, target);
  const resumes = stopped !== null && !isNext && canResume(player);
  // There is no button to resume on the website.
  const isSecond = can("play") && resumes;
  const part =
    stopped && stopped.file.type === "episode" ? `${partLabel(library, stopped.file)} ` : "";
  const toggles = [
    ["Watched", ICONS.watched, isWatched(library, items, target), act.toggleWatched],
    ["Favorite", ICONS.star, item?.favoriteAt != null, act.toggleFavorite],
    ["Wishlist", ICONS.wishlist, item?.wishlistAt != null, act.toggleWishlist],
    ...(series && !inShort
      ? [
          [
            "Not following",
            ICONS.notFollowing,
            item?.notFollowingAt != null,
            act.toggleNotFollowing,
          ] as const,
        ]
      : []),
  ] as const;
  return (
    <div className="item-actions">
      {can("play") && resumes && (
        <>
          <button
            className="primary resume"
            disabled={!ready}
            onClick={() => void act.playFile(stopped.file)}
          >
            <Icon path={ICONS.play} />
            <bdi>
              Resume {part}from {formatDuration(stopped.stop.seconds)}
            </bdi>
          </button>
          <button
            aria-label="Play from the beginning"
            title={`Play from the beginning${hint}`}
            disabled={!ready}
            onClick={() => void act.playFile(stopped.file, true)}
          >
            <Icon path={ICONS.restart} />
            {!inShort && "From the beginning"}
          </button>
        </>
      )}
      {can("play") &&
        nextLabel &&
        (!resumes || (!inShort && series && !isNextStopped(following, stopped))) && (
          <button
            className={resumes ? undefined : "primary"}
            disabled={!ready}
            onClick={() => (series ? act.playNext(target) : act.playItem(target))}
          >
            <Icon path={ICONS.play} />
            {nextLabel}
          </button>
        )}
      {purchase && (
        <button className="primary" disabled={!ready} onClick={() => act.playPurchase(target)}>
          <Icon path={ICONS.play} />
          Play on YouTube
        </button>
      )}
      {next?.state === "on-disc" && !(isSecond && inShort) && (
        <button
          className={isSecond ? undefined : "primary mark-next"}
          disabled={!ready}
          onClick={() => act.markOnDisc(target, next.episode)}
        >
          <Icon path={ICONS.watched} />
          Mark {episodeLabel(next.episode)} as watched
        </button>
      )}
      {toggles.map(([label, icon, on, toggle]) => (
        <button
          key={label}
          aria-pressed={on}
          aria-label={label}
          title={inShort ? label : undefined}
          disabled={!ready}
          onClick={() => toggle(target)}
        >
          <Icon path={icon} isFilled={on && (icon === ICONS.star || icon === ICONS.wishlist)} />
          {!inShort && label}
        </button>
      ))}
      {children}
      {!inShort && stopped && (
        <div className="stopped-at">
          <Bar stop={stopped.stop} />
          <span>
            {part && <bdi>{part}</bdi>}
            {part ? "stopped" : "Stopped"} at {describeStop(stopped.stop)}
          </span>
          <button disabled={!ready} onClick={() => act.forgetStop(stopped)}>
            Remove from Resume watching
          </button>
        </div>
      )}
      {!inShort && next && <NextNote next={next} />}
    </div>
  );
}

function NextNote({ next }: { next: ReturnType<typeof nextOf> }) {
  switch (next.state) {
    case "play":
      return next.gaps.length > 0 ? <p>{describeGaps(next.gaps)}</p> : null;
    case "on-disc":
      return (
        <p>
          Next is {episodeLabel(next.episode)}, which is on disc.
          {next.gaps.length > 0 && ` ${describeGaps(next.gaps)}`}
        </p>
      );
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
      ? `season ${seasonNumber(gap.season)}`
      : episodeLabel({ season: gap.season, episode: gap.episode }),
  );
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const list = new Intl.ListFormat("en").format(shown);
  return `Not in your library before that: ${list}.`;
}

/** Play and watched buttons for one file, such as an episode or a trailer. */
export function FileActions({
  file,
  copies,
  name,
}: {
  /** The one to play. */
  file: LibraryFile;
  /** All copies of the video, when the buttons are for the video and not for this file alone. */
  copies?: readonly LibraryFile[];
  name: string;
}) {
  const { watching, act } = useCommands();
  const watched = copies
    ? copies.some((copy) => videoWatchedAt(watching.items, copy) !== null)
    : watchedAt(watching.items, file) !== null;
  const { player } = useLocalSettings();
  const stop = canResume(player) ? stopOf(watching.items, file) : null;
  const play = stop ? "Resume" : "Play";
  return (
    <span className="file-actions">
      {can("play") && !file.missing && (
        <button
          aria-label={`${play} ${name}`}
          title={stop ? `Resume from ${formatDuration(stop.seconds)}` : play}
          disabled={!watching.ready}
          onClick={() => void act.playFile(file)}
        >
          <Icon path={ICONS.play} />
        </button>
      )}
      {can("play") && !file.missing && stop && (
        <button
          aria-label={`Play ${name} from the beginning`}
          title="Play from the beginning"
          disabled={!watching.ready}
          onClick={() => void act.playFile(file, true)}
        >
          <Icon path={ICONS.restart} />
        </button>
      )}
      <WatchedButton
        name={name}
        on={watched}
        onClick={() =>
          copies ? act.setVideoWatched(copies, !watched) : act.setWatchedByHand(file, !watched)
        }
      />
    </span>
  );
}

function WatchedButton({
  name,
  on,
  onClick,
  children,
}: {
  name: string;
  on: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  const { ready } = useWatching();
  return (
    <button
      aria-label={`Watched ${name}`}
      title="Watched"
      aria-pressed={on}
      disabled={!ready}
      onClick={onClick}
    >
      <Icon path={ICONS.watched} />
      {children}
    </button>
  );
}

/** The watched button of an episode without a video, such as one on a disc. */
export function AbsentEpisodeActions({
  target,
  markKey,
  name,
}: {
  target: ItemTarget;
  markKey: string;
  name: string;
}) {
  const { watching, act } = useCommands();
  const on = watching.items.get(targetKey(target))?.watched[markKey] !== undefined;
  return (
    <span className="file-actions">
      <WatchedButton name={name} on={on} onClick={() => act.setKeyWatched(target, markKey, !on)} />
    </span>
  );
}

/** Marks a whole season. Nothing is shown when it has no episode to mark. */
export function SeasonActions({ season }: { season: SeriesPart }) {
  const { watching, act } = useCommands();
  if (season.files.length + season.keys.length === 0) return null;
  return (
    <WatchedButton
      name={`all of ${season.name}`}
      on={isPartWatched(watching.items, season)}
      onClick={() => act.toggleSeason(season)}
    >
      Watched
    </WatchedButton>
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
    const bought = purchaseFacet(catalog.items);
    const own = [...FACETS, ...(physical ? [physical] : []), ...(bought ? [bought] : [])];
    if (!ready) return own;
    const watched = new Set(
      catalog.items.filter(({ target }) => isWatched(library, items, target)).map(({ key }) => key),
    );
    const marked = ({ key }: Item) => {
      const item = items.get(key);
      return [
        ...(item?.favoriteAt != null ? ["Favorites"] : []),
        ...(item?.wishlistAt != null ? ["Wishlist"] : []),
        ...(item?.notFollowingAt != null ? ["Not following"] : []),
      ];
    };
    return [
      {
        id: "watched",
        label: "Watched",
        values: ({ key }) => [watched.has(key) ? "Watched" : "Not watched"],
        order: ["Not watched", "Watched"],
      },
      {
        id: "marked",
        label: "Marked",
        values: marked,
        order: ["Favorites", "Wishlist", "Not following"],
      },
      ...own,
    ];
  }, [library, catalog, items, ready, physical]);
}
