import { describe, expect, test } from "vitest";
import {
  changeByName,
  episodeInfoSchema,
  episodeMarksAfterMove,
  marksAfterMove,
  placesByName,
  profileItemSchema,
  switchList,
  type NamedPlace,
} from "../../src/index.ts";

const list = (...episodes: [number, number, string | null, string?][]) =>
  episodes.map(([season, episode, name, airDate = null]) =>
    episodeInfoSchema.parse({ season, episode, name, airDate }),
  );
/** Like shows whose sources split the seasons in different ways, and list repeats among them. */
const episodes = list(
  [1, 1, "Harbor: The Red Mill", "2001-01-01"],
  [1, 2, "Valley: The Glass Barn", "2001-01-08"],
  [1, 3, "Northshire: The Underground House", "2001-01-15"],
  [2, 1, "Revisited - Harbor: The Red Mill (Revisited from S1 Ep1)", "2002-01-01"],
  [2, 2, "Coast: The Periscope House", "2002-01-08"],
  [2, 3, "Southshire: The Underground House", "2002-01-15"],
  [2, 4, "Hillford: Family House in the Rock", "2002-01-22"],
  [2, 5, "Hillford: The Water Tower", "2003-01-22"],
  [3, 1, "The Long Road: Part 1", "2004-01-01"],
  [3, 2, "The Long Road: Part 2", "2004-01-08"],
  [3, 3, "Old Stone Bridge", "2004-01-15"],
  [3, 4, "Episode 4", "2004-01-22"],
  [3, 5, "Timber Workshop", "2004-01-29"],
  [0, 1, "The Making of It", "2004-01-29"],
);
const findAll = (paths: string[], among = episodes, names: (string | null)[] = ["Mills", null]) => {
  const videos = paths.map((path) => ({ id: path, path, season: null, episode: null }));
  const places = placesByName(names, among, videos);
  return paths.map((path) => {
    const place = places.get(path);
    return place ? [place.season, place.episode, place.reason] : null;
  });
};
const find = (path: string) => findAll([path])[0];

describe("the name of an episode decides", () => {
  test.each([
    ["Mills - 1x01 - The Red Mill (Harbor).mkv", [1, 1, null]],
    ["Mills.S01E02.The.Glass.Barn.1080p.WEB-DL.x264-GRP.mkv", [1, 2, null]],
    ["Mills - 5x08 - The Glass Barn (Valley, Westshire).mkv", [1, 2, "other-number"]],
    ["Mills - S05E08 - Valley - The Glass Barn.mkv", [1, 2, "other-number"]],
    ["Mills 5x08 The Glass Barn, Valley, Westshire.mkv", [1, 2, "other-number"]],
    // A small difference, and another place.
    ["Mills - 1x01 - The Periscopes House (Bayville).mkv", [2, 2, "other-number"]],
    ["Mills - 1x01 - Old Stoen Bridge.mkv", [3, 3, "other-number"]],
    ["Old Stone Bridge - Mills S01E01.mkv", [3, 3, "other-number"]],
  ])("%s", (path, expected) => expect(find(path)).toEqual(expected));

  test("a repeat is only meant when the name or the folder says so", () => {
    expect(find("Mills - 4x01 - The Red Mill.mkv")).toEqual([1, 1, "other-number"]);
    expect(find("Mills - 4x01 - The Red Mill Revisited.mkv")).toEqual([2, 1, "other-number"]);
    // There, only the repeats are counted, so another number is no surprise.
    expect(find("Mills Revisited/Mills - 4x01 - The Red Mill.mkv")).toEqual([2, 1, null]);
    expect(find("Mills - 2x01 - The Red Mill.mkv")).toEqual([2, 1, null]);
  });

  describe("repeats in folders of their own, with their own numbers", () => {
    const among = list(
      [1, 1, "Harbor: The Red Mill", "2001-01-01"], [1, 2, "Valley: The Glass Barn", "2001-01-08"],
      [1, 3, "Coast: The Periscope House", "2001-01-15"], [1, 4, "Dunmoor: The Tin Roof", "2001-01-22"],
      [2, 1, "Kelby: The Salt Shed", "2002-01-01"],
      [2, 2, "Revisited - Harbor: The Red Mill (Revisited from S1 Ep1)", "2002-01-08"],
      [2, 3, "Revisited - Valley: The Glass Barn (Revisited from S1 Ep2)", "2002-01-15"],
      [3, 1, "Living by the Sea", "2003-01-01"],
      [4, 1, "2nd Revisit - Harbor: The Red Mill (Revisited from S1 Ep1 & S2 Ep2)", "2004-01-01"],
      [4, 2, "Coast Revisit", "2004-01-08"], [4, 3, "Hillford: The Long Pier", "2004-01-15"],
      [5, 1, "Northshire: Airfield Revisited", "2005-01-01"],
    ); // prettier-ignore
    const at = (...names: string[]) =>
      findAll(
        names.map((name) => {
          const [season, number, title] = name.split("|");
          return `Mills/Mills Revisited/Series ${season}/Mills Revisited - ${Number.parseInt(season!)}x0${number} - ${title}.mkv`;
        }),
        among,
      );

    test("go to the repeats in the list, and not to the episodes with their numbers", () => {
      expect(
        at(
          "1 (2002)|1|The Red Mill (Harbor)",
          "1 (2002)|2|Valley, Westshire",
          "2 (2003)|1|Living by the Sea",
          "3 (2004-05)|1|Harbor",
          "3 (2004-05)|2|The Periscope House, Coast",
          "3 (2004-05)|3|The Metal House",
        ),
      ).toEqual([
        [2, 2, null],
        [2, 3, null],
        [3, 1, null],
        [4, 1, null],
        [4, 2, null],
        // Only its place among the others tells this one, so a person should look.
        [5, 1, "other-number"],
      ]);
    });

    test("go to an episode that the list does not call a repeat, by the place in brackets", () => {
      const more = [...among, ...list([2, 4, "Westshire 2002", "2002-02-01"])];
      const path =
        "Mills/Mills Revisited/Series 1 (2002)/Mills Revisited - 1x03 - The Old Castle (Moor, North Westshire).mkv";
      expect(findAll([path], more)).toEqual([[2, 4, "other-number"]]);
    });

    test("are told apart by their order when the folders have no years", () => {
      expect(at("1|1|The Red Mill", "1|2|The Glass Barn", "2|1|The Red Mill", "2|2|Coast")).toEqual([
        [2, 2, null],
        [2, 3, null],
        [4, 1, null],
        [4, 2, null],
      ]); // prettier-ignore
    });

    test("are pointed out when nothing in the list fits", () => {
      expect(at("1 (2002)|3|The Old Quarry")).toEqual([[1, 3, "other-name"]]);
      expect(at("9 (2009)|9|The Old Quarry")).toEqual([null]);
    });

    test("do not change where the other videos of the show go", () => {
      const own = "Mills/Mills/Series 1 (2001)/Mills - 1x01 - Harbor.mkv";
      const repeat = "Mills/Mills Revisited/Series 1 (2002)/Mills Revisited - 1x01 - Harbor.mkv";
      expect(findAll([own, repeat], among)).toEqual([
        [1, 1, null],
        [2, 2, null],
      ]);
    });
  });

  test("two episodes of one name are told apart by the place, the year or the other video", () => {
    const own = "Mills - 1x03 - The Underground House.mkv";
    const other = "Mills - 6x01 - The Underground House.mkv";
    expect(find(other)).toBeNull();
    expect(findAll([own, other])).toEqual([[1, 3, null], [2, 3, "other-number"]]); // prettier-ignore
    expect(find("Mills - 6x01 - The Underground House (Southshire).mkv")).toEqual([2, 3, "other-number"]); // prettier-ignore
    expect(find("Series 6 (2002)/Mills - 6x01 - The Underground House.mkv")).toEqual([2, 3, "other-number"]); // prettier-ignore
  });

  test("with the year of the season, the place is enough", () => {
    const name = "Mills - 1x01 - Hillford, West Riding.mkv";
    expect(find(`Series 1/${name}`)).toEqual([1, 1, "other-name"]);
    expect(find(`Series 1 (2002)/${name}`)).toEqual([2, 4, "other-number"]);
    expect(find(`Season 1 (2003)/${name}`)).toEqual([2, 5, "other-number"]);
  });

  describe("the other videos of a folder tell its season in the list", () => {
    // The files count the seasons without the first two, and leave out the repeat.
    const among = list(
      [1, 1, "The Old Quarry"], [1, 2, "The Tin Roof"], [1, 3, "The Long Pier"], [1, 4, "The Salt Shed"],
      [3, 1, "Harbor", "2021-09-01"], [3, 2, "Valley Revisit", "2021-09-08"], [3, 3, "Dunmoor, Westland: Black House", "2021-09-15"],
      [3, 4, "Northshire 2021", "2021-09-22"], [3, 5, "Hillford", "2021-09-29"],
    ); // prettier-ignore
    const at = (...names: string[]) =>
      findAll(names.map((name) => `Mills/Series 1 (2021)/Mills - 1x0${name}.mkv`), among); // prettier-ignore

    test("also for a place that the list writes in another way or does not have", () => {
      expect(at("1 - Harbor", "2 - Dunmoor, Dun and Moor", "3 - Kelby", "4 - Hillford")).toEqual([
        [3, 1, "other-number"],
        [3, 3, "other-number"],
        [3, 4, "other-number"],
        [3, 5, "other-number"],
      ]);
    });

    test("but not when there is only one, or when they do not fit the order", () => {
      expect(at("1 - Harbor", "3 - Kelby")[1]).toEqual([1, 3, "other-name"]);
      expect(at("1 - Hillford", "3 - Kelby", "4 - Harbor")[1]).toEqual([1, 3, "other-name"]);
      expect(at("1 - Harbor", "3 - Kelby", "4 - The Salt Shed")[1]).toEqual([1, 3, "other-name"]);
    });

    test("and not to an episode that another video has by its name", () => {
      const own = ["1 - Harbor", "3 - Kelby", "4 - Hillford"].map(
        (name) => `Mills/Series 1 (2021)/Mills - 1x0${name}.mkv`,
      );
      const other = "Mills/More/Mills - 3x04 - Northshire.mkv";
      expect(findAll([...own, other], among)[1]).toEqual([1, 3, "other-name"]);
    });
  });

  describe("an episode that has the name of the show", () => {
    const among = list([1, 1, "Into the Ring"], [1, 2, "Kestrel"], [2, 1, "Bang"], [2, 2, ".380"], [2, 3, "The Tunnel"]); // prettier-ignore
    const names = ["Captain's Kestrel"];
    const at = (name: string, season: number | null = null, episode: number | null = null) => {
      const path = `Captain's Kestrel/Season 2/Kestrel - ${name} (720p).mkv`;
      const place = placesByName(names, among, [{ id: "a", path, season, episode }]).get("a");
      return place && [place.season, place.episode, place.reason];
    };

    test("does not get a file whose own name is only a number", () => {
      expect(at("2x02 - .380")).toEqual([2, 2, null]);
      // It was moved there by an earlier version.
      expect(at("2x02 - .380", 1, 2)).toEqual([2, 2, null]);
      // Not the name of that episode, so the number in the file name stays.
      expect(at("2x03 - .380")).toBeUndefined();
    });

    test("does not get a file without a name of its own", () => {
      expect(at("2x03")).toBeUndefined();
      expect(at("2x03", 2, 3)).toBeUndefined();
      expect(at("2x03", 1, 2)).toEqual([2, 3, null]);
    });

    test("still gets a file that has its name after the number", () => {
      expect(at("1x02 - Kestrel")).toEqual([1, 2, null]);
      expect(at("2x01 - Kestrel")).toEqual([1, 2, "other-number"]);
      expect(at("2x01 - Bang")).toEqual([2, 1, null]);
    });
  });

  test("a part keeps its number", () => {
    expect(find("Mills - 1x01 - The Long Road (2).mkv")).toEqual([3, 2, "other-number"]);
    expect(find("Mills - 1x01 - The Long Road Part One.mkv")).toEqual([3, 1, "other-number"]);
    expect(find("Mills - 1x01 - The Long Road Part III.mkv")).toEqual([1, 1, "other-name"]);
  });

  test("a name that no episode has is only pointed out", () => {
    expect(find("Mills - 1x01 - Something Else.mkv")).toEqual([1, 1, "other-name"]);
    // One other word can be another episode.
    expect(find("Mills - 1x01 - The Red Hill.mkv")).toEqual([1, 1, null]);
    expect(find("Mills - 1x02 - The Red Hill.mkv")).toEqual([1, 2, "other-name"]);
    // Nothing to compare with.
    expect(find("Mills - 3x04 - Something Else.mkv")).toBeNull();
    expect(find("Mills - 9x09 - Something Else.mkv")).toBeNull();
    expect(find("Mills - 0x01 - Something Else.mkv")).toBeNull();
    expect(find("Mills - 1x01 - משהו אחר.mkv")).toBeNull();
  });

  test.each([
    "Mills S01E01.mkv",
    "Mills.S01E01.PROPER.HDTV.x264-GRP.mkv",
    "Mills.S01E01.INTERNAL.WEB.H264-GRP.mkv",
    "Mills.S01E01-GRP.mkv",
    "Mills 1x01 Episode 1.mkv",
    "Mills US S01E01 720p.mkv",
  ])("without a name, the numbers count: %s", (path) => expect(find(path)).toBeNull());

  test("several episodes in one file", () => {
    const run = (path: string) =>
      placesByName(["Mills"], episodes, [{ id: "a", path, season: 1, episode: 1 }]).get("a");
    expect(run("Mills S01E01-E02 The Red Mill + The Glass Barn.mkv")).toMatchObject({ season: 1, episode: 1, episodeEnd: 2, reason: null }); // prettier-ignore
    expect(run("Mills S05E03-E04 The Red Mill + The Glass Barn.mkv")).toMatchObject({ season: 1, episode: 1, episodeEnd: 2, reason: "other-number" }); // prettier-ignore
    expect(run("Mills S05E03-E04 Something + The Glass Barn.mkv")).toBeUndefined();
  });

  test("a file with a number and a name for each of its episodes has all of them", () => {
    const among = list(
      [1, 1, "The Red Mill (1)"],
      [1, 2, "The Glass Barn (2)"],
      [1, 3, "Old Stone Bridge"],
      [1, 4, "Timber Workshop"],
    );
    const change = (path: string, reviewReason: "other-name" | null = null) => {
      const file = { path, season: 1, episode: 1, episodeEnd: null };
      const place = placesByName(["Mills"], among, [{ id: "a", ...file }]).get("a");
      return place && changeByName({ ...file, needsReview: reviewReason !== null, reviewReason }, place); // prettier-ignore
    };
    const both = { season: 1, episode: 1, episodeEnd: 2, reason: null };
    expect(change("Mills - 1x01 - The Red Mill - 1x02 - The Glass Barn.avi")).toEqual(both);
    expect(change("Mills - 1x01 - The Red Mill - 1x02 - The Glass Barn.avi", "other-name")).toEqual(both); // prettier-ignore
    expect(change("Mills.S01E01.The.Red.Mill.S01E02.The.Glass.Barn.720p.mkv")).toEqual(both);
    expect(change("Mills - 1x01 - 1x02.avi")).toEqual(both);
    // The names still decide when they are those of other episodes.
    expect(change("Mills - 1x01 - Old Stone Bridge - 1x02 - Timber Workshop.avi")).toEqual({ season: 1, episode: 3, episodeEnd: 4, reason: "other-number" }); // prettier-ignore
  });

  test("a file with one number that names several episodes has all of them", () => {
    const at = (path: string, season: number | null = 1, episode: number | null = 1) => {
      const place = placesByName(["Mills"], episodes, [{ id: "a", path, season, episode }]).get(
        "a",
      );
      return place && [place.season, place.episode, place.episodeEnd, place.reason];
    };
    expect(at("Mills - 1x01 - The Red Mill - The Glass Barn (1080p).mp4")).toEqual([1, 1, 2, null]);
    expect(at("Mills - 1x05 - The Periscopes House - The Undergruond House (1080p).mp4")).toEqual([2, 2, 3, "other-number"]); // prettier-ignore
    expect(at("Mills 1x05 The Red Mill & The Glass Barn.mp4")).toEqual([1, 1, 2, "other-number"]);
    expect(at("Mills - The Red Mill - The Glass Barn.mp4", null, null)).toEqual([1, 1, 2, null]);
    // Not in a row, or only one of them is known.
    expect(at("Mills - 1x01 - The Red Mill - Timber Workshops.mp4")?.[2]).toBeNull();
    expect(at("Mills - 1x01 - The Red Mill - Something Else.mp4")?.[2]).toBeNull();
  });

  test("files that are numbered by pairs of episodes", () => {
    const pairs = list(
      [1, 1, "The Lost Kite"], [1, 2, "Baking With Ben"], [1, 3, "Ben on Ice"], [1, 4, "Rosa's Lost Tooth"],
      [1, 5, "Judge Ben"], [1, 6, "Umpire Ben"],
    ); // prettier-ignore
    const videos = [
      "Kite Street - 1x01 - The Lost Kite - Baking with Ben.mp4",
      "Kite Street - 1x02 - Ben on Ice - Rosas Lost Tooth.mp4",
      "Kite.Street.S01E03.Judge.Ben.Umpire.Ben.1080p.WEB-DL.mp4",
    ].map((path, i) => ({ id: String(i), path, season: 1, episode: i + 1 }));
    expect([...placesByName(["Kite Street"], pairs, videos).values()]).toEqual([
      { season: 1, episode: 1, episodeEnd: 2, reason: null },
      { season: 1, episode: 3, episodeEnd: 4, reason: "other-number" },
      { season: 1, episode: 5, episodeEnd: 6, reason: "other-number" },
    ]);
  });

  describe("a file with two episodes, of which the list has one under another name", () => {
    const [first, second, third] = ["2001-01-01", "2001-01-08", "2001-01-15"];
    const pairs = (...more: [number, number, string, string?][]) =>
      list(
        [1, 1, "The Lost Kite", first], [1, 2, "Baking With Ben", first],
        [1, 3, "Otters on Watch", second], [1, 4, "Rosa's Garden Party", second],
        [1, 5, "Snowball", third], [1, 6, "Moon at Noon", third],
        ...more,
      ).map((one) => ({ ...one, runtimeMinutes: 15 })); // prettier-ignore
    const at = (
      name: string,
      minutes: number | null = 24,
      more: string[] = [],
      among = pairs(),
    ) => {
      const videos = [name, ...more].map((one, i) => ({
        id: String(i), path: `Kite Street - ${one}.mp4`, season: null, episode: null,
        durationSeconds: minutes && minutes * 60,
      })); // prettier-ignore
      const place = placesByName(["Kite Street"], among, videos).get("0");
      return place && [place.episode, place.episodeEnd, place.reason];
    };

    test("has both when they are all of one day", () => {
      expect(at("1x02 - Otter Rescue - Rosa's Garden Party")).toEqual([3, 4, "other-number"]);
      expect(at("1x03 - Snowball - Moon in the Daytime")).toEqual([5, 6, "other-number"]);
      expect(at("1x03 - Snowball - Moon in the Daytime", null)).toEqual([5, 6, "other-number"]);
      // The number is right, but a person should see the other name.
      expect(at("1x01 - The Lost Kite - Cake Day")).toEqual([1, 2, "other-name"]);
      const copy = ["1x02 - Otter Rescue - Rosa's Garden Party (copy)"];
      expect(at("1x02 - Otter Rescue - Rosa's Garden Party", 24, copy)).toEqual([3, 4, "other-number"]); // prettier-ignore
    });

    test("has one when something speaks against it", () => {
      // The file is as long as one episode.
      expect(at("1x02 - Otter Rescue - Rosa's Garden Party", 14)?.[1]).toBeNull();
      // Another video is the other episode.
      expect(at("1x02 - Otter Rescue - Rosa's Garden Party", 24, ["1x03 - Otters on Watch"])?.[1]).toBeNull(); // prettier-ignore
      const videos = [
        { id: "a", path: "Kite Street - 1x02 - Otter Rescue - Rosa's Garden Party.mp4", season: 1, episode: 4 },
        { id: "b", path: "Kite Street - 1x09 - Snowball.mp4", season: 1, episode: 3, isByHand: true },
      ]; // prettier-ignore
      expect(placesByName(["Kite Street"], pairs(), videos).get("a")?.episodeEnd).toBeNull();
      // The names are in the wrong order, or the other part is an episode of another day.
      expect(at("1x02 - Rosa's Garden Party - Otter Rescue")?.[1]).toBeNull();
      expect(at("1x02 - The Lost Kite - Rosa's Garden Party")?.[1]).toBeNull();
      // Neither name is known.
      expect(at("1x02 - Otter Rescue - Tea for Two")?.[1]).toBeNull();
      // More came out on that day.
      const many = pairs([1, 7, "Late Show", second]);
      expect(at("1x02 - Otter Rescue - Rosa's Garden Party", 24, [], many)?.[1]).toBeNull();
    });
  });

  describe("names beside one that fits", () => {
    const among = list(
      [2, 1, "Mirror on My Penguin", "2001-01-01"], [2, 2, "Hide and Peek!", "2001-01-01"],
      [2, 3, "Chllly and the Duke", "2001-01-01"], [2, 4, "Favorite Toy", "2001-01-01"],
      [2, 5, "Red Road 1", "2001-01-01"], [2, 6, "Chilly", "2001-01-01"], [2, 7, "Snowball", "2001-01-01"],
    ); // prettier-ignore
    const at = (name: string) => {
      const path = `Kite Street - ${name} (720p).mp4`;
      const videos = [{ id: "a", path, season: null, episode: null }];
      const place = placesByName(["Kite Street"], among, videos).get("a");
      return place && [place.episode, place.episodeEnd, place.reason];
    };

    test("may be spelled in another way", () => {
      expect(at("2x01 - Mirror on My Penguin - Hike and Peek!")).toEqual([1, 2, null]);
      expect(at("1x09 - Mirror on My Penguin - Hike and Peek!")).toEqual([1, 2, "other-number"]);
      expect(at("1x09 - Chilly and the Duke - Favorite Toy")).toEqual([3, 4, "other-number"]);
    });

    test("must be close, in the right order and of the same part", () => {
      expect(at("1x09 - Mirror on My Penguin - Baking Day")?.[1] ?? null).toBeNull();
      expect(at("1x09 - Hike and Peek! - Mirror on My Penguin")?.[1] ?? null).toBeNull();
      expect(at("1x09 - Favorite Toy - Red Road 2")?.[1] ?? null).toBeNull();
    });
  });

  test("a length that other files with two episodes have is right, whatever the list says", () => {
    const among = list(
      [1, 1, "The Lost Kite", "2001-01-01"], [1, 2, "Baking With Ben", "2001-01-01"],
      [1, 3, "Otters on Watch", "2001-01-08"], [1, 4, "Rosa's Garden Party", "2001-01-08"],
    ).map((one) => ({ ...one, runtimeMinutes: 25 })); // prettier-ignore
    const names = ["1x02 - Otter Rescue - Rosa's Garden Party", "1x01 - The Lost Kite - Baking With Ben"]; // prettier-ignore
    const videos = names.map((name) => ({
      id: name, path: `Kite Street - ${name}.mp4`, season: null, episode: null, durationSeconds: 1446,
    })); // prettier-ignore
    const end = (some: typeof videos) =>
      placesByName(["Kite Street"], among, some).get(names[0]!)?.episodeEnd;
    expect(end(videos)).toBe(4);
    expect(end(videos.slice(0, 1))).toBeNull();
  });

  test("the parts of an episode that the list has as one belong to it", () => {
    const among = list([4, 1, "Birthday Emergency"], [4, 2, "Camel Trouble"], [4, 7, "Helpers to the Rescue"], [4, 8, "The Long Road (1)"], [4, 9, "Snowball"]); // prettier-ignore
    const at = (name: string) => findAll([`Mills - ${name} (1080p).mkv`], among)[0];
    expect(at("4x01 - Helpers to the Rescue, Part 1")).toEqual([4, 7, "other-number"]);
    expect(at("4X02 - Helpers To The Rescue, Part 2")).toEqual([4, 7, "other-number"]);
    expect(at("4x07 - Helpers to the Rescue (1)")).toEqual([4, 7, null]);
    // The list has parts of this one, so the second is another episode.
    expect(at("4x02 - The Long Road, Part 2")).toEqual([4, 2, "other-name"]);
  });

  describe("another translation of the names", () => {
    const names: [listed: string, inFile: string][] = [
      ["The Child of the Winter Moon", "Born in the Cold"],
      ["Into the Valley for the First Time", "First Walk to the Valley"],
      ["The Valley, Owls and Foxes", "Alarm in the Valley"],
      ["A Drum I Can Hear", "Hearing the Drummer"],
      ["Stranger in the Tower", "Stranger in the Keep"],
      ["Fishermen Face to Face", "Borrowing Without Asking"],
      ["A Drum in the Cellar", "The Drummer Below"],
      ["Poor Fishermen", "Miserable Fishermen"],
      ["The Endless Quarrel (Part 1)", "Endless Arguing (1)"],
      ["The Endless Quarrel (Part 2)", "Endless Arguing (2)"],
      ["The Lost Lantern", "The Lost Lantern"],
      ["Race at Dusk", "Contest of the Boats"],
    ];
    const translated = list(
      ...names.map(([name], i): [number, number, string] => [1, i + 1, name]),
    );
    const reasons = (titles: string[]) => {
      const videos = titles.map((title, i) => ({
        id: String(i), path: `Harbor (2014)/Season 1/Harbor (2014) - 1x${String(i + 1).padStart(2, "0")} - ${title} (1080p).mkv`, season: 1, episode: i + 1,
      })); // prettier-ignore
      const places = placesByName(["Harbor"], translated, videos);
      expect(videos.map(({ id }) => places.get(id)?.episode)).toEqual(titles.map((_, i) => i + 1));
      return videos.map(({ id }) => places.get(id)?.reason);
    };

    test("stays at its numbers, and nobody is asked", () => {
      expect(new Set(reasons(names.map(([, inFile]) => inFile)))).toEqual(new Set([null]));
    });

    test("one other name among the right ones is still pointed out", () => {
      const titles = names.map(([name]) => name);
      titles[5] = "Something Else";
      expect(reasons(titles).flatMap((reason, i) => (reason ? [i] : []))).toEqual([5]);
    });

    test("names that all differ are another series, and pointed out", () => {
      const other = names.map((_, i) => `Copper Kettle ${"abcdefghijkl"[i]!.repeat(4)}`);
      expect(new Set(reasons(other))).toEqual(new Set(["other-name"]));
    });
  });

  test("a video without numbers gets those of its name", () => {
    expect(find("Mills - The Glass Barn.mkv")).toEqual([1, 2, null]);
    expect(find("03 - Mills - Timber Workshops.mkv")).toEqual([3, 5, null]);
    expect(find("Mills - The Underground House.mkv")).toBeNull();
    expect(find("Mills - Something Else.mkv")).toBeNull();
  });
});

test("a video of season 1.5 stays there, also when an episode has a similar name", () => {
  const path = "Mills/Season 1.5 - Shorts/Mills - 1.5x01 - The Red Mill.mkv";
  expect(find(path)).toEqual([10015, 1, null]);
  expect(findAll([path], [])).toEqual([[10015, 1, null]]);
});

describe("names without numbers that need another look", () => {
  const named = (...names: string[]) =>
    list(...names.map((name, i): [number, number, string] => [1, i + 1, name]));
  const usual = ["The Glass Barn", "Old Stone Bridge", "Timber Workshop", "Water Tower"];
  const files = usual.map((name) => `${name} Mills (1080p).mp4`);
  /** The first path, among the files of the other episodes. */
  const findIn = (names: string[], path: string, more = files) =>
    findAll([path, ...more], named(...names, ...usual))[0];

  test("what follows the name of the show does not count", () => {
    const names = ["Red Harbor", "Lantern", "Snowfall"];
    expect(findIn(names, "Red Harbor Mills - The One With The 'Big' Boats (1080p).mp4")).toEqual([1, 1, null]); // prettier-ignore
    // Not even the names of other episodes.
    expect(findIn(names, "Red Harbor Mills - The Sequel To Lantern And Snowfall.mp4")).toEqual([1, 1, null]); // prettier-ignore
    expect(findIn(names, "Green Harbor Mills - The Sequel To Lantern.mp4")).toBeNull();
  });

  test("a name can be a number, unless the numbers count the videos", () => {
    expect(findIn(["400"], "400 Mills (1080p).mp4")).toEqual([1, 1, null]);
    expect(findIn(["400"], "65 Mills (1080p).mp4")).toBeNull();
    expect(findIn(["400"], "Mills - 400 (1080p).mp4")).toEqual([1, 1, null]);
    expect(findIn(["400"], "400.mp4")).toBeNull();
    const counted = ["398 Mills.mp4", "399 Mills.mp4", "401 Mills.mp4"];
    expect(findIn(["400"], "400 Mills.mp4", counted)).toBeNull();
    expect(findIn(["400", "401", "402"], "400 Mills (1080p).mp4")).toBeNull();
  });

  test("a name can be that of the show, twice", () => {
    const names = ["Mills Mills (100th Episode Special)"];
    expect(findIn(names, "'Mills' Mills (100th Episode Bonus) (1080p).mp4")).toEqual([1, 1, null]);
    expect(findIn(names, "'Mills' Mills (300th Episode Bonus) (1080p).mp4")).toBeNull();
    expect(findIn(names, "Mills (100th Episode Bonus) (1080p).mp4")).toBeNull();
  });

  test("the same words can stand in other places", () => {
    const names = ["Snowfall (Teaser)", "Snowfall", "Mills (Written by a Machine)"];
    const among = (path: string) => findAll([path], named(...names), ["Honest Mills"])[0];
    expect(among("Honest Teaser - Snowfall (1080p).mp4")).toEqual([1, 1, null]);
    expect(among("Honest Mills - Snowfall (1080p).mp4")).toEqual([1, 2, null]);
    expect(among("Honest Teaser - Lantern (1080p).mp4")).toBeNull();
    expect(among("Honest Mills - Honest Mills (Written by a Machine).mp4")).toEqual([1, 3, null]);
  });

  test("a folder that is repeated in front of the title is no part of it", () => {
    const names = ["The Last Storm"];
    expect(findIn(names, "Red Kite/Mills - Red Kite - The Last Storm.mp4")).toEqual([1, 1, null]);
    expect(findIn(names, "Other/Mills - Red Kite - The Last Storm.mp4")).toBeNull();
    // A longer title that is not listed is not one of its parts.
    expect(findIn(["Red Kite: The Storm"], "Mills - Red Kite - The Last Storm.mp4")).toBeNull();
  });

  test("the beginning of one name is a guess that a person should see", () => {
    const names = ["Red Kite and the Hidden Wheel"];
    const path = "Red Kite Mills (1080p).mp4";
    expect(findIn(names, path)).toEqual([1, 1, "unsure"]);
    const taken = [...files, "Red Kite and the Hidden Wheel Mills.mp4"];
    expect(findIn(names, path, taken)).toBeNull();
    expect(findIn([...names, "Red Kite: The Return"], "Red Kit Mills.mp4")).toBeNull();
    expect(findIn([...names, "Red Kite and the Last Storm"], path)).toBeNull();
    expect(findIn(["Red Kite Begins"], path)).toBeNull();
  });
});

test("one more word beside the same number is a guess that a person should see", () => {
  const usual = ["Rain", "Kite", "Harbor", "Snowfall", "Lantern", "Marble"];
  const files = usual.map((name) => `${name} in 9 Minutes and Told by Cats.mp4`);
  const among = list([1, 1, "Red Mill 1"], [1, 2, "Red Mill 2"], [1, 3, "Orchard Bleak"], [1, 4, "Orchard Bright"], [1, 5, "Timber"], [1, 6, "Old Road (1951)"]); // prettier-ignore
  const findIn = (path: string, more: string[] = []) =>
    findAll([path, ...files, ...more], among, ["9 Minute Theatre"])[0];
  // The end is shorter than that of the other files.
  expect(findIn("Red Mill Medley Part 2 Told by Cats.mp4")).toEqual([1, 2, "unsure"]);
  expect(findIn("Timber Told by Cats.mp4")).toEqual([1, 5, null]);
  expect(findIn("Old Road (1951) Told by Cats.mp4")).toEqual([1, 6, null]);
  expect(findIn("Old Road (2005) Told by Cats.mp4")).toBeNull();
  expect(findIn("Red Mill Medley Part 3 Told by Cats.mp4")).toBeNull();
  expect(findIn("Red Mill Medley Told by Cats.mp4")).toBeNull();
  expect(findIn("Red Mill Medley Part 2 Told by Cats.mp4", ["Red Mill 2.mp4"])).toBeNull();
  // Two episodes fit, and nothing says which it is.
  expect(findIn("Orchard in 9 Minutes and Told by Cats.mp4")).toBeNull();
});

describe("one file with all chapters of a story", () => {
  const chapters = ["Chapter One", "Chapter Two", "Chapter: Three", "Chapter Four"];
  const stories = (minutes: number | null) =>
    ["Ann Miller", "Ben Carter", "Cleo Potter"].flatMap((name, story) =>
      chapters.map((chapter, i) =>
        episodeInfoSchema.parse({
          season: 1,
          episode: story * 4 + i + 1,
          name: `${name}: ${chapter}`,
          runtimeMinutes: minutes,
        }),
      ),
    );
  const findIn = (files: [string, number | null][], minutes: number | null = 2) => {
    const videos = files.map(([name, seconds]) => ({
      id: name, path: `Mills/Short Cuts/Season 1/Mills - Short Cuts - ${name}.mkv`,
      season: null, episode: null, durationSeconds: seconds,
    })); // prettier-ignore
    const places = placesByName(["Mills: Short Cuts"], stories(minutes), videos);
    return files.map(([name]) => {
      const place = places.get(name);
      return place ? [place.episode, place.episodeEnd, place.reason] : null;
    });
  };
  const all = (a: number | null, b: number | null, c: number | null): [string, number | null][] => [
    ["01 - Ann Miller", a],
    ["02 - Ben Carter", b],
    ["03 - Cleo Potter", c],
  ];

  test("the name and the length say so", () => {
    const right = [[1, 4, null], [5, 8, null], [9, 12, null]]; // prettier-ignore
    expect(findIn(all(488, 467, 524))).toEqual(right);
    // Another source rounds the minutes up.
    expect(findIn(all(488, 467, 524), 3)).toEqual(right);
    expect(findIn([["Ben Carter (720p)", 467]])).toEqual([[5, 8, null]]);
  });

  test("a file as long as one chapter is one", () => {
    expect(findIn([["02 - Ben Carter", 125]])).toEqual([[6, null, null]]);
    expect(findIn([["Ben Carter - Chapter Three", 125]])).toEqual([[7, null, null]]);
    expect(findIn([["Ben Carter - Chapter Three", 480]])).toEqual([[7, null, null]]);
  });

  test("a person looks when the length does not tell", () => {
    expect(findIn(all(null, 467, 3000))).toEqual([[1, 4, "unsure"], [5, 8, null], [9, 12, "unsure"]]); // prettier-ignore
    expect(findIn(all(488, 467, 524), null)[1]).toEqual([5, 8, "unsure"]);
    // These are more likely two of its chapters.
    expect(findIn([["01 - Ben Carter", null], ["02 - Ben Carter", null]])).toEqual([[5, null, null], [6, null, null]]); // prettier-ignore
  });
});

describe("names that are almost the same", () => {
  const among = list(
    [2015, 1, "Red Kite against Harbor: Dawn of the Mill (Teaser)", "2015-04-01"],
    [2016, 2, "Red Kite against Harbor", "2016-07-01"],
    [2016, 3, "Orchard Ep III: Return of the Timber", "2016-08-01"],
    [2016, 4, "Lantern Island w/ Ann Miller", "2016-08-08"],
    [2016, 5, "Marble Squad", "2016-09-01"],
    [2021, 5, "The Marble Squad", "2021-09-01"],
    [2019, 6, "Owners of the Valley", "2019-08-01"],
    [2026, 6, "Owners of the Valley", "2026-08-01"],
    [2017, 7, "The Prizes", "2017-08-01"],
    [2016, 7, "The Prizes", "2016-08-15"],
    [2018, 8, "Snowfall (Teaser)", "2018-08-01"],
  ); // prettier-ignore
  const findIn = (...names: string[]) =>
    findAll(names.map((name) => `Sharp Trailers/${name} (1080p).mp4`), among, ["Sharp Trailers"]); // prettier-ignore

  test("a teaser is not the video that it is about", () => {
    const teaser = "Sharp Teaser - Red Kite against Harbor - Dawn of the Mill";
    const trailer = "Sharp Trailers - Red Kite against Harbor - Dawn of the Mill";
    expect(findIn(teaser, trailer)).toEqual([[2015, 1, null], [2016, 2, "unsure"]]); // prettier-ignore
    // Where the list has only a teaser, it can be that after all.
    expect(findIn("Sharp Trailers - Snowfall")).toEqual([[2018, 8, "unsure"]]);
    expect(findIn("Sharp Trailers - Snowfall", "Sharp Teaser - Snowfall")).toEqual([null, [2018, 8, null]]); // prettier-ignore
  });

  test.each([
    ["Orchard - Episode III - Return of the Timber", [2016, 3, null]],
    ["Lantern - Island (with Ann Miller)", [2016, 4, null]],
    ["Marble Squad", [2016, 5, null]],
    ["The Marble Squad", [2021, 5, null]],
  ])("%s", (name, expected) => expect(findIn(`Sharp Trailers - ${name}`)).toEqual([expected]));

  test("one of two episodes with the same name is a guess", () => {
    // It is about a film of that year, so it cannot be older.
    expect(findIn("Sharp Trailers - Owners of the Valley (1987)")).toEqual([[2019, 6, "unsure"]]);
    expect(findIn("Sharp Trailers - Owners of the Valley (2026)")).toEqual([[2026, 6, null]]);
    expect(findIn("Sharp Trailers - The Prizes")).toEqual([[2016, 7, "unsure"]]);
    expect(findIn("Sharp Trailers - The Prizes", "Sub/Sharp Trailers - The Prizes")).toEqual([null, null]); // prettier-ignore
  });
});

describe("the name of the show after the title", () => {
  const among = list(
    [2016, 1, "Marble Squad", "2016-09-01"], [2021, 2, "The Marble Squad", "2021-09-01"],
    [2016, 3, "Kite Game"], [2025, 3, "Kite Game S2"],
    ...["Harbor", "Lantern", "Orchard", "Snowfall", "Timber"].flatMap(
      (name, i): [number, number, string][] => [[2010, i + 1, name], [2011, i + 1, `${name} 2`]],
    ),
  ); // prettier-ignore
  const findIn = (names: string[], season: number | null = null, episode: number | null = null) => {
    const videos = names.map((name) => ({ id: name, path: `Sharp Talks/${name} (1080p).mp4`, season, episode })); // prettier-ignore
    const places = placesByName(["Sharp Talks"], among, videos);
    return names.map((name) => {
      const place = places.get(name);
      return place ? [place.season, place.episode, place.reason] : null;
    });
  };

  test("The article counts, wherever the video is now", () => {
    const names = ["Marble Squad Sharp Talk", "The Marble Squad Sharp Talk"];
    const right = [[2016, 1, null], [2021, 2, null]]; // prettier-ignore
    expect(findIn(names)).toEqual(right);
    // Each stays or moves to its own, also from the place of the other.
    expect(findIn(names, 2016, 1)).toEqual(right);
    expect(findIn(names, 2021, 2)).toEqual(right);
    expect(findIn(["The Marble Squad Sharp Talk - Another Go"], 2016, 1)).toEqual([[2021, 2, null]]); // prettier-ignore
  });

  test("a season before it counts too", () => {
    expect(findIn(["Kite Game (Season 2) Sharp Talk - Another Go"])).toEqual([[2025, 3, null]]);
  });

  test("a number before it is no part of an ending that files share", () => {
    const files = ["Harbor", "Lantern", "Orchard", "Snowfall", "Timber"].map((name) => `${name} II Sharp Talk`); // prettier-ignore
    expect(findIn(files)).toEqual([1, 2, 3, 4, 5].map((episode) => [2011, episode, null]));
  });
});

describe("films and seasons of one name", () => {
  const among = list(
    [2018, 1, "Night Orchard (1978)"],
    [2019, 1, "Night Orchard (2018)"],
    [2018, 2, "Kite Game"],
    [2025, 2, "Kite Game S2"],
    [2025, 3, "Lantern Hill (Season 3)"],
    [2024, 4, "Timber Wars Seasons 1-3"],
    [2024, 5, "Harbor Tales Vol. 2"],
    [2026, 6, "The Marble Galaxy Movie"],
    [2020, 7, "Snowfall (ft Ann Miller)"],
    [2023, 7, "Snowfall (2023)"],
    [2023, 8, "Rain (2022)"],
  ); // prettier-ignore
  const findIn = (name: string) =>
    findAll([`Sharp Trailers/Sharp Trailers - ${name} (1080p).mp4`], among, ["Sharp Trailers"])[0]; // prettier-ignore
  test.each([
    ["Night Orchard (2018)", [2019, 1, null]],
    ["Night Orchard (1978)", [2018, 1, null]],
    ["Night Orchard (2007)", null],
    ["Kite Game", [2018, 2, null]],
    ["Kite Game (Season 1)", [2018, 2, null]],
    ["Kite Game (Season 2)", [2025, 2, null]],
    ["Kite Game Season 2", [2025, 2, null]],
    ["Kite Game (Season 3)", null],
    ["Lantern Hill S3", [2025, 3, null]],
    ["Timber Wars (Season 1-3)", [2024, 4, null]],
    ["Harbor Tales Volume 2", [2024, 5, null]],
    ["Marble Galaxy", [2026, 6, "unsure"]],
    ["Snowfall", [2020, 7, "unsure"]],
    // Sources can disagree by a year.
    ["Rain (2021)", [2023, 8, "unsure"]],
    ["Rain (1990)", null],
  ])("%s", (name, expected) => expect(findIn(name)).toEqual(expected));

  test("a season in the name of a file is usually one of the series itself", () => {
    expect(find("Mills - Old Stone Bridge (Season 2).mkv")).toEqual([3, 3, null]);
  });
});

describe("episodes that only have a number for a name", () => {
  const files = (tail: (n: number) => string) =>
    [1, 2, 3].map((n) => `Red Mill_ Digital Series - Episode ${tail(n)} (1080p).mp4`);
  const show = ["Red Mill - The Digital Series"];

  test("in digits, in words, or without any name", () => {
    const paths = files(String);
    const expected = [[1, 1, null], [1, 2, null], [1, 3, null]]; // prettier-ignore
    for (const names of [
      ["Episode 1", "Episode 2", "Episode 3"],
      ["Episode One", "Episode Two", "Episode Three"],
      [null, null, null],
    ])
      expect(findAll(paths, list(...names.map((name, i): [number, number, string | null] => [1, i + 1, name])), show)).toEqual(expected); // prettier-ignore
  });

  test("a title after the number, and one that only the list has", () => {
    const among = list([1, 1, "Episode One"], [1, 2, "Episode Two"], [1, 3, "The Finale"]);
    expect(findAll(files((n) => (n === 3 ? "3 - The Finale" : String(n))), among, show)[2]).toEqual([1, 3, null]); // prettier-ignore
    expect(findAll(files(String), among, show)[2]).toEqual([1, 3, null]);
  });

  test("nothing is guessed", () => {
    const seasons = list([1, 1, "Episode 1"], [2, 1, "Episode 1"]);
    const [path] = files(String);
    expect(findAll([path!], seasons, show)).toEqual([null]);
    expect(findAll([`Season 2/${path}`], seasons, show)).toEqual([[2, 1, null]]);
    // Another video about the episode, and a list with real titles.
    const making = "Red Mill Digital Series - Making of Episode 1.mp4";
    expect(findAll([making], list([1, 1, "Episode 1"]), show)).toEqual([null]);
    expect(findAll([path!], list([1, 1, "The Harbor"]), show)).toEqual([null]);
  });
});

test("only what differs is saved, and a confirmed video is left alone", () => {
  const file = {
    path: "Mills 1x01 The Glass Barn.mkv", season: 1, episode: 1, episodeEnd: null, needsReview: false, reviewReason: null,
  }; // prettier-ignore
  const place = (reason: NamedPlace["reason"], episode = 1): NamedPlace => ({
    season: 1, episode, episodeEnd: null, reason,
  }); // prettier-ignore
  expect(changeByName(file, place(null))).toBeNull();
  expect(changeByName(file, place("other-number", 2))).toMatchObject({ episode: 2 });
  expect(changeByName(file, place("other-number"))).toBeNull();
  expect(changeByName(file, place("other-name"))).toMatchObject({ reason: "other-name" });
  const review = (reviewReason: "episodes" | "several" | "other-name") => ({ ...file, needsReview: true, reviewReason }); // prettier-ignore
  expect(changeByName(review("other-name"), place("other-name"))).toBeNull();
  expect(changeByName(review("episodes"), place(null))).toMatchObject({ reason: null });
  expect(changeByName(review("several"), place(null))).toBeNull();
});

describe("marks of videos that become other episodes", () => {
  const file = (id: string, episode: number) => ({
    id, path: `${id}.mkv`, titleId: "t", type: "episode" as const, role: "main" as const,
    season: 1, episode, episodeEnd: null, addedAt: 1, missing: false,
  }); // prettier-ignore
  const to = (episode: number) => ({ season: 1, episode, episodeEnd: null });
  const item = (fields: object) => profileItemSchema.parse({ updatedAt: 1, ...fields });

  test("two that change places do not mark each other", () => {
    const places = new Map([["a", to(2)], ["b", to(1)]]); // prettier-ignore
    const files = [file("a", 1), file("b", 2)];
    expect(marksAfterMove(item({ watched: { s1e1: 5, "f:a": 5 } }), files, places)).toEqual({
      watched: { s1e1: null, s1e2: 5 },
      stopped: {},
    });
    // Before 0.9.12 only the episode was marked.
    expect(marksAfterMove(item({ watched: { s1e1: 5 } }), files, places).watched).toEqual({
      s1e1: null, s1e2: 5, "f:a": 5,
    }); // prettier-ignore
  });

  test("a copy that stays keeps its mark, and an earlier mark is not replaced", () => {
    const files = [file("a", 1), file("copy", 1), file("c", 3)];
    const marks = item({ watched: { s1e1: 6, "f:a": 5, "f:copy": 6, s1e2: 3 } });
    expect(marksAfterMove(marks, files, new Map([["a", to(2)]])).watched).toEqual({});
    const unseen = item({ watched: { s1e3: 9, "f:c": 9 } });
    expect(marksAfterMove(unseen, files, new Map([["a", to(2)]])).watched).toEqual({});
  });

  test("a file that turns out to have two episodes marks both", () => {
    const places = new Map([
      ["a", { season: 1, episode: 1, episodeEnd: 2 }],
      ["b", { season: 1, episode: 3, episodeEnd: 4 }],
    ]);
    const files = [file("a", 1), file("b", 2)];
    const change = marksAfterMove(item({ watched: { s1e2: 5, "f:b": 5 } }), files, places);
    expect(change.watched).toEqual({ s1e2: null, s1e3: 5, s1e4: 5 });
    // It had the number of an episode in the middle.
    const run = new Map([["a", { season: 1, episode: 5, episodeEnd: 8 }]]);
    const marks = item({ watched: { s1e6: 5, "f:a": 5 } });
    expect(marksAfterMove(marks, [file("a", 6)], run).watched).toEqual({ s1e5: 5, s1e7: 5, s1e8: 5 }); // prettier-ignore
  });

  test("favorites and first times go along, but stay with a copy that stays", () => {
    const marks = item({ favoriteEpisodes: { s1e1: 3, s1e2: 4 }, firstWatched: { s1e1: 5 } });
    const swap = new Map([["a", to(2)], ["b", to(1)]]); // prettier-ignore
    expect(episodeMarksAfterMove(marks, [file("a", 1), file("b", 2)], swap)).toEqual({
      favoriteEpisodes: { s1e2: 3, s1e1: 4 },
      firstWatched: { s1e1: null, s1e2: 5 },
    });
    const copies = [file("a", 1), file("copy", 1)];
    expect(episodeMarksAfterMove(marks, copies, new Map([["a", to(3)]]))).toEqual({
      favoriteEpisodes: { s1e3: 3 },
      firstWatched: { s1e3: 5 },
    });
    expect(episodeMarksAfterMove(item({}), copies, swap)).toEqual({});
  });

  test("the place where somebody stopped goes along", () => {
    const stop = { fileId: "a", seconds: 700, durationSeconds: 1200, at: 2 };
    const change = marksAfterMove(item({ stopped: { s1e1: stop } }), [file("a", 1)], new Map([["a", to(2)]])); // prettier-ignore
    expect(change.stopped).toEqual({ s1e1: null, "f:a": stop });
  });
});

test("another list may number a video in another way than its file name, when the name fits", () => {
  const video = (path: string) => ({
    id: "a", path, role: "main" as const, season: 1, episode: 1, episodeEnd: null, identifiedBy: "claude" as const, status: "present" as const,
  }); // prettier-ignore
  const change = (path: string) =>
    switchList({
      names: ["Mills"],
      files: [video(path)],
      marks: [],
      old: list([1, 1, "The Red Mill"], [1, 2, "The Glass Barn"]),
      fresh: list([1, 1, "The Glass Barn"], [1, 2, "The Red Mill"]),
    })?.places.get("a");
  expect(change("Mills 1x01 The Red Mill.mkv")).toMatchObject({ season: 1, episode: 2 });
  expect(change("Mills 1x01.mkv")).toBeUndefined();
});
