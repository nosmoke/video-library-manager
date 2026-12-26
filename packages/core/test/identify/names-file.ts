import { readFileSync } from "node:fs";
import { normalizeName, type Answer, type FileLink } from "../../src/index.ts";

/** One line of names.tsv. */
export interface Case {
  path: string;
  /** "?" when a person must be asked. */
  kind: string;
  role: string;
  titles: string[];
  years: number[];
  season: number | null;
  episode: number | null;
  episodeEnd: number | null;
}

const number = (text: string | undefined) => (text ? Number(text) : null);

export const cases: Case[] = readFileSync(new URL("names.tsv", import.meta.url), "utf8")
  .split(/\r?\n/)
  .filter((line) => line && !line.startsWith("#"))
  .map((line) => {
    const [path, kind, role = "*", titles = "*", years = "", season, episode, end] =
      line.split("\t");
    return {
      path: path!,
      kind: kind!,
      role,
      titles: titles.split("|"),
      years: years ? years.split("|").map(Number) : [],
      season: number(season),
      episode: number(episode),
      episodeEnd: number(end),
    };
  });

const STORED_AS: Record<string, string> = { web: "series", concert: "movie", musical: "movie" };

export type Verdict = "right" | "wrong" | "asks";

/** "asks" is a mistake or a guess that the review list catches. */
export function judge(expected: Case, answer: Answer, link: FileLink): Verdict {
  const asks = link.needsReview;
  if (expected.kind === "?") return asks ? "right" : "wrong";
  const given = [answer.title, answer.originalTitle ?? ""].map(normalizeName);
  const right =
    answer.kind === (STORED_AS[expected.kind] ?? expected.kind) &&
    (answer.web === true) === (expected.kind === "web") &&
    (answer.concert === true) === (expected.kind === "concert") &&
    (answer.musical === true) === (expected.kind === "musical") &&
    (expected.role === "*" ? answer.role !== "main" : answer.role === expected.role) &&
    (expected.titles[0] === "*" ||
      expected.titles.some((title) => given.includes(normalizeName(title)))) &&
    (answer.year === undefined ||
      expected.years.length === 0 ||
      expected.years.some((year) => Math.abs(year - answer.year!) <= 1)) &&
    link.season === expected.season &&
    link.episode === expected.episode &&
    link.episodeEnd === expected.episodeEnd;
  return right ? "right" : asks ? "asks" : "wrong";
}
