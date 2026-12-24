import { expect, test, vi } from "vitest";
import {
  createYoutube,
  fileSchema,
  findYoutubeList,
  readYoutubeAddress,
  videoFinder,
  videosByYear,
  type CatalogFile,
  type YoutubeContent,
} from "../../src/index.ts";

const video = (id: string, name: string, date = "2015-03-24") => ({ id, name, date });
const CHANNEL = `UC${"a".repeat(22)}`;

test("videos are found by the ID in the name, by the title, and by the date if two have it", () => {
  const find = videoFinder(
    ["Lantern Reviews", null],
    [
      video("abcdefghijk", "The Mill | Lantern Review"),
      video("2", "Lantern Reviews - The Ferry: Part 2 (2014)"),
      video("3", "The Tower - Lantern Reviews", "2016-01-02"),
      video("4", "The Tower - Lantern Reviews", "2017-01-02"),
      video("5", "Re-lit by Lanterns!"),
    ],
  );
  const idOf = (path: string) => find(path)?.id;
  expect(idOf("Clips/Something else [abcdefghijk].mp4")).toBe("abcdefghijk");
  expect(idOf("Clips/Lantern Reviews - The Mill [1080p].mp4")).toBe("abcdefghijk");
  expect(idOf("Clips/The Ferry Part 2 - Lantern Review.mkv")).toBe("2");
  expect(idOf("Clips/2017-01-02 Lantern Reviews - The Tower.mp4")).toBe("4");
  expect(idOf("Clips/Lantern Reviews - The Tower.mp4")).toBeUndefined();
  expect(idOf("Clips/Lantern Reviews - The Lamp.mp4")).toBeUndefined();
  expect(idOf("Clips/Lantern Reviews.mp4")).toBeUndefined();
});

test("the list with most of the files is chosen, from whoever made its videos", async () => {
  const list = (id: string, name: string, names: string[], more: object = {}): YoutubeContent => ({
    id, name, channel: "Lantern", videos: names.map((each) => video(each, each)), isOfficial: true,
    isWhole: true, ...more,
  }); // prettier-ignore
  const all = ["The Mill", "The Ferry", "The Tower", "Pond"];
  const lists = [
    list("fan", "Lantern Reviews, all", all, { isOfficial: false }),
    list(CHANNEL, "Lantern Films", all),
    list("best", "Best of", all.slice(0, 2)),
    list("whole", "Reviews", all),
  ];
  const load = vi.fn(({ id }: { id?: string }) =>
    Promise.resolve(lists.find((one) => one.id === id) ?? null),
  );
  const youtube = (...ids: string[]) => ({
    search: () => Promise.resolve(ids.map((id) => ({ id, name: "", channel: "" }))),
    load: load as never,
  });
  const paths = ["Lantern Reviews - The Mill.mp4", "Lantern Reviews - The Ferry.mp4"];
  const find = async (ids: string[], some = paths) =>
    (await findYoutubeList(youtube(...ids), ["Lantern Reviews", null], some))?.id;
  expect(await find(["fan", CHANNEL, "best", "whole"])).toBe("whole");
  expect(await find(["fan", CHANNEL])).toBeUndefined();
  lists[1]!.name = "Lantern Review";
  expect(await find([CHANNEL])).toBe(CHANNEL);
  // Fewer than half fit.
  expect(await find(["whole"], [...paths, "X.mp4", "Y.mp4", "Z.mp4"])).toBeUndefined();
});

const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

test("a list is read page by page, without private videos, and the key is not in the address", async () => {
  const asked: URL[] = [];
  const item = (videoId: string, title: string, date?: string, owner = CHANNEL) => ({
    snippet: { title, videoOwnerChannelId: owner },
    contentDetails: { videoId, videoPublishedAt: date },
  });
  const youtube = createYoutube("secret", {
    fetch: (url, init) => {
      asked.push(new URL(url));
      expect(new Headers(init.headers).get("X-Goog-Api-Key")).toBe("secret");
      const { pathname, searchParams } = asked.at(-1)!;
      if (pathname.endsWith("/channels"))
        return Promise.resolve(
          answer({
            items: [
              {
                id: CHANNEL,
                snippet: { title: "Lantern" },
                contentDetails: { relatedPlaylists: { uploads: "UU1" } },
              },
            ],
          }),
        );
      if (searchParams.get("playlistId") !== "UU1") return Promise.resolve(answer({}, 404));
      return Promise.resolve(
        searchParams.get("pageToken") === "next"
          ? answer({ items: [item("2", "Ferry", "2014-01-02T00:00:00Z")] })
          : answer({
              nextPageToken: "next",
              items: [item("1", "Mill", "2015-03-24T10:00:00Z"), item("3", "Private video")],
            }),
      );
    },
  });
  expect(await youtube.load({ handle: "@lantern" })).toEqual({
    id: CHANNEL,
    name: "Lantern",
    channel: "Lantern",
    videos: [video("1", "Mill"), video("2", "Ferry", "2014-01-02")],
    isOfficial: true,
    isWhole: true,
  });
  expect(await youtube.load({ handle: "@lantern" }, 1)).toMatchObject({ isWhole: false });
  expect(asked.some(({ href }) => href.includes("secret"))).toBe(false);
});

test("a refused key and a used up day are told apart", async () => {
  const failing = (error: object, status: number) =>
    createYoutube("k", { fetch: () => Promise.resolve(answer({ error }, status)) }).check();
  const invalid = { errors: [{ reason: "badRequest" }], details: [{ reason: "API_KEY_INVALID" }] };
  await expect(failing(invalid, 400)).rejects.toMatchObject({ reason: "key" });
  await expect(failing({ errors: [{ reason: "accessNotConfigured" }] }, 403)).rejects.toThrow(
    "not turned on",
  );
  await expect(failing({ errors: [{ reason: "quotaExceeded" }] }, 403)).rejects.toThrow("used up");
});

test("addresses of playlists and channels are recognized", () => {
  expect(readYoutubeAddress("https://www.youtube.com/playlist?list=PL1")).toEqual({ id: "PL1" });
  expect(readYoutubeAddress("youtube.com/watch?v=1&list=PL1")).toEqual({ id: "PL1" });
  expect(readYoutubeAddress(`https://m.youtube.com/channel/${CHANNEL}/videos`)).toEqual({
    id: CHANNEL,
  });
  expect(readYoutubeAddress("https://youtube.com/@Lantern/videos")).toEqual({ handle: "@Lantern" });
  expect(readYoutubeAddress("@Lantern")).toEqual({ handle: "@Lantern" });
  for (const other of ["Lantern Reviews", "https://example.com/?list=PL1", "Lantern"])
    expect(readYoutubeAddress(other)).toBeNull();
});

test("the videos of a web series are listed by year, with the files that are here", () => {
  const file = (id: string, path: string, fields: object = {}): CatalogFile => ({
    ...(fileSchema.parse({
      rootId: "r", path, size: 1, modifiedAt: 1, fingerprint: "x", addedAt: 1, updatedAt: 1, ...fields,
    }) as unknown as CatalogFile),
    id,
  }); // prettier-ignore
  const videos = [
    video("b", "Ferry", "2016-05-01"),
    video("a", "Mill", "2015-03-24"),
    video("c", "Tower", "2016-02-01"),
  ];
  const view = videosByYear(
    [file("1", "Ferry.mp4"), file("2", "Pond.mp4"), file("3", "Ad.mp4", { role: "trailer" })],
    videos,
    videoFinder(["Lantern"], videos),
  );
  const shown = view.seasons.map(({ season, episodes }) => [
    season,
    episodes.map(({ videoId, files }) => [videoId, files.map(({ id }) => id)]),
  ]);
  expect(shown).toEqual([
    [2015, [["a", []]]],
    [2016, [["c", []], ["b", ["1"]]]],
  ]); // prettier-ignore
  expect(view.unplaced.map(({ id }) => id)).toEqual(["2"]);
  expect(view.extras.map(({ id }) => id)).toEqual(["3"]);
});
