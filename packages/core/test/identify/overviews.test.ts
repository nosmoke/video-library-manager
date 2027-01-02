import { describe, expect, test, vi } from "vitest";
import {
  LookupError,
  episodeInfoSchema,
  episodesFor,
  misplacedOverviews,
  type Sources,
  type TitleDetails,
} from "../../src/index.ts";

const MILL =
  "Ann and Ben set out to turn an old mill by the river at Harbor into a warm home for their large family, with their own hands.";
const CASTLE =
  "Two and a half years after the walls of the tower came down, the family shows what has become of their dream in the hills.";
const episode = (season: number, number: number, name: string, overview: string | null, airDate = `200${season}-01-0${number}`) =>
  episodeInfoSchema.parse({ season, episode: number, name, overview, airDate }); // prettier-ignore

const mill = episode(1, 1, "Harbor: The Red Mill", MILL);
const copied = `Kate returns to visit: ${MILL}`;
const wrong = episode(3, 1, "Westshire 2003", copied, "2003-01-02");
const repeat = episode(3, 2, "Revisited - Harbor: The Red Mill", "What became of the mill?");

describe("the text of another episode", () => {
  const found = (...episodes: Parameters<typeof misplacedOverviews>[0]) =>
    [...misplacedOverviews(episodes)].map(([one, other]) => [one.name, other.name]);

  test("is noticed by the names", () => {
    expect(found(mill, wrong, repeat)).toEqual([["Westshire 2003", "Harbor: The Red Mill"]]);
  });

  test("is right where the names or the text say so", () => {
    // A repeat of it, and the second part that was shown with it.
    expect(found(mill, episode(3, 1, "Harbor Revisited", copied))).toEqual([]);
    expect(found(mill, episode(1, 2, "Westshire", copied))).toEqual([]);
    // The text is about both, or has neither name.
    expect(found(mill, episode(3, 1, "Westshire", `From Westshire: ${MILL}`))).toEqual([]);
    expect(found(episode(1, 1, "Valley", MILL), episode(3, 1, "Westshire", MILL))).toEqual([]);
    expect(found(mill, episode(3, 1, "Westshire", CASTLE))).toEqual([]);
  });
});

describe("the episodes of a series", () => {
  const listFor = async (tmdb: () => Promise<unknown>, tvdb: Sources["tvdb"] = null) => {
    const sources = {
      tmdb: { episodes: tmdb },
      tvmaze: { details: () => Promise.resolve({ external: { imdb: null, tvdb: 5 } }) },
      tvdb,
    } as unknown as Sources;
    const details = { ref: { type: "tv", id: 1 }, tvmaze: { id: 2 }, episodes: [mill, wrong, repeat] };
    const list = await episodesFor(sources, details as unknown as TitleDetails);
    expect([list![0], list![2]]).toEqual([mill, repeat]);
    return list![1]!;
  }; // prettier-ignore
  const right = episode(9, 9, "Westshire, 2003", CASTLE, "2003-01-01");

  test("get their own text from another source, and the day when it was copied too", async () => {
    const tmdb = vi.fn(() => Promise.resolve([right]));
    expect(await listFor(tmdb)).toEqual({ ...wrong, overview: CASTLE, airDate: "2003-01-01" });
    expect(tmdb).toHaveBeenCalledWith(1, [3]);
  });

  test("ask the next source when one is away or has the same mistake", async () => {
    const tvdb = { episodes: () => Promise.resolve([right]) };
    const away = () => Promise.reject(new LookupError("offline", "Away."));
    expect(await listFor(away, tvdb)).toMatchObject({ overview: CASTLE });
    expect(await listFor(() => Promise.resolve([wrong]), tvdb)).toMatchObject({ overview: CASTLE });
  });

  test("have no text rather than a wrong one", async () => {
    expect(await listFor(() => Promise.resolve([]))).toEqual({ ...wrong, overview: null });
  });
});
