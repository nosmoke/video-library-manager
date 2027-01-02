/**
 * Decides which episode each video of a series is. The name of the episode comes first, because
 * sources number many series in different ways. The numbers in the file name only count when the
 * name says nothing, or when no episode has that name. A person should see every difference.
 */
import type { EpisodeInfo, ReviewReason, VideoFile } from "../format.ts";
import { episodeKey } from "../releases.ts";
import { isSplitSeason } from "../split-seasons.ts";
import type { EpisodeNumber } from "../viewing.ts";
import {
  LEADING_NUMBER,
  RELEASE,
  SEASON_FOLDER,
  episodeByTitle,
  isTelling,
  sharedEndings,
  showsFrom,
  withoutShow,
  withoutTail,
} from "./episode-titles.ts";
import {
  episodeNumbersIn,
  normalizeName,
  numbersEach,
  parseEpisode,
  splitPath,
  textAfterNumbers,
} from "./names.ts";
import { LATER, isAmongRepeats, placeRepeats } from "./repeats.ts";

/** Reasons that say how a name and a number differ, and nothing about the series itself. */
export const NAME_REASONS: ReadonlySet<ReviewReason | null> = new Set<ReviewReason>([
  "other-number",
  "other-name",
]);

/** What the name of the episode settles. Other doubts are about the series itself. */
export const SETTLED_BY_NAME: ReadonlySet<ReviewReason | null> = new Set<ReviewReason>([
  "no-number",
  "episodes",
  "unsure",
  ...(NAME_REASONS as ReadonlySet<ReviewReason>),
]);

export interface NamedVideo {
  id: string;
  path: string;
  /** The numbers that it has now. They are a hint where several episodes have one name. */
  season: number | null;
  episode: number | null;
  episodeEnd?: number | null;
  /** Tells whether it has one chapter of a story or all of them. */
  durationSeconds?: number | null;
  /** A person said which episode it is. */
  isByHand?: boolean;
}

export interface NamedPlace extends EpisodeNumber {
  episodeEnd: number | null;
  /**
   * Null when the name and the numbers agree, or when there are no numbers in the file name.
   * "unsure" when only the beginning of the listed name is in the file name, or when that is the
   * name of a whole story and the length does not tell whether all of its chapters are there.
   * "other-name" also when that is so for one of the episodes in a file.
   */
  reason: Extract<ReviewReason, "other-number" | "other-name" | "unsure"> | null;
}

/** They say nothing about the video, and scene names have them where a title would be. */
const NOISE = new Set(
  (
    "proper repack rerip real internal readnfo extended uncut unrated remastered multi dual audio dl " +
    "dubbed dub dubl subbed subs web ws fs hdr sdr uhd hd sd tv tvrip dsr dsrip dvd dvdscr bluray " +
    "nf amzn dsnp hulu hmax max atvp pcok itv iplayer complete german french english italian spanish hebrew"
  ).split(" "),
);
const ARTICLES = new Set(["a", "an", "the", "and"]);
/** In a name they mean little by themselves. */
const SMALL = new Set("in on of to for at by with from is it its no not my your our".split(" "));
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
const COUNTED = (
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen " +
  "sixteen seventeen eighteen nineteen twenty"
).split(" ");
const PARTS = new Set(["part", "pt", "chapter", "episode", "ep", "vol", "volume"]);
const YEAR = /^(?:19|20)\d{2}$/;

const BRACKETS = /\([^()]*\)|\[[^[\]]*\]/g;
/** "(2)" and "(Part 2)" tell episodes apart. Everything else in brackets is a remark. */
const PART_IN_BRACKETS =
  /^[([]\s*(?:(?:part|pt)\.?\s*)?(?:\d{1,2}(?:\s*of\s*\d{1,2})?|[ivx]+)\s*[)\]]$/i;
/** "The Mill ft. Ann Miller", also without brackets. */
const GUEST = /\s(?:ft\.?|feat\.)\s.*$/i;
const withoutRemarks = (name: string) =>
  name.replace(BRACKETS, (found) => (PART_IN_BRACKETS.test(found) ? ` ${found.slice(1, -1)} ` : " ")).replace(GUEST, ""); // prettier-ignore
/** "Place: The Name", "Place - The Name" and "The Name aka Another". */
const SEPARATOR = /\s*[:;|–—]\s*|\s+-\s+|\baka\b/i;

/** What stands between the names of several episodes. A name can have some of these too. */
const BETWEEN = [
  /\s+[-–—]\s+/,
  /\s*[+/;|]\s*|\s+&\s+/,
  /\s+[-–—]\s+|\s*[+/;|]\s*|\s+&\s+/,
  /\s+[-–—]\s+|\s*[+/;|,]\s*|\s+&\s+|\s+and\s+/i,
];

/** A short look ahead, often with the name of the video that it is about. */
const TEASER = /(?<!\p{L})teasers?(?!\p{L})/iu;

const isTellingName = (plain: string) => isTelling(plain.replaceAll(" ", ""));

interface Name {
  words: string[];
  numbers: string[];
}

function wordsOf(plain: string): Name {
  const words: string[] = [];
  const numbers: string[] = [];
  const all = plain.split(" ").filter(Boolean);
  for (const [i, word] of all.entries()) {
    const isPart = PARTS.has(all[i - 1] ?? "");
    const roman = isPart || word.length > 1 ? ROMAN.indexOf(word) + 1 : 0;
    const value = /^\d+$/.test(word) ? Number(word) : roman || (isPart ? COUNTED.indexOf(word) + 1 : 0); // prettier-ignore
    if (value > 0) numbers.push(String(value));
    else if (!ARTICLES.has(word) && !PARTS.has(word)) words.push(word);
  }
  return { words: [...new Set(words)], numbers: numbers.toSorted() };
}

/** The words of a whole name, and those of each of its parts, such as a place and a title. */
interface Forms {
  whole: Name;
  parts: Name[];
  isLater: boolean;
}

function formsOf(name: string, shows: string[]): Forms {
  const all = withoutRemarks(name).replace(/(?<!\p{L})w\/\s*/giu, "with ");
  // Whether it is a later look is compared by itself.
  const rest = all.replace(new RegExp(LATER, "giu"), " ");
  const clear = isTellingName(normalizeName(rest)) ? rest : all;
  const parts = clear
    .split(SEPARATOR)
    .map((part) => withoutShow(part, shows))
    .filter(isTellingName);
  return {
    whole: wordsOf(withoutShow(clear, shows)),
    parts: parts.length > 1 ? parts.map(wordsOf) : [],
    isLater: LATER.test(name),
  };
}

/** Different numbers mean another part. A year is often left out. */
function numbersFit(a: Name, b: Name): boolean {
  if (a.numbers.join() === b.numbers.join()) return true;
  const [x, y] = [a, b].map(({ numbers }) => numbers.filter((one) => !YEAR.test(one)).join());
  const hasYears = [a, b].every(({ numbers }) => numbers.some((one) => YEAR.test(one)));
  return x === y && !hasYears;
}

/** How many letters differ, where two that changed places count once, or `most + 1` when it is more than that. */
function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  let before = row;
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    for (let j = 2; j <= b.length; j++)
      if (i > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        next[j] = Math.min(next[j]!, before[j - 2]! + 1);
    if (Math.min(...next) > most) return most + 1;
    [before, row] = [row, next];
  }
  return row[b.length]!;
}

/** The word among these that a misspelled one is closest to. The first letter is hardly ever wrong. */
function closestWord(word: string, among: Iterable<string>, shortest: number): string | null {
  let best: string | null = null;
  let most = word.length < 9 ? 1 : 2;
  for (const other of among) {
    if (other[0] !== word[0] || Math.min(word.length, other.length) < shortest) continue;
    const letters = distance(word, other, most);
    if (letters > most) continue;
    best = other;
    most = letters - 1;
    if (most < 1) break;
  }
  return best;
}

/** The words of `a` that `b` does not have. */
const missing = (a: Name, b: Name): string[] => a.words.filter((word) => !b.words.includes(word));

/** The same words in any order, or the same letters, such as "Time Table" and "Timetable". */
function isSameName(a: Name, b: Name): boolean {
  if (a.numbers.join() !== b.numbers.join()) return false;
  if (a.words.length === 0 || b.words.length === 0) return false;
  if (a.words.length === b.words.length && missing(a, b).length === 0) return true;
  return a.words.join("") === b.words.join("");
}

interface Compared {
  /** 0 to 1: how much of both names is the same. Words that many episodes have count less. */
  score: number;
  isSame: boolean;
  /** The file has the listed name or a whole part of it: "The Red Mill" of "Harbor: The Red Mill". */
  isTitle: boolean;
  /** Such a part is in the name of the file, among other words. */
  isInside: boolean;
  /** Any part of the listed name is, also a single word such as a place. */
  isTouching: boolean;
  isLater: boolean;
  /** What each name has more than the other. */
  more: string[];
  less: string[];
}

function compare(file: Forms, listed: Forms, weigh: (word: string) => number): Compared | null {
  const [a, b] = [file.whole, listed.whole];
  if (a.words.length === 0 || !numbersFit(a, b)) return null;
  const [more, less] = [missing(a, b), missing(b, a)];
  // Most pairs have nothing in common.
  if (more.length === a.words.length && a.words.join("") !== b.words.join("")) return null;
  const sum = (words: string[]) => words.reduce((total, word) => total + weigh(word), 0);
  const [mine, theirs] = [sum(a.words), sum(b.words)];
  const isSame = isSameName(a, b);
  const isInside = (part: Name) =>
    part.words.length > 1 && missing(part, a).length === 0 && sum(part.words) >= mine * PART_FROM;
  return {
    score: 1 - (sum(more) + sum(less)) / (mine + theirs),
    isSame,
    isTitle: isSame || listed.parts.some((part) => isSameName(a, part)),
    isInside: listed.parts.some(isInside) || file.parts.some((part) => isSameName(part, b)),
    isTouching: listed.parts.some((part) => part.words.length > 0 && missing(part, a).length === 0),
    isLater: listed.isLater,
    more,
    less,
  };
}

/** From here on two names are the same one with small differences. */
const SAME_FROM = 0.75;
/** Enough when the number is the same too. */
const LIKELY_FROM = 0.4;

/** The least share of a file's words that a part of a listed name must explain. */
const PART_FROM = 0.35;

/** The shares of a season that agree and differ when its names are another translation. */
const AGREE_FROM = 0.25;
const DIFFER_FROM = 0.2;

type Match = { at: EpisodeNumber; year: string | undefined } & Compared;

const isWithin = (a: string[], b: string[]) => a.every((word) => b.includes(word));
/**
 * Whether one name explains more words of the file than another, or explains the same and has less
 * beside them: "The Mill", and not "Return to the Mill".
 */
const isCloser = (a: Match, b: Match): boolean =>
  isWithin(a.more, b.more) &&
  (a.more.length < b.more.length || (isWithin(a.less, b.less) && a.less.length < b.less.length));

/** The one that fits better than all others. */
const closest = (matches: Match[]): Match | undefined =>
  matches.find((one) => matches.every((other) => one === other || isCloser(one, other)));

const letters = (text: string) => text.replace(/[^\p{L}]/gu, "");
const isLatin = (text: string) => /\p{Script=Latin}/u.test(letters(text));

/** "The Mill Show - The One with the Wheel" is "The Mill": all up to the name of the show. */
function titleBeforeShow(title: string, shows: string[]): string | null {
  const text = textUpToShow(title, shows);
  const before = text === null ? "" : withoutShow(text, shows);
  return isTellingName(before) ? before : null;
}

/** The same as it is written, with the name of the show. */
function textUpToShow(title: string, shows: string[]): string | null {
  const parts = title.split(SEPARATOR).filter((part) => normalizeName(part));
  // In "Mills - The Red Mill - The Barn", the show has been named already.
  if (parts.some((part) => withoutShow(part, shows) === "")) return null;
  const isEnd = parts.map((part) => {
    const plain = normalizeName(part);
    return shows.some((show) => plain.endsWith(` ${show}`) || plain.endsWith(` ${show}s`));
  });
  const last = isEnd.indexOf(true);
  if (last < 0 || last === parts.length - 1 || last !== isEnd.lastIndexOf(true)) return null;
  return parts.slice(0, last + 1).join(" - ");
}

/** "Harbor/Show - Harbor - The Mill" is "The Mill": the folder tells that "Harbor" is no part of it. */
function titleAfterFolder(path: string, title: string, shows: string[]): string | null {
  const folder = normalizeName(splitPath(path).folders.at(-1) ?? "");
  const parts = title.split(SEPARATOR).filter((part) => withoutShow(part, shows));
  if (parts.length < 2 || !folder || normalizeName(parts[0]!) !== folder) return null;
  const rest = withoutShow(parts.slice(1).join(" - "), shows);
  return rest.includes(" ") && isTellingName(rest) ? rest : null;
}

/** The text in lower case and without punctuation, but with the article that it begins with. */
const withArticle = (text: string) => normalizeName(`x ${text}`).slice(2);

/** The article in front of the first `plain` name in a text, or null without that name. */
function articleBefore(text: string, plain: string): string | null {
  const [before, ...after] = ` ${withArticle(text)} `.split(` ${plain} `);
  if (after.length === 0) return null;
  return /(?:^| )(the|an|a)$/.exec(before!)?.[1] ?? "";
}

/** The years in brackets, which tell films of one name apart. */
const yearsIn = (name: string): number[] =>
  (name.match(BRACKETS) ?? []).map((one) => one.slice(1, -1).trim()).filter((one) => YEAR.test(one)).map(Number); // prettier-ignore

/** "Season 2", "(S2)" and "Seasons 1-3", for videos about other series. "S1 Ep1" is no season. */
const SEASONS =
  /(?<![\p{L}\d'’])(?:seasons?\s*|s)\d{1,2}(?!\d)(?:\s*(?:[-–&,+]|and)\s*(?:seasons?\s*|s)?\d{1,2}(?!\d))*(?![ ,]*e(?:p|pisode)?\.? *\d)/iu;

/** The seasons that a name is about, and the name without them. */
function seasonsIn(name: string): { seasons: string; rest: string } {
  const found = SEASONS.exec(name)?.[0] ?? "";
  const numbers = (found.match(/\d+/g) ?? []).map(Number);
  const [first = 0, last = 0] = numbers;
  const all = /\d\s*[-–]\s*\D*\d/.test(found) && last > first
    ? Array.from({ length: last - first + 1 }, (_, i) => first + i)
    : numbers; // prettier-ignore
  return { seasons: all.join(), rest: found ? name.replace(found, " ") : name };
}

/** Whether two names have years, and all of them differ by more than `most`. */
const isOtherYear = (a: number[], b: number[], most: number): boolean =>
  a.length > 0 && b.length > 0 && !a.some((x) => b.some((y) => Math.abs(x - y) <= most));

const digitsOf = (name: string) => (name.match(/\d+/g) ?? []).join();

/**
 * The episodes whose names are the show's own name twice, or only a number, such as "300". Usually
 * such names say nothing, so nothing else may be in the name of the file. Also those whose names
 * have the same words in another place: "Mill Teaser - The Harbor" of the show "Mill Stories" is
 * "The Harbor (Teaser)".
 */
function oddNames(episodes: readonly EpisodeInfo[], paths: readonly string[], shows: string[]) {
  const titleOf = (path: string) => ` ${splitPath(path).stem}`.replace(RELEASE, "").trim();
  const bareOf = (name: string) => normalizeName(name.replace(BRACKETS, " "));
  const numberIn = (path: string) => {
    const rest = withoutShow(bareOf(titleOf(path)), shows);
    return /^\d+$/.test(rest) && rest !== bareOf(titleOf(path)) ? rest : null;
  };
  const ofShow = new Set(
    shows.flatMap((show) => [...show.split(" "), `${show.split(" ").at(-1)}s`]),
  );
  /** All words, also those in brackets, except those of the show. */
  const ownWords = (name: string): Name => {
    const { words, numbers } = wordsOf(normalizeName(name));
    return { words: words.filter((word) => !ofShow.has(word)), numbers };
  };
  const listed = episodes.filter(({ name }) => name);
  const numbered = listed.filter(({ name }) => /^\d+$/.test(withoutShow(name!, shows)));
  /** Then the numbers count the videos. */
  const isCounting =
    numbered.length * 4 > listed.length ||
    paths.filter((path) => numberIn(path) !== null).length * 2 > paths.length;

  const showWords = new Set(
    shows.flatMap((show) => wordsOf(show).words.map((word) => word.replace(/s$/, ""))),
  );
  /** The number that is all of a name such as "Episode 3" or "Episode Three". */
  const numberOf = (name: string): number | null => {
    const { words, numbers } = wordsOf(normalizeName(name));
    return words.length === 0 && numbers.length === 1 ? Number(numbers[0]) : null;
  };
  /** Seasons in which most names are only the numbers of the episodes, so the rest fit theirs too. */
  const numberedSeasons = new Set(
    [...new Set(episodes.map(({ season }) => season))].filter((season) => {
      const all = episodes.filter((one) => one.season === season);
      const same = all.filter(({ name, episode }) => name === null || numberOf(name) === episode);
      return season > 0 && same.length * 2 > all.length;
    }),
  );
  /** "Show - Episode 3", also with a title after it, where the list mostly has no titles. */
  const countedOne = (path: string, bare: string): EpisodeInfo[] => {
    const [, before = "", word, rest] = /^(?:(.*) )?episode (\S+)(?: (.*))?$/.exec(bare) ?? [];
    const number = word === undefined ? null : numberOf(`episode ${word}`);
    if (number === null) return [];
    // Other words can be about the episode, such as "Making of".
    if (!wordsOf(before).words.every((one) => showWords.has(one.replace(/s$/, "")))) return [];
    const named = rest ? listed.filter(({ name }) => normalizeName(name!) === rest) : [];
    if (named.length > 0) return named;
    const found = episodes.filter(
      ({ season, episode, name }) =>
        (name !== null && numberOf(name) === number) ||
        (episode === number && numberedSeasons.has(season)),
    );
    const season = SEASON_FOLDER.exec(splitPath(path).folders.at(-1)?.trim() ?? "")?.[1];
    return season === undefined ? found : found.filter((one) => one.season === Number(season));
  };
  const byWords = listed.map((one) => ({ one, own: ownWords(one.name!) }));

  return (path: string): EpisodeNumber | null => {
    const title = titleOf(path);
    const bare = bareOf(title);
    const number = numberIn(path);
    const isTwice = withoutShow(bare, shows) === "" && !shows.includes(bare.replace(/s$/, ""));
    let same: EpisodeInfo[] = [];
    if (number !== null && !isCounting)
      same = numbered.filter(({ name }) => withoutShow(name!, shows) === number);
    else if (isTwice)
      same = listed.filter(
        ({ name }) => bareOf(name!) === bare && digitsOf(name!) === digitsOf(title),
      );
    if (same.length === 0) same = countedOne(path, bare);
    if (same.length === 0) {
      const own = ownWords(title);
      if (own.words.length > 1)
        same = byWords.filter((other) => isSameName(own, other.own)).map(({ one }) => one);
    }
    return same.length === 1 ? { season: same[0]!.season, episode: same[0]!.episode } : null;
  };
}

/** "Mills" is a part of the name of the show "The Old Mills". Files often have only such a part. */
const isPartOfShow = (title: string, shows: string[]): boolean => {
  const plain = normalizeName(title);
  return shows.some((show) =>
    [show, `${show}s`].some((name) => ` ${name} `.includes(` ${plain} `)),
  );
};

/** All that follows the numbers in the name of a file, without what describes the copy. */
function restAfterNumbers(path: string): string {
  const { stem } = splitPath(path);
  const found = episodeNumbersIn(path);
  if (!found) return "";
  return normalizeName(` ${stem.slice(found.index + found[0].length)}`.replace(RELEASE, ""));
}

/** What the name of a file says beside the numbers, the most certain first. */
function titlesOf(path: string, shows: string[]): { after: string | null; before: string | null } {
  const { stem } = splitPath(path);
  const found = episodeNumbersIn(path);
  if (!found) return { after: null, before: null };
  const clean = (text: string) => {
    const words = ` ${text}`.replace(RELEASE, "").trim().split(/[\s_]+|\.(?=\S)/); // prettier-ignore
    while (words.length > 0 && NOISE.has(normalizeName(words.at(-1)!))) words.pop();
    const title = words.join(" ").replace(/^[\s._–—-]+/, "");
    const key = withoutShow(withoutRemarks(title), shows);
    const isNoise = key.split(" ").every((word) => NOISE.has(word));
    return isTellingName(key) && !isNoise && !shows.includes(key.replace(/s$/, "")) ? title : null;
  };
  const rest = textAfterNumbers(stem, found);
  // "S01E02-GRP" has the group that made the copy, and not a title.
  const isGroup = /^-[A-Za-z0-9]+$/.test(rest);
  return { after: isGroup ? null : clean(rest), before: clean(stem.slice(0, found.index)) };
}

const YEAR_OF_SEASON =
  /^(?:season|series|staffel|saison|temporada|עונה)[ ._-]*\d+[ ._-]*[([]((?:19|20)\d{2})[)\]]$/i;
/** The year in the name of a season's folder, such as "Series 12 (2014)". */
const yearOf = (path: string): string | undefined =>
  YEAR_OF_SEASON.exec(splitPath(path).folders.at(-1)?.trim() ?? "")?.[1];

type Placed = Pick<
  VideoFile,
  "path" | "season" | "episode" | "episodeEnd" | "needsReview" | "reviewReason"
>;

/** What `place` changes about a video, or null when it is saved like that already. */
export function changeByName(file: Placed, place: NamedPlace): NamedPlace | null {
  const { season, episode, reason } = place;
  const isThere =
    file.season === season &&
    file.episode === episode &&
    // Claude can know that a video without numbers has several episodes.
    (file.episodeEnd === place.episodeEnd ||
      (place.episodeEnd === null && !parseEpisode(file.path)));
  if (!isThere) return place;
  // It was moved there before, and may have been confirmed since.
  if (reason === "other-number") return null;
  const isOpen = file.needsReview && SETTLED_BY_NAME.has(file.reviewReason);
  if (reason === null) return isOpen ? { ...place, episodeEnd: file.episodeEnd } : null;
  return file.needsReview ? null : place;
}

/**
 * The place of a video whose name says nothing about its episode, when it has the numbers in its
 * file name. It is on the review list for a name that it had before it was renamed.
 */
export function placeByNumber(file: Placed): NamedPlace | null {
  const numbers = NAME_REASONS.has(file.reviewReason) ? parseEpisode(file.path) : null;
  if (!numbers) return null;
  const { season, episode, episodeEnd } = numbers;
  const isThere =
    file.season === season && file.episode === episode && file.episodeEnd === episodeEnd;
  return isThere ? { season, episode, episodeEnd, reason: null } : null;
}

/** Whether `place` only adds episodes to the one that a video has. */
export function isWider(
  file: Pick<VideoFile, "season" | "episode" | "episodeEnd">,
  { season, episode, episodeEnd }: Pick<NamedPlace, "season" | "episode" | "episodeEnd">,
): boolean {
  return (
    file.episode !== null &&
    file.episodeEnd === null &&
    episodeEnd !== null &&
    file.season === season &&
    file.episode >= episode &&
    file.episode <= episodeEnd
  );
}

/** Whether a person has to look at a video, after its name was compared. */
export function reviewByName(
  { needsReview, reviewReason }: Pick<VideoFile, "needsReview" | "reviewReason">,
  reason: NamedPlace["reason"],
): Pick<VideoFile, "needsReview" | "reviewReason"> {
  // A doubt about the series itself is more important.
  if (needsReview && !SETTLED_BY_NAME.has(reviewReason)) return { needsReview, reviewReason };
  return { needsReview: reason !== null, reviewReason: reason };
}

/** Several episodes in a row. */
type Run = EpisodeNumber & { episodeEnd: number };

/** Minutes of the longest episode and of all together, or null when one is not known. */
interface Minutes {
  longest: number | null;
  total: number | null;
}

function minutesOf(episodes: readonly EpisodeInfo[]): Minutes {
  const minutes = episodes.map(({ runtimeMinutes }) => runtimeMinutes || null);
  if (!minutes.every((each) => each !== null)) return { longest: null, total: null };
  return { longest: Math.max(...minutes), total: minutes.reduce((sum, each) => sum + each, 0) };
}

/** A story in several episodes: "The Mill: Chapter One", "The Mill: Chapter Two" and so on. */
type Story = Run & Minutes;

/** "The Mill: Chapter One", "The Mill, Part 1", "The Mill (1)". */
const CHAPTER = /^(.+?)[\s:,;(–—-]+(?:(?:part|pt|chapter|episode)\b[\s.:]*|(?<=\())(\w+)\)?$/i;

/** The stories whose chapters follow each other from the first, by name. A name can have several. */
function storiesOf(episodes: readonly EpisodeInfo[], shows: string[]): Map<string, Story[]> {
  const chapters = new Map(
    episodes.flatMap((one) => {
      const [, name = "", part = ""] = CHAPTER.exec(one.name?.trim() ?? "") ?? [];
      const plain = withoutShow(name, shows);
      const number = Number(wordsOf(`part ${normalizeName(part)}`).numbers[0]);
      return number > 0 && isTellingName(plain) ? [[episodeKey(one), { one, plain, number }]] : [];
    }),
  );
  const found = new Map<string, Story[]>();
  for (const { one, plain, number } of chapters.values()) {
    if (number !== 1) continue;
    const story = [one];
    for (;;) {
      const next = chapters.get(
        episodeKey({ season: one.season, episode: one.episode + story.length }),
      );
      if (next?.plain !== plain || next.number !== story.length + 1) break;
      story.push(next.one);
    }
    if (story.length < 2) continue;
    found.set(plain, [
      ...(found.get(plain) ?? []),
      {
        season: one.season,
        episode: one.episode,
        episodeEnd: one.episode + story.length - 1,
        ...minutesOf(story),
      },
    ]);
  }
  return found;
}

/** Sources round the minutes of short episodes, so a story can be a good deal shorter or longer. */
const LONGEST_STORY = 1.5;

/** Whether a video is as long as a whole story or as one chapter. Null when that is not clear. */
function lengthOf(video: NamedVideo, { longest, total }: Minutes): "story" | "chapter" | null {
  if (!video.durationSeconds || longest === null || total === null) return null;
  const minutes = video.durationSeconds / 60;
  if (minutes < (longest + total) / 2) return "chapter";
  return minutes <= total * LONGEST_STORY ? "story" : null;
}

/** Files with as many episodes can differ by this share in length. */
const SAME_LENGTH = 0.1;

/** The share of the letters that can differ between two spellings of one name. */
const TYPOS = 0.2;

/** A name to compare letter by letter. */
interface Spelled {
  numbers: string;
  letters: string;
}
const spelled = (plain: string): Spelled => ({
  numbers: wordsOf(plain).numbers.join(),
  letters: plain.replaceAll(" ", ""),
});

/** "Hike and Eek!" and "Hide and Eek!", but not "The Mill 1" and "The Mill 2". */
function isAlike(a: Spelled, b: Spelled): boolean {
  if (a.numbers !== b.numbers) return false;
  const most = Math.floor(Math.max(a.letters.length, b.letters.length) * TYPOS);
  return distance(a.letters, b.letters, most) <= most;
}

type Verdict =
  | { is: "place"; place: NamedPlace }
  /** Several episodes fit equally well. */
  | { is: "open"; matches: Match[]; otherwise: NamedPlace | null }
  | { is: "nothing" };

/**
 * The places of all videos of one series whose names say something, by ID. A video without a word
 * about its episode is left out, and so is one without numbers whose name fits no episode.
 */
export function placesByName(
  names: readonly (string | null | undefined)[],
  episodes: EpisodeInfo[],
  videos: readonly NamedVideo[],
): Map<string, NamedPlace> {
  const shows = showsFrom(names);
  // All that is compared again and again is prepared once, because a series can have thousands of
  // videos and episodes.
  const listed = episodes.flatMap((one) =>
    one.name && isTellingName(normalizeName(one.name))
      ? [
          {
            at: { season: one.season, episode: one.episode },
            year: one.airDate?.slice(0, 4),
            name: one.name,
            forms: formsOf(one.name, shows),
            plain: withoutShow(one.name, shows),
            spelled: spelled(withoutShow(withoutRemarks(one.name), shows)),
          },
        ]
      : [],
  );
  // Without a list, only the videos of a set such as season 1.5 have a place.
  const isInSet = ({ path }: NamedVideo) => isSplitSeason(parseEpisode(path)?.season ?? 0);
  if (episodes.length === 0 && !videos.some(isInSet)) return new Map();
  const byNumber = new Map(listed.map((one) => [episodeKey(one.at), one]));
  const counts = new Map<string, number>();
  /** Where in the list each word is, and each name written as one word. */
  const withWord = new Map<string, number[]>();
  const asOneWord = new Map<string, number[]>();
  const addTo = (places: Map<string, number[]>, key: string, n: number) => {
    const known = places.get(key);
    if (known) known.push(n);
    else places.set(key, [n]);
  };
  for (const [n, { forms }] of listed.entries()) {
    const { words } = forms.whole;
    for (const word of words) {
      counts.set(word, (counts.get(word) ?? 0) + 1);
      addTo(withWord, word, n);
    }
    addTo(asOneWord, words.join(""), n);
  }
  const weights = new Map<string, number>();
  const weigh = (word: string): number => {
    const known = weights.get(word);
    if (known !== undefined) return known;
    const weight =
      Math.log(1 + listed.length / (counts.get(word) ?? 1)) * (SMALL.has(word) ? 0.1 : 1);
    weights.set(word, weight);
    return weight;
  };

  /** The words as the list has them, where there is only a small difference. */
  const spellings = new Map<string, string>();
  const spell = (word: string): string => {
    const known = spellings.get(word) ?? (counts.has(word) ? word : (closestWord(word, counts.keys(), 5) ?? word)); // prettier-ignore
    spellings.set(word, known);
    return known;
  };
  /** A single word can be another one: "The Money" is not "The Monkey". */
  const spellAll = (name: Name) => (name.words.length > 1 ? respell(name, spell) : name);
  const respell = (name: Name, how: (word: string) => string): Name => ({
    words: [...new Set(name.words.map(how))],
    numbers: name.numbers,
  });
  /** `own` is the episode that has the number. There, more words count as misspelled. */
  const matchesOf = (title: string, own?: EpisodeNumber): Match[] => {
    const key = `${own ? episodeKey(own) : ""}/${title}`;
    const known = recent.get(key);
    if (known) return known;
    // One video asks for the same few names many times. More would only fill the memory.
    if (recent.size >= 50) recent.clear();
    const found = findMatches(title, own);
    recent.set(key, found);
    return found;
  };
  const recent = new Map<string, Match[]>();
  const findMatches = (title: string, own?: EpisodeNumber): Match[] => {
    const { whole, parts } = formsOf(title, shows);
    const formsBy = (how: (word: string) => string): Forms => ({
      whole: respell(whole, how),
      parts: parts.map((part) => respell(part, how)),
      isLater: false,
    });
    const usual = { whole: spellAll(whole), parts: parts.map(spellAll), isLater: false };
    const ownKey = own && episodeKey(own);
    // All others have nothing in common with it.
    const near = new Set(usual.whole.words.flatMap((word) => withWord.get(word) ?? []));
    for (const n of asOneWord.get(usual.whole.words.join("")) ?? []) near.add(n);
    if (ownKey !== undefined)
      for (const [n, { at }] of listed.entries()) if (episodeKey(at) === ownKey) near.add(n);
    const inOrder = [...near].toSorted((a, b) => a - b);
    return inOrder.flatMap((n) => {
      const { at, year, forms } = listed[n]!;
      const { words } = forms.whole;
      const isOwn = ownKey !== undefined && episodeKey(at) === ownKey;
      const mine = isOwn
        ? formsBy((word) => (words.includes(word) ? word : (closestWord(word, words, 4) ?? word)))
        : usual;
      const compared = compare(mine, forms, weigh);
      return compared ? [{ at, year, ...compared }] : [];
    });
  };
  const isStrong = ({ isTitle, isInside, score }: Match) =>
    isTitle || isInside || score >= SAME_FROM;
  const hasLater = listed.some(({ forms }) => forms.isLater);
  /** Also a folder can say it. */
  const saysLater = (path: string) => hasLater && LATER.test(path);
  const place = (at: EpisodeNumber, reason: NamedPlace["reason"], end: number | null = null) =>
    ({ is: "place", place: { ...at, episodeEnd: end, reason } }) as const;

  /** One file with several episodes: "The Mill + The Barn". */
  const placeRun = (path: string, title: string, first: EpisodeNumber, end: number): Verdict => {
    const isInside = ({ at }: Match) =>
      at.season === first.season && at.episode >= first.episode && at.episode <= end;
    if (matchesOf(title).some((one) => isInside(one) && one.score >= LIKELY_FROM))
      return place(first, null, end);
    const titles = title.split(/\s*[+&/,]\s*|\s+-\s+|\s+and\s+/i).filter(Boolean);
    const found = titles.map((one) =>
      closest(
        matchesOf(one).filter((match) => isStrong(match) && match.isLater === saysLater(path)),
      ),
    );
    if (found.some((one) => one && isInside(one))) return place(first, null, end);
    const start = found[0]?.at;
    const isRun =
      start !== undefined &&
      found.length === end - first.episode + 1 &&
      found.every(
        (one, i) => one?.at.season === start.season && one.at.episode === start.episode + i,
      );
    return isRun
      ? place(start, "other-number", start.episode + found.length - 1)
      : { is: "nothing" };
  };

  /**
   * The episodes that a file names one after another, although it has one number or none:
   * "1x02 - The Mill - The Barn". Each part must be the name of one, and they must be in a row.
   */
  const runIn = (path: string, title: string, own: EpisodeNumber | null): Run | null => {
    const later = saysLater(path);
    const strong = matchesOf(title).filter((one) => one.isLater === later);
    if (strong.some((one) => one.isSame)) return null;
    let runs =
      BETWEEN.map((between) =>
        runsOf(
          title.split(between).filter((part) => isTellingName(withoutShow(part, shows))),
          later,
        ),
      ).find((found) => found.length > 0) ?? runsTogether(title, later);
    if (runs.length === 0) runs = runsAlike(title, later);
    const year = yearOf(path);
    const narrow = [
      (run: Run) => year !== undefined && byNumber.get(episodeKey(run))?.year === year,
      (run: Run) => own !== null && episodeKey(run) === episodeKey(own),
      (run: Run) => own !== null && run.season === own.season,
    ];
    return (
      narrow
        .map((fits) => runs.filter(fits))
        .concat([runs])
        .find((found) => found.length === 1)?.[0] ?? null
    );
  };

  /** Files that hold several episodes for certain tell how long such a file is in this series. */
  const hasUsualLength = ({ durationSeconds }: NamedVideo, count: number): boolean =>
    videos.some((other) => {
      const at = places.get(other.id);
      if (!at?.episodeEnd || at.episodeEnd - at.episode + 1 !== count) return false;
      if (!durationSeconds || !other.durationSeconds) return false;
      return Math.abs(other.durationSeconds / durationSeconds - 1) <= SAME_LENGTH;
    });

  const airedOn = new Map<string, EpisodeInfo[]>();
  for (const one of episodes)
    if (one.airDate) airedOn.set(one.airDate, [...(airedOn.get(one.airDate) ?? []), one]);

  /**
   * The same when the list has another name for some of the parts: "The Mill - The Shed" where it
   * has "The Mill" and "The Barn". Those must then be all that came out on that day, in the order
   * of the file, and the length must not be that of a single episode.
   */
  const dayIn = (video: NamedVideo): Run | null => {
    const { after, before } = titlesOf(video.path, shows);
    const title = after ?? before;
    if (title === null) return null;
    const later = saysLater(video.path);
    for (const between of BETWEEN) {
      const parts = title.split(between).filter((part) => isTellingName(withoutShow(part, shows)));
      if (parts.length < 2) continue;
      const hits = parts.map((part) =>
        matchesOf(part).filter((one) => isStrong(one) && one.isLater === later),
      );
      const runs = [...airedOn.values()].flatMap((day): Run[] => {
        const all = day.toSorted((a, b) => a.episode - b.episode);
        const [first] = all;
        if (!first || first.season === 0 || all.length !== parts.length) return [];
        const isRow = all.every(
          (one, i) =>
            one.season === first.season &&
            one.episode === first.episode + i &&
            byNumber.has(episodeKey(one)),
        );
        if (!isRow) return [];
        // Some lists have the length of the whole file for each of its episodes.
        if (lengthOf(video, minutesOf(all)) === "chapter" && !hasUsualLength(video, all.length))
          return [];
        const named = hits.filter((found, i) =>
          found.some(({ at, isTitle }) => isTitle && episodeKey(at) === episodeKey(all[i]!)),
        );
        // A part with the name of an episode of another day is not only another name.
        const isOther = hits.some((found) => found.length > 0 && !named.includes(found));
        if (isOther || named.length * 2 < parts.length) return [];
        const { season, episode } = first;
        return [{ season, episode, episodeEnd: episode + parts.length - 1 }];
      });
      if (runs.length > 0) return runs.length === 1 ? runs[0]! : null;
    }
    return null;
  };

  const runsOf = (parts: string[], later: boolean): Run[] => {
    if (parts.length < 2) return [];
    const hits = parts.map((part) => {
      const strong = matchesOf(part).filter((one) => isStrong(one) && one.isLater === later);
      const titled = strong.filter((one) => one.isTitle);
      return new Set((titled.length > 0 ? titled : strong).map(({ at }) => episodeKey(at)));
    });
    if (hits.some((found) => found.size === 0)) return [];
    return listed.flatMap(({ at }) => {
      for (let length = parts.length; length > 1; length--) {
        const keys = Array.from({ length }, (_, i) =>
          episodeKey({ season: at.season, episode: at.episode + i }),
        );
        const inRun = hits.map((found) => keys.filter((key) => found.has(key)));
        // A part such as the place can belong to all of them, but each needs one of its own.
        if (
          inRun.every((found) => found.length > 0) &&
          keys.every((key) => inRun.some((found) => found.length === 1 && found[0] === key))
        )
          return [{ ...at, episodeEnd: at.episode + length - 1 }];
      }
      return [];
    });
  };

  /**
   * The same when some of the names are only spelled in another way, more than a single name could
   * be: the others are right there beside them.
   */
  const runsAlike = (title: string, later: boolean): Run[] => {
    for (const between of BETWEEN) {
      const parts = title.split(between).filter((part) => isTellingName(withoutShow(part, shows)));
      if (parts.length < 2) continue;
      const plain = parts.map((part) => spelled(withoutShow(withoutRemarks(part), shows)));
      const titled = parts.map(
        (part) =>
          new Set(
            matchesOf(part)
              .filter((one) => one.isTitle && one.isLater === later)
              .map(({ at }) => episodeKey(at)),
          ),
      );
      // One of them at least must have its very name.
      if (titled.every((found) => found.size === 0)) continue;
      const runs = listed.flatMap(({ at }): Run[] => {
        const row = parts.map((_, i) =>
          byNumber.get(episodeKey({ season: at.season, episode: at.episode + i })),
        );
        let known = 0;
        for (const [i, one] of row.entries()) {
          if (!one || one.forms.isLater !== later) return [];
          if (titled[i]!.has(episodeKey(one.at))) known++;
          else if (titled[i]!.size > 0 || !isAlike(plain[i]!, one.spelled)) return [];
        }
        return known > 0 ? [{ ...at, episodeEnd: at.episode + parts.length - 1 }] : [];
      });
      if (runs.length > 0) return runs;
    }
    return [];
  };

  /**
   * The episode that a file has only a part of: "The Mill, Part 1" where the list has just "The
   * Mill". When the list has a part of it too, the number of the part decides.
   */
  const wholeOf = (title: string, later: boolean): EpisodeNumber | null => {
    const [, name] = CHAPTER.exec(title.trim()) ?? [];
    if (!name || !isTellingName(withoutShow(name, shows))) return null;
    const { words, numbers } = spellAll(formsOf(name, shows).whole);
    const same = listed.filter(
      ({ forms: { whole, isLater } }) =>
        isLater === later && isSameName({ words, numbers }, { words: whole.words, numbers }),
    );
    const [one] = same;
    return same.length === 1 && one!.forms.whole.numbers.join() === numbers.join() ? one!.at : null;
  };

  /** The names of each two episodes in a row. */
  const pairs = listed.flatMap(({ at, forms }) => {
    const next = byNumber.get(episodeKey({ season: at.season, episode: at.episode + 1 }))?.forms;
    if (!next || forms.isLater !== next.isLater) return [];
    if (forms.whole.words.length === 0 || next.whole.words.length === 0) return [];
    const both: Name = {
      words: [...new Set([...forms.whole.words, ...next.whole.words])],
      numbers: [...forms.whole.numbers, ...next.whole.numbers].toSorted(),
    };
    return [{ at, both, isLater: forms.isLater }];
  });

  /** The same for two names without anything between them. */
  const runsTogether = (title: string, later: boolean): Run[] => {
    const whole = spellAll(formsOf(title, shows).whole);
    return pairs.flatMap(({ at, both, isLater }) =>
      isLater === later && isSameName(whole, both) ? [{ ...at, episodeEnd: at.episode + 1 }] : [],
    );
  };

  /** Numbers that a file has for each of its episodes are clear, also when its names fit none. */
  const judge = (video: NamedVideo): Verdict => {
    const verdict = judgeName(video);
    const numbers = verdict.is === "nothing" && numbersEach(video.path) ? parseEpisode(video.path) : null; // prettier-ignore
    if (!numbers) return verdict;
    return place({ season: numbers.season, episode: numbers.episode }, null, numbers.episodeEnd);
  };

  const judgeName = (video: NamedVideo): Verdict => {
    const numbers = parseEpisode(video.path);
    if (!numbers) return { is: "nothing" };
    const own = { season: numbers.season, episode: numbers.episode };
    // No list has such a season, so a name that it has elsewhere is that of another episode.
    if (isSplitSeason(own.season)) return place(own, null, numbers.episodeEnd);
    if (listed.length === 0) return { is: "nothing" };
    const { after, before } = titlesOf(video.path, shows);
    // A name such as ".380" says nothing by itself, but it does beside the number of its episode.
    const rest = restAfterNumbers(video.path);
    const isNumber = /^\d+$/.test(rest) && Number(rest) !== own.episode;
    if (isNumber && numbers.episodeEnd === null) {
      const listedOwn = episodes.find((one) => episodeKey(one) === episodeKey(own))?.name;
      if (listedOwn && normalizeName(listedOwn) === rest) return place(own, null);
    }
    if (after === null && before !== null && isPartOfShow(before, shows)) {
      // Before 0.9.56, such a file went to the episode that has the name of the show.
      const { season, episode } = video;
      const isMoved =
        season !== null &&
        episode !== null &&
        numbers.episodeEnd === null &&
        episodeKey({ season, episode }) !== episodeKey(own) &&
        matchesOf(before).some(
          ({ at, isTitle }) => isTitle && episodeKey(at) === episodeKey({ season, episode }),
        );
      return isMoved ? place(own, null) : { is: "nothing" };
    }
    const title = after ?? before;
    if (title === null) return { is: "nothing" };
    if (numbers.episodeEnd !== null) return placeRun(video.path, title, own, numbers.episodeEnd);
    const run = runIn(video.path, title, own);
    if (run) {
      const { episodeEnd, ...first } = run;
      return place(
        first,
        episodeKey(first) === episodeKey(own) ? null : "other-number",
        episodeEnd,
      );
    }
    const whole = wholeOf(title, saysLater(video.path));
    if (whole) return place(whole, episodeKey(whole) === episodeKey(own) ? null : "other-number");
    const isOwn = ({ at }: Match) => episodeKey(at) === episodeKey(own);
    const matches = matchesOf(title, own);
    const mine = matches.find(isOwn);
    if (mine && isStrong(mine)) return place(own, null);
    const wantsLater = saysLater(video.path);
    const year = yearOf(video.path);
    const fitting = matches.filter((one) => one.isLater === wantsLater);
    const ofYear = fitting.filter((one) => year !== undefined && one.year === year);
    // With the right year, a part such as the place is enough.
    const near = ofYear.some(isStrong) ? ofYear.filter(isStrong) : ofYear.filter((one) => one.isTouching); // prettier-ignore
    const strong = near.length > 0 ? near : fitting.filter(isStrong);
    const [same, titled] = [
      strong.filter((one) => one.isSame),
      strong.filter((one) => one.isTitle),
    ];
    const best = same.length > 0 ? same : titled.length > 0 ? titled : strong;
    // Without the very title elsewhere, something in common is enough for the same number.
    if (
      titled.length === 0 &&
      near.length === 0 &&
      mine &&
      (mine.score >= LIKELY_FROM || mine.isTouching)
    )
      return place(own, null);
    // What is in brackets can tell two of one name apart, such as the place.
    const among = matchesOf(title.replace(/[()[\]]/g, " ")).filter(({ at }) =>
      best.some((one) => one.at === at),
    );
    const one = closest(best) ?? closest(among);
    if (one) return place(one.at, "other-number");
    // What stands before the numbers is mostly another name of the show.
    const listedName = after === null ? undefined : byNumber.get(episodeKey(own))?.name;
    // Every source numbers the specials in its own way.
    const isDifferent =
      listedName !== undefined && own.season > 0 && isLatin(title) === isLatin(listedName);
    const otherwise = isDifferent
      ? { ...own, episodeEnd: null, reason: "other-name" as const }
      : null;
    if (best.length > 0) return { is: "open", matches: best, otherwise };
    return otherwise ? { is: "place", place: otherwise } : { is: "nothing" };
  };

  const keysOf = ({ season, episode, episodeEnd }: NamedPlace) =>
    Array.from({ length: (episodeEnd ?? episode) - episode + 1 }, (_, i) =>
      episodeKey({ season, episode: episode + i }),
    );
  const places = new Map<string, NamedPlace>();
  const open = new Map<string, Extract<Verdict, { is: "open" }>>();
  const unnumbered: NamedVideo[] = [];
  // Their numbers are not those of the list, so all that follows would be misled by them.
  const repeats = hasLater
    ? videos.flatMap((video) => {
        const numbers = parseEpisode(video.path);
        if (!numbers || numbers.episodeEnd !== null || isSplitSeason(numbers.season)) return [];
        if (!isAmongRepeats(video.path, shows)) return [];
        const { id, path, season, episode, isByHand } = video;
        const known = isByHand && season !== null && episode !== null ? { season, episode } : null;
        return [{ id, path, season: numbers.season, episode: numbers.episode, known }];
      })
    : [];
  const isRepeat = new Set(repeats.map(({ id }) => id));
  const likenessesOf = (path: string) => {
    const { after, before } = titlesOf(path, shows);
    const title = after ?? before;
    if (title === null) return [];
    // "Harbor Revisited" has nothing but the place.
    const isTouching = (one: Match) => one.isTouching || one.less.length === 0;
    const found = matchesOf(title);
    const keys = new Set(found.map(({ at }) => episodeKey(at)));
    // The place can also be in brackets: "The Red Mill (Harbor)".
    const inBrackets = matchesOf(title.replace(/[()[\]]/g, " ")).filter(isTouching);
    return [
      ...found.map((one) => ({
        ...one,
        isStrong: isStrong(one),
        isTouching:
          isTouching(one) || inBrackets.some(({ at }) => episodeKey(at) === episodeKey(one.at)),
      })),
      ...inBrackets
        .filter(({ at }) => !keys.has(episodeKey(at)))
        .map((one) => ({ ...one, isStrong: false, isTitle: false, isTouching: true })),
    ];
  };
  for (const [id, { at, isSure }] of placeRepeats(repeats, episodes, likenessesOf))
    places.set(id, { ...at, episodeEnd: null, reason: isSure ? null : "other-number" });
  for (const { id, season, episode } of repeats)
    if (!places.has(id) && byNumber.has(episodeKey({ season, episode })))
      places.set(id, { season, episode, episodeEnd: null, reason: "other-name" });
  for (const video of videos) {
    if (isRepeat.has(video.id)) continue;
    if (!parseEpisode(video.path)) unnumbered.push(video);
    const verdict = judge(video);
    if (verdict.is === "place") places.set(video.id, verdict.place);
    else if (verdict.is === "open") open.set(video.id, verdict);
  }

  // Where several episodes have one name, another video can have the first of them already.
  const taken = new Set(
    [...places.values()].flatMap((one) => (one.reason === "other-name" ? [] : keysOf(one))),
  );
  for (const [id, { matches, otherwise }] of open) {
    const left = matches.filter(({ at }) => !taken.has(episodeKey(at)));
    const { season } = parseEpisode(videos.find((video) => video.id === id)!.path)!;
    const inSeason = left.filter(({ at }) => at.season === season);
    const one = closest(left) ?? closest(inSeason);
    if (one) places.set(id, { ...one.at, episodeEnd: null, reason: "other-number" });
    else if (otherwise) places.set(id, otherwise);
  }

  // Files with several episodes, of which the list has some under another name. No other video may
  // be one of those.
  const placed = videos.map((video) => {
    const at = (video.isByHand ? null : places.get(video.id)) ?? video;
    const { season, episode } = at;
    const end = at.episodeEnd ?? null;
    const keys = season === null || episode === null ? [] : keysOf({ season, episode, episodeEnd: end, reason: null }); // prettier-ignore
    return { video, keys };
  });
  const days = placed.flatMap(({ video }) => {
    const numbers = isRepeat.has(video.id) ? null : parseEpisode(video.path);
    if (!numbers || numbers.episodeEnd !== null || places.get(video.id)?.episodeEnd) return [];
    const run = dayIn(video);
    return run ? [{ video, numbers, run, keys: keysOf({ ...run, reason: null }) }] : [];
  });
  for (const { video, numbers, run, keys } of days) {
    // Another copy has the same names, so it gets the same episodes.
    const copies = new Set(days.flatMap((one) => (one.keys[0] === keys[0] ? [one.video.id] : [])));
    const isTaken = placed.some(
      (other) => !copies.has(other.video.id) && other.keys.some((key) => keys.includes(key)),
    );
    if (isTaken) continue;
    const isOwn = episodeKey(run) === episodeKey(numbers);
    places.set(video.id, { ...run, reason: isOwn ? "other-name" : "other-number" });
  }

  // The list can count the seasons in another way. Then the names of the other videos in the folder
  // tell which season it is, also for a video that has a name of its own.
  const position = new Map<string, number>();
  for (const season of new Set(episodes.map((one) => one.season)))
    episodes
      .filter((one) => one.season === season && !LATER.test(one.name ?? ""))
      .toSorted((a, b) => a.episode - b.episode)
      .forEach((one, i) => position.set(episodeKey(one), i + 1));
  interface Beside {
    video: NamedVideo;
    numbers: EpisodeNumber & { episodeEnd: number | null };
    at: NamedPlace | undefined;
  }
  const folders = new Map<string, Beside[]>();
  for (const video of videos) {
    const numbers = parseEpisode(video.path);
    if (!numbers || numbers.season < 1 || saysLater(video.path)) continue;
    const { season, episode, episodeEnd = null } = video;
    const byHand = season === null || episode === null ? undefined : { season, episode, episodeEnd, reason: null }; // prettier-ignore
    const key = `${numbers.season}/${splitPath(video.path).folders.join("/")}`;
    const one = { video, numbers, at: video.isByHand ? byHand : places.get(video.id) };
    folders.set(key, [...(folders.get(key) ?? []), one]);
  }
  const shifted = [...folders.values()].flatMap((all) => {
    if (all.some(({ numbers, at }) => numbers.episodeEnd !== null || (at?.episodeEnd ?? null) !== null)) return []; // prettier-ignore
    const isKnown = ({ at }: Beside) => at !== undefined && at.reason !== "other-name";
    const known = all.filter(isKnown);
    const season = known[0]?.at?.season;
    if (season === undefined || season === known[0]!.numbers.season) return [];
    // One video alone, or copies of it, could be there by chance.
    if (new Set(known.map(({ numbers }) => numbers.episode)).size < 2) return [];
    /** The list can have repeats among the others, which the files do not count. */
    const isNth = (at: EpisodeNumber, nth: number) => at.season === season && position.get(episodeKey(at)) === nth; // prettier-ignore
    if (!known.every(({ at, numbers }) => isNth(at!, numbers.episode))) return [];
    return all.flatMap((one) => {
      if (isKnown(one) || one.video.isByHand) return [];
      const { after, before } = titlesOf(one.video.path, shows);
      const to = episodes.find((other) => isNth(other, one.numbers.episode));
      return to && (after ?? before) !== null ? [{ ...one, to }] : [];
    });
  });
  const occupied = new Set(
    videos.flatMap((video) => {
      const at = video.isByHand ? video : places.get(video.id);
      if (!at || at.season === null || at.episode === null) return [];
      if ("reason" in at && at.reason === "other-name") return [];
      const { season, episode, episodeEnd = null } = at;
      return keysOf({ season, episode, episodeEnd, reason: null });
    }),
  );
  for (const { video, to } of shifted)
    if (!occupied.has(episodeKey(to)))
      places.set(video.id, { season: to.season, episode: to.episode, episodeEnd: null, reason: "other-number" }); // prettier-ignore

  // Two translations of the same names: enough of them agree with their numbers, and none is that
  // of another episode. The numbers are then right for the rest too.
  const seasons = new Map<number, { agree: number; differ: NamedPlace[]; moved: number }>();
  for (const video of videos) {
    const [one, numbers] = [places.get(video.id), parseEpisode(video.path)];
    if (!one || !numbers || isRepeat.has(video.id)) continue;
    const season = seasons.get(numbers.season) ?? { agree: 0, differ: [], moved: 0 };
    seasons.set(numbers.season, season);
    if (one.reason === null) season.agree++;
    else if (one.reason === "other-name") season.differ.push(one);
    else season.moved++;
  }
  for (const { agree, differ, moved } of seasons.values()) {
    const all = agree + differ.length;
    // A few among many that agree are worth a look.
    if (moved > 0 || agree < 3 || differ.length < 3) continue;
    if (agree >= all * AGREE_FROM && differ.length >= all * DIFFER_FROM)
      for (const one of differ) one.reason = null;
  }

  const paths = unnumbered.map(({ path }) => path);
  const endings = sharedEndings(paths, names);
  const oddName = oddNames(episodes, paths, shows);
  const isTeaser = (name: string | null) => TEASER.test(name ?? "");
  const teasers = new Set(
    shows.some(isTeaser) ? [] : episodes.filter(({ name }) => isTeaser(name)).map(episodeKey),
  );
  const mayBeTeaser = (path: string) => teasers.size === 0 || isTeaser(splitPath(path).stem);
  const titleOf = (path: string) =>
    ` ${splitPath(path).stem}`.replace(RELEASE, "").trim().replace(LEADING_NUMBER, "");
  /** The title as it is written, without what many files have after it. */
  const coreOf = (path: string): string => {
    const title = titleOf(path);
    const before = textUpToShow(title, shows);
    if (before !== null) return before;
    const short = withoutTail(title, endings);
    const end = [...title.matchAll(/\s+/g)].find(
      ({ index }) => normalizeName(title.slice(0, index)) === short,
    );
    return end ? title.slice(0, end.index) : title;
  };
  /**
   * "The Harbor" and "Harbor" are two episodes when the list has both. Only the first of them is
   * compared, and `settle` then finds the one with the right article.
   */
  const articles = new Map<string, EpisodeInfo[]>();
  for (const one of episodes) {
    const plain = normalizeName(one.name ?? "");
    if (plain) articles.set(plain, [...(articles.get(plain) ?? []), one]);
  }
  for (const [plain, same] of articles) {
    const all = new Set(same.map(({ name }) => articleBefore(name!, plain)));
    if (same.length < 2 || all.size < same.length) articles.delete(plain);
  }
  const hidden = new Set([...articles.values()].flatMap((same) => same.slice(1).map(episodeKey)));
  const settle = (path: string, at: EpisodeNumber | null | undefined): EpisodeNumber | null => {
    if (!at) return null;
    const key = episodeKey(at);
    for (const [plain, same] of articles) {
      if (!same.some((one) => episodeKey(one) === key)) continue;
      const article = articleBefore(coreOf(path), plain);
      return same.find(({ name }) => articleBefore(name!, plain) === article) ?? null;
    }
    return at;
  };
  const years = new Map(episodes.map((one) => [episodeKey(one), yearsIn(one.name ?? "")]));
  const about = new Map(
    episodes.map((one) => {
      const found = seasonsIn(one.name ?? "");
      return [episodeKey(one), { ...found, whole: formsOf(found.rest, shows).whole }];
    }),
  );
  // Otherwise a season in the name of a file is one of this series.
  const hasSeasons = [...about.values()].some((one) => one.seasons !== "");
  /**
   * Whether `path` can be an episode, by what usually counts little in a name. A teaser has the same
   * name as the video that it is about, and so do films and seasons of one name.
   * Years may differ by `most`.
   */
  const mayBe = (path: string, most = 0): ((at: EpisodeNumber) => boolean) => {
    const core = coreOf(path);
    const own = yearsIn(core);
    const wanted = seasonsIn(core).seasons;
    return (at) => {
      const key = episodeKey(at);
      if (hidden.has(key) || (!mayBeTeaser(path) && teasers.has(key))) return false;
      if (isOtherYear(own, years.get(key) ?? [], most)) return false;
      if (!hasSeasons || wanted === "") return true;
      const listedSeasons = about.get(key)?.seasons ?? "";
      // The first season often has no number.
      return listedSeasons === "" ? wanted === "1" : listedSeasons === wanted;
    };
  };
  /** Those that `path` can be. */
  const fitting = (path: string, title: string) => {
    const fits = mayBe(path);
    return matchesOf(title).filter(({ at, isLater }) => isLater === saysLater(path) && fits(at));
  };
  /** The one episode with the same name that also has the same year or the same seasons. */
  const byDetail = (title: string): EpisodeNumber | undefined => {
    const own = yearsIn(title);
    const { seasons: wanted, rest } = seasonsIn(title);
    const { whole } = formsOf(rest, shows);
    const find = (fits: (key: string) => boolean) => {
      const [one, ...more] = episodes.filter((each) => {
        const key = episodeKey(each);
        return fits(key) && isSameName(whole, about.get(key)!.whole);
      });
      return more.length === 0 ? one : undefined;
    };
    const ofSeasons = (some: string) => find((key) => about.get(key)!.seasons === some);
    if (hasSeasons && wanted !== "")
      return ofSeasons(wanted) ?? (wanted === "1" ? ofSeasons("") : undefined);
    return own.length > 0
      ? find((key) => (years.get(key) ?? []).some((year) => own.includes(year)))
      : undefined;
  };
  const titled = (path: string, title: string) =>
    closest(fitting(path, title).filter((one) => one.isTitle));
  const nameAt = (at: EpisodeNumber) => byNumber.get(episodeKey(at))!.name;
  const stories = storiesOf(episodes, shows);
  /** The story that has the name of the file, where a number in front can count the files. */
  const storyIn = (path: string): { name: string; story: Story } | null => {
    const title = withoutRemarks(` ${splitPath(path).stem}`.replace(RELEASE, ""));
    const plain = withoutShow(title, shows);
    for (const name of [plain, plain.replace(LEADING_NUMBER, "")]) {
      const [story, ...others] = stories.get(name) ?? [];
      if (story) return others.length === 0 ? { name, story } : null;
    }
    return null;
  };
  const told = new Map(unnumbered.map((video) => [video.id, storyIn(video.path)]));
  const left: { id: string; path: string; title: string; core: string; plain: string }[] = [];
  for (const video of unnumbered) {
    const story = told.get(video.id);
    if (story) {
      const length = lengthOf(video, story.story);
      // Several files with the name of one story can be its chapters.
      const isOnly = [...told.values()].filter((one) => one?.name === story.name).length === 1;
      if (length === "story" || (length === null && isOnly)) {
        const { season, episode, episodeEnd } = story.story;
        const reason = length === null ? "unsure" : null;
        places.set(video.id, { season, episode, episodeEnd, reason });
        continue;
      }
    }
    const title = titleOf(video.path);
    const among = episodes.filter(mayBe(video.path));
    const core = coreOf(video.path);
    const exact = settle(
      video.path,
      byDetail(core) ?? episodeByTitle(video.path, [...names], among, video, endings),
    );
    if (exact) {
      const { season, episode } = exact;
      places.set(video.id, { season, episode, episodeEnd: null, reason: null });
      continue;
    }
    // Before what follows the name of the show, which can have the names of other episodes.
    const before = titleBeforeShow(title, shows);
    // Only the whole title: a part of one is not enough in a name that has more words.
    const known = (name: string | null) =>
      name === null
        ? undefined
        : (episodeByTitle(`${name}.mkv`, [...names], among, video) ??
          closest(fitting(video.path, name).filter((one) => one.isSame))?.at);
    // With what is in brackets, because "(2014)" and "(1998)" are two different films.
    const short = withoutTail(title, endings);
    const sure = settle(
      video.path,
      oddName(video.path) ??
        known(before) ??
        known(titleAfterFolder(video.path, title, shows)) ??
        known(short) ??
        // The list can have a remark without brackets: "The Mill with Ann Miller".
        closest(fitting(video.path, title.replace(/[()[\]]/g, " ")).filter((one) => one.isSame))
          ?.at,
    );
    if (sure) {
      const { season, episode } = sure;
      places.set(video.id, { season, episode, episodeEnd: null, reason: null });
      continue;
    }
    const run = runIn(video.path, title, null);
    if (run) {
      places.set(video.id, { ...run, reason: null });
      continue;
    }
    const one = settle(video.path, titled(video.path, title)?.at);
    if (one) {
      const { season, episode } = one;
      places.set(video.id, { season, episode, episodeEnd: null, reason: null });
    } else {
      const plain = withoutShow(before ?? short ?? withoutRemarks(title), shows);
      left.push({ id: video.id, path: video.path, title, core, plain });
    }
  }

  const all = new Set([...places.values()].flatMap(keysOf));
  /**
   * One of two episodes with the same name. The year of a film in the file name leaves out what came
   * out before that film. The first of the two is more likely to have a plain name.
   */
  const twinOf = (path: string, title: string): EpisodeNumber | null => {
    const same = fitting(path, title).filter((one) => one.isSame);
    const [year = 0] = yearsIn(title);
    const plain = same.filter(({ at }) => yearsIn(nameAt(at)).length === 0);
    // "The Mill" is more likely "The Mill (with Ann Miller)" than "The Mill (2019)".
    if (year === 0 && same.length > 1 && plain.length === 1)
      return all.has(episodeKey(plain[0]!.at)) ? null : plain[0]!.at;
    if (same.length !== 2 || plain.length < 2) return null;
    const [one] = same
      .filter((match) => Number(match.year) >= year && !all.has(episodeKey(match.at)))
      .toSorted((a, b) => Number(a.year) - Number(b.year));
    return one?.at ?? null;
  };

  const filmOf = (path: string, title: string, most: number): EpisodeNumber | null => {
    const plain = ({ words, numbers }: Name) => ({
      words: words.filter((word) => word !== "movie" && word !== "film"),
      numbers,
    });
    const { whole } = formsOf(title, shows);
    const fits = mayBe(path, most);
    const [one, ...more] = listed.filter(
      ({ at, forms }) => fits(at) && isSameName(plain(whole), plain(forms.whole)),
    );
    return one && more.length === 0 ? one.at : null;
  };

  // Guesses that a person should look at. "The Mill" can be "The Mill and the Hidden Wheel",
  // but also the one before it. "Harbor Special Part 2" can be "Harbor 2". There must be only one
  // such episode and one such video, and no other video can be that episode.
  const guessOf = ({ path, title, core, plain }: (typeof left)[number]): EpisodeNumber | null => {
    const twin = twinOf(path, core);
    if (twin) return twin;
    // "The Mill Movie" and "The Mill", or a year that sources disagree about.
    const film = filmOf(path, core, 0) ?? filmOf(path, core, 1);
    if (film) return film;
    const longer = listed.filter(
      ({ at, plain: name }) =>
        name.startsWith(`${plain} `) && (mayBeTeaser(path) || !teasers.has(episodeKey(at))),
    );
    if (longer.length > 0)
      return longer.length === 1 && longer[0]!.plain.startsWith(`${plain} and the `)
        ? longer[0]!.at
        : null;
    // "The Mill of Harbor - A New Wheel" where the list has only the first part, or only a teaser.
    const [first = "", ...rest] = title.split(SEPARATOR);
    const start = withoutShow(first, shows) || withoutShow(rest.shift() ?? "", shows);
    if (rest.length > 0 && start.split(" ").length > 2) {
      const [one, ...more] = fitting(path, start).filter((match) => match.isSame);
      if (one && more.length === 0) return one.at;
    }
    const teaser = mayBeTeaser(path) ? null : episodeByTitle(path, [...names], episodes);
    if (teaser) return teaser;
    const file = wordsOf(plain);
    if (file.numbers.length === 0) return null;
    const inside = listed.filter(
      ({ forms: { whole, isLater } }) =>
        whole.words.length > 1 &&
        whole.numbers.join() === file.numbers.join() &&
        missing(whole, file).length === 0 &&
        missing(file, whole).length === 1 &&
        isLater === saysLater(path),
    );
    return inside.length === 1 ? inside[0]!.at : null;
  };
  const guesses = left.flatMap((one) => {
    const isLong = one.plain.length >= 4 && isTellingName(one.plain);
    const at = isLong ? settle(one.path, guessOf(one)) : null;
    if (!at || all.has(episodeKey(at))) return [];
    return [{ id: one.id, at: { season: at.season, episode: at.episode } }];
  });
  for (const { id, at } of guesses)
    if (guesses.every((other) => other.id === id || episodeKey(other.at) !== episodeKey(at)))
      places.set(id, { ...at, episodeEnd: null, reason: "unsure" });
  return places;
}
