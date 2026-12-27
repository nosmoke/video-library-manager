/**
 * Audio tracks and subtitles: makes the languages comparable, finds out which
 * video a separate subtitle file belongs to, and gives the short form for the
 * compact index.
 */
import type { AudioTrack, Hdr, SubtitleTrack, VideoFile } from "./format.ts";
import { pathKey } from "./paths.ts";

/** What the native part reads from inside a video. Languages are as the file writes them. */
export interface TracksInside {
  audio: {
    language: string | null;
    codec: string | null;
    channels: number | null;
    title: string | null;
    /** Missing when a version that did not know it read the file. */
    atmos?: boolean;
  }[];
  subtitles: {
    language: string | null;
    format: string | null;
    title: string | null;
    forced: boolean;
    hearingImpaired: boolean;
  }[];
  /** Missing when a version that did not know it read the file. */
  hdr?: Hdr | null;
}

/** The fields of a `files/` record that describe its tracks, and the picture as far as they tell. */
export type Tracks = Pick<VideoFile, "audio" | "subtitles" | "hdr">;

export const UNKNOWN_LANGUAGE = "und";

/** How some languages call themselves in file names. */
const OWN_NAMES = {
  עברית: "he",
  русский: "ru",
  العربية: "ar",
  français: "fr",
  español: "es",
  deutsch: "de",
};

let known: { codes: Set<string>; names: Map<string, string> } | undefined;

/** Every language with a two-letter code, by code and by English name. */
function languages() {
  if (known) return known;
  known = { codes: new Set(), names: new Map(Object.entries(OWN_NAMES)) };
  const nameOf = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
  const letters = [..."abcdefghijklmnopqrstuvwxyz"];
  for (const code of letters.flatMap((first) => letters.map((second) => first + second))) {
    const name = nameOf.of(code);
    if (!name) continue;
    const language = baseLanguage(code)!;
    known.codes.add(language);
    known.names.set(name.toLowerCase(), language);
  }
  return known;
}

/** All of them with their English names, in alphabetical order. */
export const allLanguages = (): [tag: string, name: string][] =>
  [...languages().codes]
    .map((tag): [string, string] => [tag, languageName(tag)])
    .toSorted(([, a], [, b]) => a.localeCompare(b, "en"));

/** "eng" → "en", "iw" → "he", "pt-BR" → "pt". Null for what is not a tag. */
export function baseLanguage(tag: string): string | null {
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return null;
  }
}

export const isInLatinLetters = (language: string): boolean =>
  new Intl.Locale(language).maximize().script === "Latn";

const languageNames = new Intl.DisplayNames("en", { type: "language" });
/** Kept, because filters ask for the same few names for every video. */
const namesByTag = new Map<string, string>();

/** "he" → "Hebrew". What is not a tag stays as it is. */
export function languageName(tag: string): string {
  if (tag === UNKNOWN_LANGUAGE) return "Unknown language";
  let name = namesByTag.get(tag);
  if (name === undefined) {
    try {
      name = languageNames.of(tag) ?? tag;
    } catch {
      name = tag;
    }
    namesByTag.set(tag, name);
  }
  return name;
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u);

/** The language that a text such as "English (SDH)" names, or null. */
const namedIn = (text: string): string | null =>
  words(text)
    .map((word) => languages().names.get(word))
    .find((language) => language !== undefined) ?? null;

/** The shortest tag for a language as a file writes it, and "und" when it does not say. */
export function languageTag(written: string | null, title: string | null = null): string {
  const tag = baseLanguage((written ?? "").trim().replaceAll("_", "-"));
  // Those mean undetermined, uncoded, several, and no language.
  if (tag && !["und", "mis", "mul", "zxx"].includes(tag) && /^[a-z]{2,3}$/.test(tag)) return tag;
  return namedIn(written ?? "") ?? namedIn(title ?? "") ?? UNKNOWN_LANGUAGE;
}

const FORMATS: Record<string, string> = {
  srt: "SRT",
  ass: "ASS",
  ssa: "ASS",
  vtt: "WebVTT",
  idx: "VobSub",
  sub: "SUB",
  sup: "PGS",
  smi: "SAMI",
  ttml: "TTML",
};
const SUBTITLE_FOLDERS = new Set(["sub", "subs", "subtitle", "subtitles"]);

const splitPath = (path: string) => {
  const slash = path.lastIndexOf("/");
  const name = path.slice(slash + 1);
  const dot = name.lastIndexOf(".");
  return {
    folder: path.slice(0, Math.max(0, slash)),
    base: dot > 0 ? name.slice(0, dot) : name,
    extension: name.slice(dot + 1).toLowerCase(),
  };
};

/** What the end of a subtitle file's name says, such as "en.forced" or "2_English". */
function readName(text: string, isAllAboutIt: boolean) {
  const parts = words(text).filter((word) => word !== "");
  const { codes, names } = languages();
  const languageOf = (word: string) => {
    const named = names.get(word);
    if (named) return named;
    if (!/^[a-z]{2,3}$/.test(word)) return null;
    const tag = baseLanguage(word);
    return tag && codes.has(tag) ? tag : null;
  };
  // Without the video's name in front, any word may be part of a title: "It is no fun".
  const candidates = isAllAboutIt ? parts : parts.slice(-1);
  const found = candidates.filter((word) => languageOf(word) !== null);
  // "hi" is Hindi, unless another language is there too: "en.hi".
  const language = found.findLast((word) => word !== "hi") ?? found.at(-1);
  return {
    language: language === undefined ? UNKNOWN_LANGUAGE : languageOf(language)!,
    forced: parts.includes("forced"),
    hearingImpaired:
      candidates.some((word) => word === "sdh" || word === "cc") ||
      (candidates.includes("hi") && language !== "hi"),
  };
}

/**
 * Finds the subtitle files of each video by their names. Handles
 * "Movie.en.srt", "Subs/Movie.srt", "Subs/Movie/2_English.srt" and, for the
 * only video in a folder, "English.srt". The keys are the paths of the videos.
 */
export function matchSubtitles(
  videos: Iterable<string>,
  subtitles: Iterable<string>,
): Map<string, SubtitleTrack[]> {
  const byFolder = new Map<string, { path: string; key: string }[]>();
  for (const path of videos) {
    const { folder, base } = splitPath(path);
    const key = pathKey(folder);
    byFolder.set(key, [...(byFolder.get(key) ?? []), { path, key: pathKey(base) }]);
  }
  const matched = new Map<string, SubtitleTrack[]>();
  const all = [...subtitles].toSorted();
  const paths = new Set(all.map(pathKey));
  for (const path of all) {
    const { folder, base, extension } = splitPath(path);
    // Two halves of one: the .idx file holds the times and the .sub file the pictures.
    if (extension === "sub" && paths.has(pathKey(`${path.slice(0, -3)}idx`))) continue;

    // The folder of the video, and below it possibly "Subs" or "Subs/Movie".
    const parts = folder === "" ? [] : folder.split("/");
    const isSubs = (index: number) => SUBTITLE_FOLDERS.has((parts.at(index) ?? "").toLowerCase());
    const up = isSubs(-1) ? 1 : isSubs(-2) ? 2 : 0;
    const videoFolder = parts.slice(0, parts.length - up).join("/");
    const near = byFolder.get(pathKey(videoFolder)) ?? [];

    const name = pathKey(base);
    const inner = up === 2 ? pathKey(parts.at(-1)!) : null;
    const byName = near
      .filter(({ key }) => name.startsWith(key) && !/^[\p{L}\p{N}]/u.test(name.slice(key.length)))
      .toSorted((a, b) => b.key.length - a.key.length)[0];
    const video =
      byName ?? near.find(({ key }) => key === inner) ?? (near.length === 1 ? near[0] : undefined);
    if (!video) continue;

    const said = byName
      ? readName(name.slice(byName.key.length), true)
      : readName(name, up > 0 && words(name).length <= 3);
    const file = path.slice(videoFolder === "" ? 0 : videoFolder.length + 1);
    const track = { ...said, format: FORMATS[extension] ?? null, title: null, file };
    matched.set(video.path, [...(matched.get(video.path) ?? []), track]);
  }
  return matched;
}

/** Joins what is inside a video with the subtitle files beside it. */
export function describeTracks(inside: TracksInside | null, files: SubtitleTrack[] = []): Tracks {
  if (!inside) return { audio: null, subtitles: files.length > 0 ? files : null, hdr: null };
  return {
    audio: inside.audio.map((track) => ({
      ...track,
      language: languageTag(track.language, track.title),
      atmos: track.atmos ?? false,
    })),
    subtitles: [
      ...inside.subtitles.map((track) => ({
        ...track,
        language: languageTag(track.language, track.title),
        file: null,
      })),
      ...files,
    ],
    hdr: inside.hdr ?? null,
  };
}

const ATMOS = "Atmos";

/** 6 → "5.1". Three channels are nearly always stereo with a middle one. */
const LAYOUTS: Record<number, string> = { 1: "1.0", 2: "2.0", 6: "5.1", 7: "6.1", 8: "7.1" };

export const shortAudio = (tracks: AudioTrack[]): string[] =>
  tracks.map(({ language, channels, atmos }) =>
    [language, channels && (LAYOUTS[channels] ?? `${channels}.0`), atmos && ATMOS]
      .filter(Boolean)
      .join(" "),
  );

/** Whether a track in its short form is Dolby Atmos. */
const isAtmos = (track: string): boolean => track.endsWith(` ${ATMOS}`);

/** Whether a track in its short form could be: with fewer channels it never is. */
const isSurround = (track: string): boolean => !/ [1-4]\.0$/.test(track);

/** Whether only opening the file again can tell if a video has Dolby Atmos. */
export const mayHaveAtmos = (audio: string[] | null): boolean =>
  audio !== null && audio.some(isSurround) && !audio.some(isAtmos);

const SOUND_NAMES: Record<string, string> = {
  [ATMOS]: "Dolby Atmos",
  "7.1": "7.1",
  "5.1": "5.1",
  "2.0": "Stereo",
  "1.0": "Mono",
};
export const SOUNDS = Object.values(SOUND_NAMES);

/** Which of SOUNDS the tracks in their short form have, such as "Dolby Atmos" and "5.1". */
export const trackSounds = (tracks: string[]): string[] =>
  unique(tracks.flatMap((track) => track.split(" ").slice(1)))
    .map((part) => SOUND_NAMES[part])
    .filter((name) => name !== undefined);

/** Leaves out subtitles that only translate foreign parts, because they do not help otherwise. */
export function shortSubtitles(tracks: SubtitleTrack[]): string[] {
  const full = tracks.filter(({ forced }) => !forced);
  const inside = new Set(full.filter(({ file }) => file === null).map(({ language }) => language));
  const files = new Set(full.filter(({ file }) => file !== null).map(({ language }) => language));
  return [...inside, ...[...files].filter((language) => !inside.has(language)).map((l) => `${l}+`)];
}

const unique = (values: string[]) => [...new Set(values)];

/** The languages of tracks in their short form, such as "en 5.1" or "he+", each one once. */
export const trackLanguages = (tracks: string[]): string[] =>
  unique(tracks.map((track) => languageName(track.split(/[ +]/, 1)[0]!)));

const CHANNEL_NAMES: Record<string, string> = { "1.0": "mono", "2.0": "stereo" };

/**
 * The short form in words: "Audio: English 5.1" and "Subtitles: Hebrew,
 * French (separate file)". What is not known is left out.
 */
/** The languages of a file, each once. Null where nobody has looked. */
export function trackNames({
  audio,
  subtitles,
}: {
  audio: string[] | null;
  subtitles: string[] | null;
}): { audio: string[] | null; subtitles: string[] | null } {
  const spoken = audio?.map((track) => {
    const [tag, ...sound] = track.split(" ");
    return [languageName(tag!), ...sound.map((part) => CHANNEL_NAMES[part] ?? part)].join(" ");
  });
  const written = subtitles?.map((track) =>
    track.endsWith("+")
      ? `${languageName(track.slice(0, -1))} (separate file)`
      : languageName(track),
  );
  return { audio: spoken ? unique(spoken) : null, subtitles: written ? unique(written) : null };
}

/** The same in words. */
export function describeShortTracks(file: Parameters<typeof trackNames>[0]): string[] {
  const { audio, subtitles } = trackNames(file);
  return [
    audio && (audio.length > 0 ? `Audio: ${audio.join(", ")}` : "No audio"),
    subtitles && (subtitles.length > 0 ? `Subtitles: ${subtitles.join(", ")}` : "No subtitles"),
  ].filter((part) => part !== null);
}
