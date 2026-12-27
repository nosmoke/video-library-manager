/**
 * A made-up library for tests and for working on the interface. It has the same
 * mix as a real one of 20,000 videos, and is identical every time. Not exported
 * from the package's main entry, so it never ends up in the apps.
 */
import {
  HDR_KINDS,
  episodeListSchema,
  fileSchema,
  titleSchema,
  type EpisodeList,
  type FileRole,
  type Title,
  type VideoFile,
} from "./format.ts";
import { packEpisodeNames } from "./episode-names.ts";
import { episodeOutline } from "./releases.ts";
import { INDEX_SHARDS, packFile, packTitle, shardOf } from "./compact-index.ts";

export interface SampleLibrary {
  titles: Map<string, Title>;
  files: Map<string, VideoFile>;
  episodes: Map<string, EpisodeList>;
}

const ADJECTIVES =
  "Silent Crimson Hidden Golden Broken Distant Electric Frozen Gentle Hollow Last Lonely Midnight Paper Quiet Restless Scarlet Second Velvet Wandering".split(
    " ",
  );
const NOUNS =
  "Harbor Orchard Lantern Compass Garden Signal River Mountain Station Mirror Letter Island Clockmaker Forest Bridge Kingdom Neighbor Voyage Winter Astronaut".split(
    " ",
  );
const HEBREW: [string, string][] = [
  ["הנמל השקט", "The Quiet Harbor"],
  ["מכתבים מהאי", "Letters from the Island"],
  ["שכונה חדשה", "A New Neighborhood"],
  ["הגשר הארוך", "The Long Bridge"],
  ["חורף בגליל", "Winter in the Galilee"],
];
const GENRES = ["Drama", "Comedy", "Action", "Thriller", "Sci-Fi", "Documentary", "Animation"];
const LANGUAGES = ["en", "en", "en", "en", "he", "fr", "ja"];
const FIRST = "Dana Noa Omer Lior Maya Alex Robin Sam Jamie Kim".split(" ");
const LAST = "Shaked Barlow Quint Averson Tal Merrow Finch Oren Vale Stone".split(" ");
/** 400, so that there are as many different people as in a real library. */
const SURNAMES = "Ash Bel Cor Dun El Far Gil Hol Im Jor Kel Lin Mar Nor Os Pel Rav Sol Tor Ul"
  .split(" ")
  .flatMap((start) =>
    "an berg cott den er field gate ham ing kin ley mont ner ov port rey son ton vik wood"
      .split(" ")
      .map((end) => start + end),
  );
const RATINGS: [number, string][] = [
  [0, "G"],
  [8, "PG"],
  [13, "PG-13"],
  [17, "R"],
];
/** One file in seven has not been read, and one in seven has no subtitles. */
const TRACKS: [audio: string[], subtitles: string[], beside?: true][] = [
  [["en"], ["he", "en"]],
  [["en"], ["he"], true],
  [
    ["en", "fr"],
    ["en", "fr"],
  ],
  [["he"], []],
  [["und"], ["en"]],
  [
    ["ja", "en"],
    ["en", "he"],
  ],
];
const HEIGHTS = [2160, 1080, 1080, 800, 720, 480];
const DAY = 86_400_000;
/** 1 December 2026. */
const NEWEST = 1_796_083_200_000;

/** Numbers that look random and never change (mulberry32). */
function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function sampleLibrary(videos = 20_000): SampleLibrary {
  const random = randomNumbers(4);
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
  const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
  const two = (number: number) => String(number).padStart(2, "0");
  /** Its own numbers, so that the rest of the library stays as it was. */
  const other = randomNumbers(5);
  const people = (most: number) =>
    Array.from(
      { length: 1 + Math.floor(other() * most) },
      () => `${FIRST[Math.floor(other() * 10)]} ${SURNAMES[Math.floor(other() * 400)]}`,
    );
  const share = (part: number) => Math.max(1, Math.round(videos * part));

  const library: SampleLibrary = { titles: new Map(), files: new Map(), episodes: new Map() };
  const used = new Map<string, number>();

  const addTitle = (kind: Title["kind"], change: Partial<Title> = {}): [string, Title] => {
    const id = `${kind}-${library.titles.size}`;
    const base = `${random() < 0.5 ? "The " : ""}${pick(ADJECTIVES)} ${pick(NOUNS)}`;
    const repeats = used.get(base) ?? 0;
    used.set(base, repeats + 1);
    const at = NEWEST - between(0, 1500) * DAY - between(0, 86_399) * 1000;
    const [age, ratingLabel] = pick(RATINGS);
    const rated = random() < 0.8;
    const title = titleSchema.parse({
      kind,
      name: repeats === 0 ? base : `${base} ${repeats + 1}`,
      language: pick(LANGUAGES),
      year: between(1955, 2026),
      genres: [...new Set([pick(GENRES), pick(GENRES)])],
      overview: "A made-up story for trying out the app, about people who do not exist.",
      minimumAge: rated ? age : null,
      ratingLabel: rated ? ratingLabel : null,
      people:
        kind === "movie" || kind === "series"
          ? { directors: kind === "movie" ? people(2) : [], writers: people(3), actors: people(15) }
          : null,
      source: "claude",
      createdAt: at,
      updatedAt: at,
      ...change,
    });
    library.titles.set(id, title);
    return [id, title];
  };
  const addFile = (path: string, change: Partial<VideoFile> = {}): string => {
    const id = `file-${library.files.size}`;
    const at = NEWEST - between(0, 1500) * DAY - between(0, 86_399) * 1000;
    const tracks = TRACKS[library.files.size % 7];
    const file = fileSchema.parse({
      rootId: "sample-root",
      path,
      size: between(50_000_000, 8_000_000_000),
      modifiedAt: at,
      fingerprint: id,
      addedAt: at,
      updatedAt: at,
      height: pick(HEIGHTS),
      durationSeconds: between(80, 9000),
      audio: tracks?.[0].map((language, i) => ({
        language,
        channels: i === 0 ? 6 : 2,
        atmos: i === 0 && language === "en" && tracks[0].length > 1,
      })),
      subtitles: tracks?.[1].map((language) => ({
        language,
        file: tracks[2] ? `${language}.srt` : null,
      })),
      identifiedBy: change.titleId ? "claude" : null,
      ...change,
    });
    // Without a random number, which would change everything after it.
    if (file.height === 2160) file.hdr = HDR_KINDS[library.files.size % 3] ?? null;
    library.files.set(id, file);
    return id;
  };
  const addExtra = (titleId: string, folder: string, role: FileRole, change = {}) =>
    addFile(`${folder}/Extras/${role} ${library.files.size}.mp4`, {
      titleId,
      type: role === "trailer" ? "trailer" : "other",
      role,
      durationSeconds: between(60, 900),
      ...change,
    });

  for (let i = 0; i < share(0.125); i++) {
    const hebrew = i < HEBREW.length ? HEBREW[i] : undefined;
    const [titleId, { name, year }] = addTitle(
      "movie",
      hebrew ? { name: hebrew[0], englishName: hebrew[1], language: "he" } : {},
    );
    const folder = `Movies/${name} (${year})`;
    const movie = { titleId, type: "movie", durationSeconds: between(4800, 9600) } as const;
    addFile(`${folder}/${name}.mkv`, movie);
    if (i % 15 === 0)
      addFile(`${folder}/${name} 4K.mkv`, { ...movie, height: 2160, edition: "Director’s cut" });
    if (i % 3 === 0) addExtra(titleId, folder, "trailer");
    if (i % 10 === 0) addExtra(titleId, folder, "behind-the-scenes", { label: "On the set" });
    if (i % 20 === 0) addExtra(titleId, folder, "featurette", { label: "The music" });
    if (i % 20 === 0) addExtra(titleId, folder, "deleted-scene");
  }
  // Trailers of movies that are not in the library.
  for (let i = 0; i < share(0.03); i++) addExtra(addTitle("movie")[0], "Trailers", "trailer");

  const episodeFiles = share(0.55);
  for (let made = 0; made < episodeFiles;) {
    const [titleId, series] = addTitle("series");
    const { name, year } = series;
    const known: EpisodeList["episodes"] = [];
    const seasons = between(1, 8);
    for (let season = 1; season <= seasons; season++) {
      const count = between(6, 24);
      for (let episode = 1; episode <= count; episode++) {
        known.push({
          season,
          episode,
          name: `${pick(ADJECTIVES)} ${pick(NOUNS)}`,
          airDate: `${Math.min((year ?? 2000) + season - 1, 2026)}-01-${two(episode)}`,
          overview: null,
          runtimeMinutes: 45,
        });
        if (made >= episodeFiles || random() < 0.04) continue; // a gap
        made++;
        const code = `S${two(season)}E${two(episode)}`;
        addFile(`TV/${name}/Season ${season}/${name}.${code}.1080p.WEB.mkv`, {
          titleId,
          type: "episode",
          season,
          episode,
          durationSeconds: between(1200, 3600),
        });
      }
    }
    if (random() < 0.3) addExtra(titleId, `TV/${name}`, "trailer");
    if (random() < 0.3) addExtra(titleId, `TV/${name}`, "featurette", { season: 1 });
    series.outline = episodeOutline(known, false, NEWEST);
    series.episodeNames = packEpisodeNames(known);
    library.episodes.set(titleId, episodeListSchema.parse({ episodes: known, updatedAt: NEWEST }));
  }

  const alone = [
    ["music-video", "Music", 0.05, 240],
    ["stand-up", "Stand-up", 0.05, 3600],
    ["home-video", "Home", 0.005, 600],
    ["short", "Shorts", 0.005, 900],
  ] as const;
  for (const [kind, folder, part, durationSeconds] of alone) {
    for (let i = 0; i < share(part); i++) {
      const performs = kind === "music-video" || kind === "stand-up";
      const [titleId, { name, performer }] = addTitle(kind, {
        performer: performs ? `${pick(FIRST)} ${pick(LAST)}` : null,
        ...(kind === "home-video" ? { genres: [], minimumAge: null, language: null } : {}),
      });
      addFile(`${folder}/${performer ? `${performer} - ` : ""}${name}.mp4`, {
        titleId,
        type: kind,
        durationSeconds,
      });
    }
  }
  // The rest has not been identified yet.
  while (library.files.size < videos)
    addFile(`Downloads/unsorted.video.${library.files.size}.avi`, { needsReview: true });
  return library;
}

/** The compact index records for a library, as the app would write them. */
export function sampleIndex({ titles, files }: Pick<SampleLibrary, "titles" | "files">) {
  const shards = new Map(
    Array.from({ length: INDEX_SHARDS }, (_, shard) => [
      String(shard).padStart(2, "0"),
      { titles: {} as Record<string, string>, files: {} as Record<string, string> },
    ]),
  );
  for (const [id, title] of titles) shards.get(shardOf(id))!.titles[id] = packTitle(title);
  for (const [id, file] of files) shards.get(shardOf(id))!.files[id] = packFile(file);
  return shards;
}
