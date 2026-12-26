import { expect, test } from "vitest";
import {
  albumsDue,
  buildCatalog,
  createMusicBrainz,
  folderAlbums,
  musicOf,
  packAlbumCheck,
  packTitle,
  titleSchema,
  unpackAlbumCheck,
  unpackFile,
  unpackTitle,
  type AlbumCheck,
} from "../src/index.ts";

const HARBOR = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

interface Made {
  /** All copies of the song. */
  paths: string[];
  name: string;
  performer: string | null;
  /** By Wikipedia, with the cover of the album. */
  album?: string;
  released?: string;
  cover?: string;
}
const song = (path: string, name: string, performer: string | null, more: Partial<Made> = {}) => ({
  paths: [path],
  name,
  performer,
  ...more,
});

function records(songs: Made[]) {
  const titles = songs.map(({ name, performer, album, released = null, cover }, i) => {
    const title = titleSchema.parse({
      kind: "music-video", name, performer, source: "claude", createdAt: 1, updatedAt: 1,
      song: {
        lookedAt: 1,
        album: album && { name: album, released },
        cover: cover ? { of: "album", releaseGroup: cover } : null,
      },
    }); // prettier-ignore
    return [`t${i}`, unpackTitle(packTitle(title))] as const;
  });
  const files = songs.flatMap(({ paths }, i) =>
    paths.map(
      (path) => [`${i} ${path}`, unpackFile(JSON.stringify(["r", path, i, `t${i}`]))] as const,
    ),
  );
  return { titles: new Map(titles), files: new Map(files) };
}
function library(songs: Made[], checks: ReadonlyMap<string, AlbumCheck> = new Map()) {
  const { titles, files } = records(songs);
  return musicOf(buildCatalog(titles, files, undefined, undefined, undefined, undefined, checks));
}
const foldersOf = (songs: Made[]) => folderAlbums(records(songs).titles, records(songs).files);
const albumsOf = (songs: Made[], checks?: ReadonlyMap<string, AlbumCheck>) =>
  [...library(songs, checks).albums.values()].map(({ name, year, performer, videos }) => [
    name,
    year,
    performer,
    videos.map((video) => video.name),
  ]);

test("the songs of an album folder are together with those that Wikipedia knows", () => {
  const folder = "Ada Reed/2002 - Harbor (20th Anniversary)";
  const songs = [
    song(`${folder}/16. Ada Reed - Snow [M].m4a`, "Snow", "Ada Reed"),
    song(`${folder}/02. Ada Reed - Rain [M].m4a`, "Rain", "Ada Reed feat. Tom Vale"),
    song(`${folder}/03. Ada Reed - Fog [M].m4a`, "Fog", "Ada Reed", { album: "Harbor", released: "2002-06-04", cover: HARBOR }),
    // Wikipedia names the album of another edition, or of the film that it was in.
    song(`${folder}/04. Ada Reed - Hail [M].m4a`, "Hail", "Ada Reed", { album: "A Film", released: "2004", cover: OTHER }),
    song("Videos/Ada Reed - Wind.mkv", "Wind", "Ada Reed", { album: "Harbor", released: "2002", cover: HARBOR }),
  ]; // prettier-ignore
  // In the order of the tracks, and then the videos.
  expect(albumsOf(songs)).toEqual([
    ["Harbor", 2002, "Ada Reed", ["Rain", "Fog", "Hail", "Snow", "Wind"]],
  ]);
  const [album] = library(songs).albums.values();
  expect(album!.id).toBe(HARBOR);
  expect(album!.pictured.name).toBe("Fog");
});

test("a soundtrack is one album, whoever sings and however Wikipedia calls it", () => {
  const songs = [
    song("Soundtracks/A Film/12. The Shore.m4a", "The Shore", "Tom Vale"),
    song("Soundtracks/A Film/10. An Hour.m4a", "An Hour", "Tom Vale"),
    song("Soundtracks/A Film/01. A Night.m4a", "A Night", "The Lanterns"),
  ];
  expect(albumsOf(songs)).toEqual([["A Film", null, null, ["A Night", "An Hour", "The Shore"]]]);
  songs.push(
    song("Soundtracks/A Film/02. Far.m4a", "Far", "Ada Reed", {
      album: "A Film: Original Motion Picture Soundtrack",
      released: "1992",
    }),
  );
  expect(albumsOf(songs)).toEqual([
    ["A Film: Original Motion Picture Soundtrack", 1992, null, ["A Night", "Far", "An Hour", "The Shore"]],
  ]); // prettier-ignore
});

test("the name and year of an album are read from many forms of folder", () => {
  const read = (folder: string) =>
    albumsOf([
      song(`${folder}/01 Snow.m4a`, "Snow", "Ada Reed"),
      song(`${folder}/02 Rain.m4a`, "Rain", "Ada Reed"),
    ]).map(([name, year]) => [name, year]);
  expect(read("Ada Reed/2018 - Winter Days (Deluxe)")).toEqual([["Winter Days", 2018]]);
  expect(read("Ada Reed/(2018) Winter")).toEqual([["Winter", 2018]]);
  expect(read("Ada Reed/Winter (Super Deluxe Edition) (2018) [Atmos]")).toEqual([["Winter", 2018]]);
  expect(read("Ada Reed - Winter [2018]")).toEqual([["Winter", 2018]]);
  expect(read("Ada Reed - 2018 - Winter")).toEqual([["Winter", 2018]]);
  expect(read("Winter - Deluxe Edition")).toEqual([["Winter", null]]);
  // These words and numbers are parts of the name.
  expect(read("Ada Reed/Winter (Live in Oslo)")).toEqual([["Winter (Live in Oslo)", null]]);
  expect(read("Ada Reed/2014 - 1999")).toEqual([["1999", 2014]]);
  expect(read("Ada Reed/1999")).toEqual([["1999", null]]);
  // An album with the name of its performer.
  expect(read("Ada Reed/2018 - Ada Reed")).toEqual([["Ada Reed", 2018]]);
  expect(read("Ada Reed/Ada Reed")).toEqual([["Ada Reed", null]]);
});

test("several discs are one album, in their order", () => {
  expect(
    albumsOf([
      song("Ada Reed/Winter/CD 2/01 Rain.m4a", "Rain", "Ada Reed"),
      song("Ada Reed/Winter/CD 1/02 Fog.m4a", "Fog", "Ada Reed"),
      song("Ada Reed/Winter/CD 1/01 Snow.m4a", "Snow", "Ada Reed"),
    ]),
  ).toEqual([["Winter", null, "Ada Reed", ["Snow", "Fog", "Rain"]]]);
});

test("a folder that is no album stays out, and so does one of videos", () => {
  const none = (...paths: string[]) =>
    expect(
      albumsOf(paths.map((path) => song(path, path.replace(/^.*\/(\d\d )?|\.\w+$/g, ""), "Ada Reed"))), // prettier-ignore
    ).toEqual([]);
  none("Snow.m4a", "Rain.m4a");
  none("Ada Reed/Snow.m4a", "Ada Reed/Rain.m4a");
  none("Ada Reed/01 Snow.m4a", "Ada Reed/02 Rain.m4a");
  none("Music/01 Snow.m4a", "Music/02 Rain.m4a");
  none("Ada Reed/Singles/Snow.m4a");
  none("Favorite songs/Snow.m4a", "Favorite songs/Rain.m4a");
  none("Ada Reed/2018 - Winter/01 Snow.mkv", "Ada Reed/2018 - Winter/02 Rain.mkv");
  // The number belongs to the song.
  expect(albumsOf([song("Mixed/7 Winters.m4a", "7 Winters", "Ada Reed")])).toEqual([]);
});

test("a song in two folders is on the album that Wikipedia names", () => {
  const best = "Ada Reed/2010 - Best Of";
  const winter = "Ada Reed/2018 - Winter";
  const both = { paths: [`${best}/01 Snow.m4a`, `${winter}/01 Snow.m4a`], name: "Snow", performer: "Ada Reed" }; // prettier-ignore
  const rain = song(`${winter}/02 Rain.m4a`, "Rain", "Ada Reed");
  const fog = song(`${best}/02 Fog.m4a`, "Fog", "Ada Reed");
  expect(albumsOf([{ ...both, album: "Winter", released: "2018" }, rain, fog])).toEqual([
    ["Best Of", 2010, "Ada Reed", ["Fog"]],
    ["Winter", 2018, "Ada Reed", ["Snow", "Rain"]],
  ]);
  expect(albumsOf([both, rain, fog])).toEqual([
    ["Best Of", 2010, "Ada Reed", ["Snow", "Fog"]],
    ["Winter", 2018, "Ada Reed", ["Rain"]],
  ]);
});

interface Group {
  id: string;
  title: string;
  performer: string;
  songs: string[];
  type?: string;
  date?: string;
}
/** Answers as MusicBrainz does. `hidden` songs are on the list of an album, but no search finds them. */
function musicBrainz(groups: Group[], hidden: Record<string, string[]> = {}) {
  const asked: URL[] = [];
  const client = createMusicBrainz({
    wait: () => Promise.resolve(),
    fetch: (address) => {
      const url = new URL(address);
      asked.push(url);
      const answers: Record<string, () => object> = {
        "/ws/2/recording": () => ({
          recordings: [...new Set(groups.flatMap(({ songs }) => songs))].map((title) => ({
            title,
            releases: groups
              .filter(({ songs }) => songs.includes(title))
              .map((group) => ({
                date: group.date,
                "artist-credit": [{ name: group.performer }],
                "release-group": {
                  id: group.id,
                  title: group.title,
                  "primary-type": group.type ?? "Album",
                },
              })),
          })),
        }),
        "/ws/2/release": () => {
          const id = url.searchParams.get("release-group")!;
          const { songs } = groups.find((group) => group.id === id)!;
          const tracks = [...songs, ...(hidden[id] ?? [])].map((title) => ({ title }));
          return { releases: [{ media: [{ tracks }] }] };
        },
        "/ws/2/release-group": () => ({
          "release-groups": groups.map(({ id, title }) => ({ id, title })),
        }),
      };
      return Promise.resolve(Response.json(answers[url.pathname]!()));
    },
  });
  return { ...client, asked };
}

async function checked(songs: Made[], source: ReturnType<typeof musicBrainz>) {
  const checks = new Map<string, AlbumCheck>();
  for (const folder of foldersOf(songs)) {
    const check = await source.checkAlbum(folder, 5000);
    expect(unpackAlbumCheck(packAlbumCheck(check))).toEqual(check);
    checks.set(folder.key, check);
  }
  return checks;
}

const winter = (...names: string[]) =>
  names.map((name, i) =>
    song(`Ada Reed/2020 - Winter (Deluxe)/0${i + 1} ${name}.m4a`, name, "Ada Reed"),
  );

test("only the songs that are on the album of their folder stay on it", async () => {
  const songs = winter(
    "Snow",
    "Rain’s End",
    "Somebody Elses Song",
    "Fogg Horn",
    "Hail (feat. Tom Vale)",
  );
  const source = musicBrainz(
    [
      {
        id: OTHER,
        title: "Winter",
        performer: "Ada Reed",
        type: "Single",
        songs: ["Snow", "Rain's End", "Hail"],
      },
      {
        id: HARBOR,
        title: "Winter",
        performer: "Ada Reed",
        date: "2018-05-01",
        songs: ["Snow", "Rain's End", "Hail"],
      },
    ],
    { [HARBOR]: ["Fog Horn"] },
  );
  const checks = await checked(songs, source);
  expect([...checks.values()]).toMatchObject([
    { result: "fits", releaseGroup: HARBOR, year: 2018, misfits: ["t2"] },
  ]);
  expect(albumsOf(songs, checks)).toEqual([
    ["Winter", 2018, "Ada Reed", ["Snow", "Rain’s End", "Fogg Horn", "Hail (feat. Tom Vale)"]],
  ]);
  // Nothing more is asked while the folder stays as it is.
  expect(albumsDue(foldersOf(songs), checks, 6000)).toEqual({ fetch: [], remove: [] });
  expect(albumsDue(foldersOf(winter("Snow")), checks, 6000).fetch).toHaveLength(1);
  expect(albumsDue([], checks, 6000).remove).toHaveLength(1);
});

test("a folder with the name of an album that has other songs is not that album", async () => {
  const songs = winter("One", "Two", "Three");
  const real = { id: HARBOR, title: "Winter", performer: "Ada Reed", songs: ["Snow", "Rain"] };
  expect(albumsOf(songs, await checked(songs, musicBrainz([real])))).toEqual([]);
  // One that MusicBrainz does not know stays as it is.
  const checks = await checked(songs, musicBrainz([]));
  expect([...checks.values()]).toMatchObject([{ result: "unknown" }]);
  expect(albumsOf(songs, checks)).toHaveLength(1);
});

test("a folder that does not look like an album is one when its songs fit", async () => {
  const songs = ["Snow", "Rain"].map((name) => song(`Films/A Film/${name}.m4a`, name, name));
  expect(albumsOf(songs)).toEqual([]);
  const film = { id: HARBOR, title: "A Film: Original Motion Picture Soundtrack", performer: "Tom Vale", date: "1992", songs: ["Snow", "Rain"] }; // prettier-ignore
  expect(albumsOf(songs, await checked(songs, musicBrainz([film])))).toEqual([
    ["A Film", 1992, null, ["Rain", "Snow"]],
  ]);
});

test("a busy MusicBrainz is asked again, and one that stays busy says nothing about the songs", async () => {
  const [folder] = foldersOf(winter("Snow"));
  let busy = 3;
  const client = (always: boolean) =>
    createMusicBrainz({
      wait: () => Promise.resolve(),
      fetch: () =>
        Promise.resolve(
          always || busy-- > 0
            ? new Response("{}", { status: 503 })
            : Response.json({ recordings: [], "release-groups": [] }),
        ),
    });
  expect(await client(false).checkAlbum(folder!)).toMatchObject({ result: "unknown" });
  await expect(client(true).checkAlbum(folder!)).rejects.toMatchObject({ reason: "offline" });
});
