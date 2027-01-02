/**
 * The current profile and what it can do with a title: play, mark as watched,
 * star, put on the wishlist and stop following. WatchingProvider makes it available, and
 * components use it through useWatching.
 */
import {
  changeWatched,
  copyKey,
  episodeKey,
  fileTitle,
  firstTimes,
  lateEpisodes,
  placeTimes,
  firstCopies,
  heldEpisodes,
  inListOrder,
  videoName,
  isDisc,
  episodesOf,
  isExtra,
  isGroup,
  marksOf,
  nextEpisode,
  parseTargetKey,
  isDiscOnly,
  youtubeVideoAddress,
  isOut,
  readOutline,
  preferredCopy,
  stopOf,
  thumbOf,
  targetKey,
  videoWatchedAt,
  watchKey,
  watchedAt,
  type Catalog,
  type CategoryId,
  type EpisodeNumber,
  type FileEntry,
  type ItemTarget,
  type NextEpisode,
  type ProfileItem,
  type ProfileItems,
  type SharedSettings,
  type Stop,
  type Thumb,
  type WatchedChange,
  shownName,
  seasonNumber,
} from "@vlm/core";
import { can, native, openLink } from "./platform.ts";
import { createContext, useContext } from "react";
import type { LibraryIndex } from "./library-index.ts";
import { getLocalSettings } from "./local-settings.ts";
import { closeNotice, notify, reportFailure } from "./notices.tsx";
import { canResume, describePlayFailure, play } from "./playback.ts";
import {
  saveWatched,
  setEpisodeMarks,
  setMark,
  setStop,
  setThumb,
  type NamedProfile,
  type ProfileRef,
  type WatchedSave,
} from "./profiles.ts";
import { formatDuration, listNames } from "./text.ts";

export type LibraryFile = FileEntry & { id: string };

/** Someone whose marks can be changed. */
export interface Viewer {
  ref: ProfileRef;
  items: ProfileItems;
}

export interface Watching {
  /** Null until the profiles are loaded. */
  profile: (NamedProfile & { ref: ProfileRef }) | null;
  profiles: NamedProfile[];
  /** Partners given here replace those from before. */
  choose: (profileId: string, partnerIds?: readonly string[]) => void;
  /** Leaves the profile, and asks who is watching. */
  logOut: () => void;
  /** Those who are watching together with the profile. What is watched is saved to them too. */
  partners: (NamedProfile & Viewer)[];
  setPartners: (profileIds: readonly string[]) => void;
  items: ProfileItems;
  /** Everything in the library, for managing what each profile may see. */
  whole: Catalog;
  /** False until the marks of everyone who is watching are loaded. */
  ready: boolean;
  shared: SharedSettings;
  /** The categories that the profile does not show. */
  hidden: ReadonlySet<CategoryId>;
}

export const WatchingContext = createContext<Watching | null>(null);

export function useWatching(): Watching {
  const watching = useContext(WatchingContext);
  if (!watching) throw new Error("useWatching needs a WatchingProvider");
  return watching;
}

const NO_FILES: readonly LibraryFile[] = [];
const byTitle = new WeakMap<LibraryIndex, Map<string, LibraryFile[]>>();

/** All files of a title that are not ignored, extras included. Grouped once for each state of the library. */
export function filesOf(library: LibraryIndex, target: ItemTarget): readonly LibraryFile[] {
  if (target.type === "file") {
    const file = library.files.get(target.id);
    return file ? [{ ...file, id: target.id }] : NO_FILES;
  }
  let groups = byTitle.get(library);
  if (!groups) {
    groups = new Map();
    for (const [id, file] of library.files) {
      if (file.titleId === null || library.ignored.has(id)) continue;
      const group = groups.get(file.titleId);
      if (group) group.push({ ...file, id });
      else groups.set(file.titleId, [{ ...file, id }]);
    }
    byTitle.set(library, groups);
  }
  return groups.get(target.id) ?? NO_FILES;
}

export function itemName(library: LibraryIndex, target: ItemTarget): string {
  if (target.type === "title") {
    const title = library.titles.get(target.id);
    return title ? shownName(title, library.languages) : "No longer in the library";
  }
  const path = library.files.get(target.id)?.path;
  if (!path) return "No longer in the library";
  return isDisc(path) ? fileTitle(path) : path.slice(path.lastIndexOf("/") + 1);
}

export const episodeLabel = (episode: { season: number; episode: number }): string =>
  `S${seasonNumber(episode.season)} E${episode.episode}`;

const isSeries = (library: LibraryIndex, target: ItemTarget): boolean =>
  target.type === "title" && library.titles.get(target.id)?.kind === "series";

/** The person's own calendar day, not the one in UTC. */
export function localDay(date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Marks of a series, with those its files got before they were identified, and the time when each
 * episode was watched first.
 */
function watchedEpisodes(items: ProfileItems, target: string, files: readonly LibraryFile[]) {
  const watched = placeTimes(items.get(target));
  for (const file of files) {
    const at = items.has(`file_${file.id}`) ? videoWatchedAt(items, file) : null;
    if (at !== null && !isExtra(file.role))
      for (const number of episodesOf(file))
        watched[watchKey({ type: "episode", ...number })] ??= at;
  }
  return watched;
}

/** Where to look up the discs of a title. */
export type DiscsOf = Pick<Catalog, "byKey">;

const ignoredIn = new WeakMap<LibraryIndex, ReturnType<typeof heldEpisodes>>();

/** The episodes of each title that are ignored. */
function ignoredEpisodes(library: LibraryIndex): ReturnType<typeof heldEpisodes> {
  let found = ignoredIn.get(library);
  if (!found) {
    const files = [...library.ignored].flatMap((id): [string, FileEntry][] => {
      const file = library.files.get(id);
      return file ? [[id, file]] : [];
    });
    ignoredIn.set(library, (found = heldEpisodes(new Map(files))));
  }
  return found;
}

/** `discs` is the whole catalog. */
export function nextOf(
  library: LibraryIndex,
  items: ProfileItems,
  target: ItemTarget,
  discs: DiscsOf,
  episodes?: Parameters<typeof nextEpisode>[0]["episodes"],
): NextEpisode {
  const files = filesOf(library, target);
  const watched = watchedEpisodes(items, targetKey(target), files);
  const seasons = discs.byKey.get(targetKey(target))?.physical?.seasons;
  // Only a list tells which episodes a disc has. The outline also knows old ones without a date.
  const outline = library.titles.get(target.id)?.outline ?? [];
  const listed =
    seasons && outline.length > 0
      ? readOutline(outline).map(({ date, ...number }) => ({ ...number, airDate: date }))
      : episodes;
  const ignored = ignoredEpisodes(library).get(target.id);
  // An ignored one is neither next nor missing. One that was watched still says how far a person is.
  const isLeftOut = (episode: EpisodeNumber) =>
    ignored?.has(episodeKey(episode)) === true &&
    watched[watchKey({ type: "episode", ...episode })] === undefined &&
    !files.some((file) => episodesOf(file).some((one) => episodeKey(one) === episodeKey(episode)));
  // A disc that names no season has all of a series without videos. Beside videos, nobody knows.
  const hasAll =
    seasons?.length === 0 && !files.some(({ role, missing }) => !isExtra(role) && !missing);
  const next = nextEpisode({
    files,
    watched,
    today: localDay(),
    ...(listed && { episodes: listed.filter((episode) => !isLeftOut(episode)) }),
    isOnDisc: (episode) =>
      (hasAll || seasons?.includes(episode.season) === true) && !ignored?.has(episodeKey(episode)),
  });
  if (!("gaps" in next)) return next;
  // Without a list, a jump in the numbers says that one is missing.
  const gaps = next.gaps.filter(
    ({ season, episode }) => episode === null || !isLeftOut({ season, episode }),
  );
  return { ...next, gaps };
}

/** The videos without episode numbers that are here, in the order of the page. */
const videosInOrder = (library: LibraryIndex, target: ItemTarget): LibraryFile[] =>
  inListOrder(
    filesOf(library, target).filter(
      (file) => !file.missing && !isExtra(file.role) && episodesOf(file).length === 0,
    ),
    namesOf(library, target),
  );

/**
 * What to play of a series that has no episode numbers: the first unwatched video after the one
 * that was watched last, in the order of its page.
 */
export function nextVideo(
  library: LibraryIndex,
  items: ProfileItems,
  target: ItemTarget,
): { file: LibraryFile; started: boolean } | null {
  const order = videosInOrder(library, target);
  let last = { position: -1, time: 0 };
  for (const [position, file] of order.entries()) {
    const time = watchedAt(items, file);
    // As in a series with numbers, watching it again does not count.
    const first = items.get(targetKey(target))?.firstWatched[copyKey(file)] ?? Infinity;
    if (time !== null && Math.min(time, first) >= last.time)
      last = { position, time: Math.min(time, first) };
  }
  const isNew = (file: LibraryFile) => watchedAt(items, file) === null;
  const file = order.slice(last.position + 1).find(isNew) ?? order.find(isNew);
  return file ? { file, started: last.position >= 0 } : null;
}

const namesOf = (library: LibraryIndex, target: ItemTarget): string[] => {
  const title = target.type === "title" ? library.titles.get(target.id) : undefined;
  return [title?.name, title?.originalName, title?.englishName, title?.listedName].filter(
    (name) => name != null,
  );
};

/** A video that was stopped in the middle. */
export interface Stopped {
  file: LibraryFile;
  stop: Stop;
}

/** "43:10 of 1:52:00" */
export const describeStop = ({ seconds, durationSeconds }: Stop): string =>
  formatDuration(seconds) + (durationSeconds ? ` of ${formatDuration(durationSeconds)}` : "");

/** Whether two files are the same episode, or copies of the same movie. */
const isSameVideo = (a: LibraryFile, b: LibraryFile): boolean =>
  a.titleId === b.titleId && marksOf(a).keys[0] === marksOf(b).keys[0];

/** Whether an episode after this one was watched since, so that the person has gone on. */
function hasGoneOn(items: ProfileItems, files: readonly LibraryFile[], { file, stop }: Stopped) {
  const [own] = episodesOf(file);
  if (!own) return false;
  return files.some((other) => {
    const [number] = episodesOf(other);
    if (!number) return false;
    const seasons = seasonNumber(number.season) - seasonNumber(own.season);
    const isLater = seasons > 0 || (seasons === 0 && number.episode > own.episode);
    return isLater && (videoWatchedAt(items, other) ?? 0) > stop.at;
  });
}

/** The video of a title that was stopped last, if it is still to be finished. */
export function stoppedIn(
  library: LibraryIndex,
  items: ProfileItems,
  target: ItemTarget,
): Stopped | null {
  const files = filesOf(library, target);
  let last: Stopped | null = null;
  for (const file of files) {
    if (file.missing) continue;
    const stop = stopOf(items, file);
    if (!stop || (last && last.stop.at >= stop.at)) continue;
    // Whoever finished another copy since does not need this one.
    if ((videoWatchedAt(items, file) ?? 0) >= stop.at) continue;
    if (!hasGoneOn(items, files, { file, stop })) last = { file, stop };
  }
  return last;
}

/** Everything that was stopped in the middle, the latest first. */
export function resumeWatching(
  library: LibraryIndex,
  items: ProfileItems,
): ({ target: ItemTarget } & Stopped)[] {
  const targets = new Map<string, ItemTarget>();
  for (const [key, { stopped }] of items) {
    if (Object.keys(stopped).length === 0) continue;
    let target = parseTargetKey(key);
    // It may have been identified since.
    const titleId = target?.type === "file" ? library.files.get(target.id)?.titleId : null;
    if (titleId) target = { type: "title", id: titleId };
    if (target) targets.set(targetKey(target), target);
  }
  return [...targets.values()]
    .flatMap((target) => {
      const found = stoppedIn(library, items, target);
      return found ? [{ target, ...found }] : [];
    })
    .toSorted((a, b) => b.stop.at - a.stop.at);
}

/** What to play next of a series, whether or not its videos have numbers. */
export function nextFile(
  library: LibraryIndex,
  items: ProfileItems,
  target: ItemTarget,
  next: NextEpisode,
): { file: LibraryFile; started: boolean } | null {
  if (next.state === "none") return nextVideo(library, items, target);
  if (next.state !== "play") return null;
  const file = filesOf(library, target).find(({ id }) => id === next.fileId);
  return file ? { file, started: next.started } : null;
}

/** Whether what comes next is the very video that was stopped, perhaps in another copy. */
export const isNextStopped = (
  next: { file: LibraryFile } | null,
  stopped: Stopped | null,
): boolean => next !== null && stopped !== null && isSameVideo(next.file, stopped.file);

/** "S1 E2", or the name of a video without a number. */
export function partLabel(library: LibraryIndex, file: LibraryFile): string {
  const [number] = episodesOf(file);
  if (number) return episodeLabel(number);
  return videoName(
    file.path,
    file.titleId === null ? [] : namesOf(library, { type: "title", id: file.titleId }),
  );
}

/** An episode that came after later ones had been watched. */
export interface Late {
  file: LibraryFile;
  episode: EpisodeNumber;
  at: number;
}

/** What came late to a series, in the order of the episodes, and was not watched or passed on. */
export function lateIn(library: LibraryIndex, items: ProfileItems, target: ItemTarget): Late[] {
  if (!isSeries(library, target)) return [];
  const files = filesOf(library, target);
  const late = lateEpisodes({
    files,
    watched: watchedEpisodes(items, targetKey(target), files),
    passed: items.get(targetKey(target))?.passedEpisodes ?? {},
  });
  return late.map(({ episode, fileId, at }) => ({
    episode,
    at,
    file: files.find(({ id }) => id === fileId)!,
  }));
}

/** What came late and is offered on Home. A series that is not followed offers nothing. */
export const offeredLate = (library: LibraryIndex, items: ProfileItems, target: ItemTarget) =>
  items.get(targetKey(target))?.notFollowingAt == null ? lateIn(library, items, target) : [];

/** "S2 E4", or "S2 E4 and 3 more" */
export const lateLabel = (late: readonly Late[]): string =>
  episodeLabel(late[0]!.episode) + (late.length > 1 ? ` and ${late.length - 1} more` : "");

/** How many episodes before the next one are here and not watched, without those that came late. */
export function skippedBefore(
  library: LibraryIndex,
  items: ProfileItems,
  target: ItemTarget,
  next: EpisodeNumber | null,
  late: readonly Late[],
): number {
  const files = filesOf(library, target);
  const watched = watchedEpisodes(items, targetKey(target), files);
  const lateKeys = new Set(late.map(({ episode }) => episodeKey(episode)));
  const skipped = files
    .filter(({ missing }) => !missing)
    .flatMap(episodesOf)
    .filter((one) => {
      const order =
        next &&
        (seasonNumber(one.season) - seasonNumber(next.season) || one.episode - next.episode);
      const isBefore = order === null || order < 0;
      const isNew = watched[watchKey({ type: "episode", ...one })] === undefined;
      return one.season > 0 && isBefore && isNew && !lateKeys.has(episodeKey(one));
    });
  return new Set(skipped.map(episodeKey)).size;
}

export type InProgress = {
  target: ItemTarget;
  lastWatched: number;
  /** What came late. With `why: "late"`, the first of them is `next`. */
  late: Late[];
} & (
  | {
      next: LibraryFile;
      onDisc: null;
      /**
       * `new` came after the one before it had been watched, and `late` after later ones had been.
       * Nothing else is next then.
       */
      why: "next" | "new" | "late";
    }
  /** The next episode is only on a disc. */
  | { next: null; onDisc: EpisodeNumber; why: "next" }
);

/**
 * Series that were started and have a next episode here or on disc, or one that came late. The
 * latest first, by when something was watched or came.
 */
export function continueWatching(
  library: LibraryIndex,
  items: ProfileItems,
  discs: DiscsOf,
): InProgress[] {
  const found: InProgress[] = [];
  for (const [id, title] of library.titles) {
    if (title.kind !== "series") continue;
    const target: ItemTarget = { type: "title", id };
    const watched = items.get(targetKey(target))?.watched;
    if (!watched || Object.keys(watched).length === 0) continue;
    const next = nextOf(library, items, target, discs);
    const isFollowed = items.get(targetKey(target))?.notFollowingAt == null;
    const allLate = offeredLate(library, items, target);
    const video = nextFile(library, items, target, next);
    const late = allLate.filter(({ file }) => file.id !== video?.file.id);
    const times = Object.values(watched);
    const lastWatched = Math.max(...times, ...late.map(({ at }) => at));
    if (next.state === "on-disc") {
      if (next.started)
        found.push({ target, lastWatched, late, next: null, onDisc: next.episode, why: "next" });
      continue;
    }
    if (video?.started) {
      const own = marksOf(video.file).keys[0];
      const cameAt = Math.min(
        ...filesOf(library, target)
          .filter((file) => marksOf(file).keys[0] === own)
          .map(({ addedAt }) => addedAt),
      );
      const isNew =
        isFollowed && cameAt > Math.max(...Object.values(placeTimes(items.get(targetKey(target)))));
      found.push({
        target,
        lastWatched: isNew ? Math.max(lastWatched, cameAt) : lastWatched,
        late,
        next: video.file,
        onDisc: null,
        why: isNew ? "new" : "next",
      });
    } else if (!video && late[0])
      found.push({
        target,
        lastWatched,
        late,
        next: late[0].file,
        onDisc: null,
        why: "late",
      });
  }
  return found.toSorted((a, b) => b.lastWatched - a.lastWatched);
}

/**
 * The keys of all regular episodes that are out, for a series without videos, such as one that is
 * only on disc.
 */
function episodesWithoutFiles(library: LibraryIndex, target: ItemTarget): string[] {
  const outline = target.type === "title" ? library.titles.get(target.id)?.outline : null;
  const today = localDay();
  return readOutline(outline ?? []).flatMap(({ season, episode, date }) =>
    isOut(date, today) ? [watchKey({ type: "episode", season, episode })] : [],
  );
}

/** Whether all of it is watched. An empty series is not. One watched copy of a video is enough. */
export function isWatched(library: LibraryIndex, items: ProfileItems, target: ItemTarget): boolean {
  const files = filesOf(library, target).filter((file) => !isExtra(file.role));
  if (target.type === "file") {
    const [file] = filesOf(library, target);
    if (file) return watchedAt(items, file) !== null;
  }
  if (files.length === 0 && !isSeries(library, target))
    return items.get(targetKey(target))?.watched.main !== undefined;
  if (!isSeries(library, target) && !isGroup(files))
    return files.some((file) => videoWatchedAt(items, file) !== null);
  if (files.length > 0) return files.every((file) => videoWatchedAt(items, file) !== null);
  const marks = items.get(targetKey(target))?.watched ?? {};
  if (Object.keys(marks).length === 0) return false;
  const episodes = episodesWithoutFiles(library, target);
  return episodes.length > 0 && episodes.every((key) => marks[key] !== undefined);
}

/** A part of a series, such as one season. */
export interface SeriesPart {
  target: ItemTarget;
  /** "Season 2" */
  name: string;
  /** The videos that are here, without extras. */
  files: readonly LibraryFile[];
  /** The marks of its episodes without a video, such as those on a disc. */
  keys: readonly string[];
}

/** Whether all of a part is watched. An empty part is not. */
export function isPartWatched(items: ProfileItems, { target, files, keys }: SeriesPart): boolean {
  const marks = items.get(targetKey(target))?.watched ?? {};
  return (
    files.length + keys.length > 0 &&
    files.every((file) => videoWatchedAt(items, file) !== null) &&
    keys.every((key) => marks[key] !== undefined)
  );
}

/** Whether any of it is watched, or was stopped in the middle. Counts episodes that are no longer here, but not its extras. */
export function isStarted(library: LibraryIndex, items: ProfileItems, target: ItemTarget): boolean {
  const marks = Object.keys(items.get(targetKey(target))?.watched ?? {});
  return (
    marks.some((key) => key === "main" || /^s\d/.test(key)) ||
    stoppedIn(library, items, target) !== null ||
    filesOf(library, target).some((file) => !isExtra(file.role) && watchedAt(items, file) !== null)
  );
}

const NOT_SAVED = "This change could not be saved. Try again in a moment.";

/** Everything a person can do with an item in the current profile. */
export function commands(library: LibraryIndex, watching: Watching) {
  const { items, shared, partners } = watching;
  const profile = watching.profile?.ref;
  const viewers: Viewer[] = profile ? [{ ref: profile, items }, ...partners] : [];
  /** For the end of a sentence: who else it was saved to. */
  const forAll =
    partners.length > 0 ? ` for you and ${listNames(partners.map(({ name }) => name))}` : "";
  const itemOf = (target: ItemTarget): ProfileItem | undefined => items.get(targetKey(target));

  const nameOf = (target: ItemTarget): string => {
    const file = target.type === "file" ? filesOf(library, target)[0] : undefined;
    return file ? fileName(library, file) : itemName(library, target);
  };

  function toggleMark(target: ItemTarget, kind: "favoriteAt" | "wishlistAt"): void {
    if (!profile) return;
    const on = !itemOf(target)?.[kind];
    const list = kind === "favoriteAt" ? "favorites" : "your wishlist";
    setMark(profile, targetKey(target), kind, on).catch(reportFailure(NOT_SAVED));
    const name = nameOf(target);
    notify({ text: on ? `Added ${name} to ${list}` : `Removed ${name} from ${list}` });
  }

  /** Stars an episode, by the key of its marks. */
  function toggleFavoriteEpisode(target: ItemTarget, key: string, name: string): void {
    if (!profile) return;
    const on = itemOf(target)?.favoriteEpisodes[key] === undefined;
    setEpisodeMarks(profile, targetKey(target), "favoriteEpisodes", {
      [key]: on ? Date.now() : null,
    }).catch(reportFailure(NOT_SAVED));
    const list = `the favorite episodes of ${nameOf(target)}`;
    notify({ text: on ? `Added ${name} to ${list}` : `Removed ${name} from ${list}` });
  }

  /** Stops offering episodes that came late. They still count as not watched. */
  function passOn(target: ItemTarget, late: readonly Late[]): void {
    if (!profile || late.length === 0) return;
    const save = (at: number | null) => {
      const keys = late.flatMap(({ file }) => marksOf(file).keys);
      const times = Object.fromEntries(keys.map((key) => [key, at]));
      void setEpisodeMarks(profile, targetKey(target), "passedEpisodes", times).catch(
        reportFailure(NOT_SAVED),
      );
    };
    save(Date.now());
    notify({
      text: `No longer offering ${nameOf(target)} ${lateLabel(late)}`,
      actions: [{ label: "Undo", run: () => save(null) }],
    });
  }

  function toggleThumb(target: ItemTarget, thumb: Thumb): void {
    if (!profile) return;
    const before = thumbOf(itemOf(target));
    const save = (next: Thumb | null) =>
      void setThumb(profile, targetKey(target), next).catch(reportFailure(NOT_SAVED));
    const isOn = before !== thumb;
    save(isOn ? thumb : null);
    const name = nameOf(target);
    notify({
      text: isOn ? `Gave ${name} a thumbs ${thumb}` : `Took the thumbs ${thumb} of ${name} back`,
      actions: [{ label: "Undo", run: () => save(before) }],
    });
  }

  /** Only a series has new episodes to follow. */
  function toggleNotFollowing(target: ItemTarget): void {
    if (!profile) return;
    const name = nameOf(target);
    if (target.type !== "title" || library.titles.get(target.id)?.kind !== "series") {
      notify({ text: `${name} is not a series` });
      return;
    }
    const on = itemOf(target)?.notFollowingAt == null;
    const save = (next: boolean) =>
      void setMark(profile, targetKey(target), "notFollowingAt", next).catch(
        reportFailure(NOT_SAVED),
      );
    save(on);
    notify({
      text: on
        ? `Home no longer shows new episodes of ${name}`
        : `Home shows new episodes of ${name} again`,
      actions: [{ label: "Undo", run: () => save(!on) }],
    });
  }

  /** All files of the title that this file belongs to. */
  const besides = (file: LibraryFile): readonly LibraryFile[] =>
    file.titleId === null ? [file] : filesOf(library, { type: "title", id: file.titleId });

  /** What to save for one viewer, and what would bring the marks from before back. */
  type Change = { now: WatchedSave; before: WatchedSave };

  /** Saves one change for everyone who is watching. Returns the way back. */
  function forEveryone(changeOf: (viewer: Viewer) => Change | null): () => void {
    const changes = viewers.map(changeOf).filter((change) => change !== null);
    const save = (saves: WatchedSave[]) => void saveWatched(saves).catch(reportFailure(NOT_SAVED));
    if (changes.length === 0) return () => {};
    save(changes.map(({ now }) => now));
    return () => save(changes.map(({ before }) => before));
  }

  /**
   * Whether a mark goes away for this viewer too. Those who watch together keep what they had
   * watched before, so theirs goes only when it was made together, at the very same time.
   */
  const isShared = (viewer: Viewer, timeOf: (items: ProfileItems) => number | null): boolean => {
    if (viewer.ref === profile) return true;
    const at = timeOf(viewer.items);
    return at !== null && at === timeOf(items);
  };

  /** To mark these files of one title for a viewer, or to take their marks away when `at` is null. */
  function changeFiles(
    { ref, items: marks }: Viewer,
    files: readonly LibraryFile[],
    at: number | null,
    byHand: boolean,
  ): Change | null {
    if (files.length === 0) return null;
    const times = new Map(files.map(({ id }) => [id, at]));
    const all = besides(files[0]!);
    const change = changeWatched(marks, all, times);
    // The other parts of the same version may have been marked by hand too.
    const isRemoved = (file: LibraryFile) =>
      change.get(marksOf(file).target)?.[copyKey(file)] === null;
    const inHistory = at !== null ? files : [...new Set([...files, ...all.filter(isRemoved)])];
    const before: WatchedChange = new Map(
      [...change].map(([target, keys]) => [
        target,
        Object.fromEntries(
          Object.keys(keys).map((key) => [key, marks.get(target)?.watched[key] ?? null]),
        ),
      ]),
    );
    const first: WatchedChange = new Map();
    for (const file of at !== null ? files : []) {
      const { target, keys } = marksOf(file);
      first.set(target, { ...first.get(target), ...firstTimes(marks.get(target), keys) });
    }
    return {
      now: { profile: ref, change, byHand: byHand ? inHistory : [], first },
      before: { profile: ref, change: before, byHand: byHand ? files : [] },
    };
  }

  /** Two changes for one viewer, to save them in one batch. */
  function joined(one: Change | null, other: Change | null): Change | null {
    if (!one || !other) return one ?? other;
    const join = (a: WatchedSave, b: WatchedSave): WatchedSave => {
      const change: WatchedChange = new Map(a.change);
      for (const [target, times] of b.change)
        change.set(target, { ...change.get(target), ...times });
      const first: WatchedChange = new Map(a.first);
      for (const [target, times] of b.first ?? [])
        first.set(target, { ...first.get(target), ...times });
      return { ...a, change, first };
    };
    return { now: join(one.now, other.now), before: join(one.before, other.before) };
  }

  const sharedFiles = (viewer: Viewer, files: readonly LibraryFile[]): LibraryFile[] =>
    files.filter((file) => isShared(viewer, (marks) => watchedAt(marks, file)));

  const unmarkFiles = (files: readonly LibraryFile[]): (() => void) =>
    forEveryone((viewer) => changeFiles(viewer, sharedFiles(viewer, files), null, true));

  /** Marks one file, and leaves other copies of the same video alone. */
  function setWatchedByHand(file: LibraryFile, watched: boolean): void {
    if (!watched) return void unmarkFiles([file]);
    const at = Date.now();
    forEveryone((viewer) => {
      const isNew = viewer.ref === profile || watchedAt(viewer.items, file) === null;
      return changeFiles(viewer, isNew ? [file] : [], at, true);
    });
  }

  /** Marks the first copy of a video, or takes the marks of all of them away. */
  function setVideoWatched(copies: readonly LibraryFile[], watched: boolean): () => void {
    if (!watched) return unmarkFiles(copies.filter((file) => watchedAt(items, file) !== null));
    const at = Date.now();
    return forEveryone((viewer) =>
      changeFiles(viewer, firstCopies(viewer.items, copies), at, true),
    );
  }

  /** To mark parts of a title that have no video here. Those that are marked already stay as they are. */
  function changeKeys(
    viewer: Viewer,
    target: string,
    keys: readonly string[],
    at: number | null,
    byHand: boolean,
  ): Change | null {
    const old = viewer.items.get(target)?.watched ?? {};
    const changed = keys.filter((key) =>
      at !== null
        ? old[key] === undefined
        : isShared(viewer, (marks) => marks.get(target)?.watched[key] ?? null),
    );
    if (changed.length === 0) return null;
    const to = (timeOf: (key: string) => number | null): WatchedSave => ({
      profile: viewer.ref,
      change: new Map([[target, Object.fromEntries(changed.map((key) => [key, timeOf(key)]))]]),
      isKeyByHand: byHand,
    });
    const first = at === null ? {} : firstTimes(viewer.items.get(target), changed);
    return {
      now: { ...to(() => at), first: new Map([[target, first]]) },
      before: to((key) => old[key] ?? null),
    };
  }

  /** Marks a movie or an episode that has no video here. */
  function setKeyWatched(target: ItemTarget, key: string, watched: boolean): () => void {
    const at = watched ? Date.now() : null;
    return forEveryone((viewer) => changeKeys(viewer, targetKey(target), [key], at, true));
  }

  /** Marks an episode on a disc, which the app cannot play, so that the one after it is next. */
  function markOnDisc(target: ItemTarget, episode: EpisodeNumber): void {
    if (!profile) return;
    const undo = setKeyWatched(target, watchKey({ type: "episode", ...episode }), true);
    notify({
      text: `Marked ${nameOf(target)} ${episodeLabel(episode)} as watched${forAll}`,
      actions: [{ label: "Undo", run: undo }],
    });
  }

  function toggleWatched(target: ItemTarget): void {
    if (!profile) return;
    const name = nameOf(target);
    const watched = !isWatched(library, items, target);
    const all = filesOf(library, target);
    const files = target.type === "file" ? all : all.filter((file) => !isExtra(file.role));
    if (!isSeries(library, target)) {
      // A movie that is no longer in the library has only its own mark.
      const undo =
        files.length > 0 ? setVideoWatched(files, watched) : setKeyWatched(target, "main", watched);
      notify({
        text: `Marked ${name} as ${watched ? "watched" : "unwatched"}${watched ? forAll : ""}`,
        actions: [{ label: "Undo", run: undo }],
      });
      return;
    }

    const keys = files.length === 0 ? episodesWithoutFiles(library, target) : [];
    setPartWatched({ target, name, files, keys }, watched);
  }

  function toggleSeason(season: SeriesPart): void {
    if (!profile) return;
    const name = `${nameOf(season.target)}, ${season.name}`;
    setPartWatched({ ...season, name }, !isPartWatched(items, season));
  }

  /** Marks many episodes at once, those that are here and those that are not. */
  function setPartWatched({ target, name, files, keys }: SeriesPart, watched: boolean): void {
    const before = watchedEpisodes(items, targetKey(target), files);
    const changed = new Set(
      [...files.flatMap((file) => marksOf(file).keys), ...keys].filter(
        (key) => watched === (before[key] === undefined),
      ),
    );
    if (changed.size === 0) {
      notify({ text: `${name} has no episodes to mark` });
      return;
    }
    const at = watched ? Date.now() : null;
    const undo = forEveryone((viewer) =>
      joined(
        changeFiles(
          viewer,
          watched ? firstCopies(viewer.items, files) : sharedFiles(viewer, files),
          at,
          false,
        ),
        changeKeys(viewer, targetKey(target), keys, at, false),
      ),
    );
    const amount = changed.size === 1 ? "1 episode" : `${changed.size} episodes`;
    notify({
      text: `Marked ${amount} of ${name} as ${watched ? "watched" : "unwatched"}${watched ? forAll : ""}`,
      actions: [{ label: "Undo", run: undo }],
    });
  }

  /** Why there is nothing to play, for what is only on disc. */
  function isOnlyOnDisc(target: ItemTarget): boolean {
    const item = watching.whole.byKey.get(targetKey(target));
    if (!item || !isDiscOnly(item)) return false;
    notify({ text: `You have ${item.name} only on disc` });
    return true;
  }

  /** Opens what was bought on YouTube there, because nothing else may play it. */
  function playPurchase(target: ItemTarget, video?: string): boolean {
    const purchased = watching.whole.byKey.get(targetKey(target))?.purchased;
    const wanted = purchased?.videos.find(({ id }) => !video || id === video);
    if (!wanted) return false;
    const address = youtubeVideoAddress(wanted.id);
    const isFull = can("youtube-full-screen") && getLocalSettings().youtubeFullScreen;
    (isFull ? native.openFullScreen(address, wanted.name) : openLink(address)).catch(
      reportFailure("YouTube could not be opened."),
    );
    const name = nameOf(target);
    notify({
      text: `Opened ${name} on YouTube`,
      ...(!isWatched(library, items, target) && {
        actions: [{ label: "Mark as watched", run: () => toggleWatched(target) }],
      }),
    });
    return true;
  }

  /** To see what a video is. Its title may be wrong, so nothing is marked or put in the history. */
  async function previewFile(file: LibraryFile): Promise<void> {
    const name = file.path.split("/").at(-1)!;
    const notice = notify({ text: `Opening ${name} in your player`, stays: true });
    try {
      const { ended } = await play({ viewers: null, file, local: getLocalSettings() });
      setTimeout(() => closeNotice(notice), 3000);
      await ended;
    } catch (error) {
      closeNotice(notice);
      console.error("Could not play", error);
      notify({ text: describePlayFailure(error), isProblem: true });
    }
  }

  /** To say at once how a movie was. A series would ask after each episode. */
  function thumbsFor(file: LibraryFile): { label: string; run: () => void }[] {
    if (file.titleId === null || file.type !== "movie" || isExtra(file.role)) return [];
    const target: ItemTarget = { type: "title", id: file.titleId };
    if (thumbOf(itemOf(target))) return [];
    return [
      { label: "Thumbs up", run: () => toggleThumb(target, "up") },
      { label: "Thumbs down", run: () => toggleThumb(target, "down") },
    ];
  }

  /** Goes on where the person stopped, unless they want the beginning. */
  async function playFile(file: LibraryFile, fromStart = false): Promise<void> {
    if (!profile) return;
    const name = fileName(library, file);
    const local = getLocalSettings();
    const stop = stopOf(items, file);
    // Without a place, the player does what it is set to do.
    const start = !canResume(local.player) ? null : fromStart ? 0 : (stop?.seconds ?? null);
    const from = start ? ` from ${formatDuration(start)}` : "";
    const notice = notify({ text: `Opening ${name}${from} in your player${forAll}`, stays: true });
    try {
      const everyone = [profile, ...partners.map(({ ref }) => ref)] as const;
      const { target, keys } = marksOf(file);
      const first = viewers.map((viewer) => firstTimes(viewer.items.get(target), keys));
      const { ended } = await play({ viewers: everyone, file, local, shared, start, first });
      setTimeout(() => closeNotice(notice), 3000);
      const result = await ended.catch((error: unknown) => {
        reportFailure(NOT_SAVED)(error);
        return "partly" as const;
      });
      if (result === "watched")
        notify({ text: `Marked ${name} as watched${forAll}`, actions: thumbsFor(file) });
      if (result === "unknown")
        notify({
          text: `Did you watch ${name}?`,
          stays: true,
          actions: [
            { label: "Yes", run: () => setWatchedByHand(file, true) },
            { label: "No", run: () => {} },
          ],
        });
    } catch (error) {
      closeNotice(notice);
      console.error("Could not play", error);
      notify({ text: describePlayFailure(error), isProblem: true });
    }
  }

  function playNext(target: ItemTarget, fromStart = false): void {
    const name = nameOf(target);
    if (!isSeries(library, target)) {
      notify({ text: `${name} is not a series` });
      return;
    }
    const next = nextOf(library, items, target, watching.whole);
    if (next.state === "on-disc") {
      const { episode } = next;
      notify({
        text: `The next episode of ${name}, ${episodeLabel(episode)}, is on disc`,
        actions: [{ label: "Mark as watched", run: () => markOnDisc(target, episode) }],
      });
      return;
    }
    if (isOnlyOnDisc(target)) return;
    const found = nextFile(library, items, target, next) ?? lateIn(library, items, target)[0];
    const stopped = stoppedIn(library, items, target);
    if (found) void playFile(isNextStopped(found, stopped) ? stopped!.file : found.file, fromStart);
    else if (next.state === "none" && filesOf(library, target).some(({ role }) => !isExtra(role)))
      notify({ text: `You have watched every video of ${name} in your library` });
    else if (next.state === "none") notify({ text: `${name} has no episodes in your library` });
    else if (next.state === "finished")
      notify({ text: `You have watched every episode of ${name} in your library` });
    else notify({ text: `The next episode of ${name} is not in your library` });
  }

  /** What a person stopped last, else the movie or the next episode. */
  function playItem(target: ItemTarget, fromStart = false): void {
    const stopped = stoppedIn(library, items, target);
    if (stopped && canResume(getLocalSettings().player)) {
      void playFile(stopped.file, fromStart);
      return;
    }
    if (isSeries(library, target)) {
      playNext(target, fromStart);
      return;
    }
    const files = filesOf(library, target);
    // Once all videos of a group are watched, it starts over with the first.
    const file =
      target.type === "title" && isGroup(files)
        ? (nextVideo(library, items, target)?.file ?? videosInOrder(library, target)[0])
        : preferredCopy(
            target.type === "file" ? files : files.filter(({ role }) => !isExtra(role)),
          );
    if (file) void playFile(file, fromStart);
    else if (!playPurchase(target) && !isOnlyOnDisc(target))
      notify({ text: `${nameOf(target)} is not in your library` });
  }

  /** Takes it out of Resume watching. */
  function forgetStop({ file, stop }: Stopped): void {
    // The others keep a place of their own.
    const all = viewers.filter(
      ({ ref, items: marks }) => ref === profile || stopOf(marks, file)?.at === stop.at,
    );
    const save = (next: Stop | null) =>
      all.forEach(
        ({ ref, items: marks }) =>
          void setStop(ref, marks, file, next).catch(reportFailure(NOT_SAVED)),
      );
    save(null);
    notify({
      text: `${fileName(library, file)} will start from the beginning`,
      actions: [{ label: "Undo", run: () => save(stop) }],
    });
  }

  return {
    forgetStop,
    toggleFavorite: (target: ItemTarget) => toggleMark(target, "favoriteAt"),
    toggleWishlist: (target: ItemTarget) => toggleMark(target, "wishlistAt"),
    toggleThumb,
    thumbUp: (target: ItemTarget) => toggleThumb(target, "up"),
    thumbDown: (target: ItemTarget) => toggleThumb(target, "down"),
    toggleNotFollowing,
    toggleFavoriteEpisode,
    passOn,
    toggleWatched,
    toggleSeason,
    setKeyWatched,
    markOnDisc,
    setWatchedByHand,
    setVideoWatched,
    playFile,
    previewFile,
    playNext,
    playItem,
    playPurchase,
  };
}

/** What a viewing was of, when its file is not known, such as an episode on a disc. */
export function viewingName(library: LibraryIndex, target: ItemTarget, key: string): string {
  const name = itemName(library, target);
  const [, season, episode] = /^s(\d+)e(\d+)$/.exec(key) ?? [];
  if (!season || !episode || !library.titles.has(target.id)) return name;
  return `${name} ${episodeLabel({ season: Number(season), episode: Number(episode) })}`;
}

/** A file as a person would call it: its title, with the episode if it is one. */
export function fileName(library: LibraryIndex, file: LibraryFile): string {
  if (file.titleId === null) return itemName(library, { type: "file", id: file.id });
  const title = itemName(library, { type: "title", id: file.titleId });
  const episodes = episodesOf(file);
  if (isExtra(file.role)) return `${title}: ${itemName(library, { type: "file", id: file.id })}`;
  if (episodes.length > 0) return `${title} ${episodeLabel(episodes[0]!)}`;
  if (file.type !== "episode") return title;
  return `${title}: ${videoName(file.path, namesOf(library, { type: "title", id: file.titleId }))}`;
}
