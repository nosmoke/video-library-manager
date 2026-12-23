/**
 * What Claude gets to see of the titles that were found, so that it can choose
 * the right one. This is the only place where anything from TMDB goes to Claude:
 * the title, the original title and the year of a search result. Never add its
 * descriptions, reviews, images or anything else; see "Settled choices" in
 * ROADMAP.md. `settings/shared.tmdbForClaude` turns TMDB's part off.
 */
import { tmdbKeyOf, type Candidate, type TitleDetails } from "./tmdb.ts";
import type { TvmazeShow } from "./tvmaze.ts";

export interface Choice {
  /** "v123" in TVmaze, and "m603" or "t1399" in TMDB. */
  key: string;
  name: string;
  originalName?: string;
  year: number | null;
  country?: string | null;
  language?: string | null;
  genres?: string;
  about?: string | null;
}

const showKey = (id: number) => `v${id}`;

/** TVmaze's licence allows all of this. */
export const choiceFromShow = (show: TvmazeShow): Choice => ({
  key: showKey(show.id),
  name: show.name,
  year: show.year,
  country: show.country,
  language: show.language,
  genres: show.genres.join(", "),
  about: show.overview && show.overview.slice(0, 160),
});

export const choiceFromTmdb = (candidate: Candidate): Choice => ({
  key: tmdbKeyOf(candidate),
  name: candidate.name,
  ...(candidate.originalName === candidate.name ? {} : { originalName: candidate.originalName }),
  year: candidate.year,
});

/** The keys of the choices that are this title. */
export const choiceKeysOf = ({ ref, tvmaze }: TitleDetails): string[] => [
  ...(tvmaze ? [showKey(tvmaze.id)] : []),
  ...(ref ? [tmdbKeyOf(ref)] : []),
];
