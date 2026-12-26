/** What OMDb says about a title: scores, awards and box office. */
import { hasScore, OMDB_ADDRESS, type Item } from "@vlm/core";
import { ScoreLogo } from "./score-logos.tsx";

const short = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export function ScoreList({ item: { omdb } }: { item: Item }) {
  if (!omdb || !hasScore(omdb)) return null;
  const { imdb, imdbId, votes, rottenTomatoes, metacritic } = omdb;
  return (
    <ul className="scores" aria-label="Scores">
      {imdb !== null && (
        <li>
          <a href={`https://www.imdb.com/title/${imdbId}/`} target="_blank" rel="noreferrer">
            <ScoreLogo of="IMDb" /> <strong>{imdb.toFixed(1)}</strong>
          </a>
          {votes !== null && <small>{short.format(votes)} votes</small>}
        </li>
      )}
      {rottenTomatoes !== null && (
        <li>
          <ScoreLogo of="Rotten Tomatoes" /> <strong>{rottenTomatoes}%</strong>
        </li>
      )}
      {metacritic !== null && (
        <li>
          <ScoreLogo of="Metacritic" /> <strong>{metacritic}</strong>
        </li>
      )}
    </ul>
  );
}

/** For the list of facts on the page of a title. */
export function Success({ item: { omdb } }: { item: Item }) {
  return (
    <>
      {omdb?.awards && (
        <>
          <dt>Awards</dt>
          <dd>{omdb.awards}</dd>
        </>
      )}
      {omdb?.boxOffice != null && (
        <>
          <dt>Box office</dt>
          <dd>{dollars.format(omdb.boxOffice)} in the US and Canada</dd>
        </>
      )}
    </>
  );
}

/** The plot, when nothing else has one. Its license asks to say where it is from. */
export const OmdbPlot = ({ plot }: { plot: string }) => (
  <>
    <p dir="auto">{plot}</p>
    <p className="hint">
      From{" "}
      <a href={OMDB_ADDRESS} target="_blank" rel="noreferrer">
        OMDb
      </a>
    </p>
  </>
);
