import { isFilmSeries, posterAddress, type FilmSeries, type Item, type Shown } from "@vlm/core";
import { useState } from "react";
import { useStill } from "./catalog.ts";
import { plural } from "./text.ts";
import { href } from "./route.ts";
import { FilmSeriesMark, ItemMarks } from "./watching-parts.tsx";

/** The same color every time for the same title. */
function hue(key: string): number {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  return hash;
}

/** For a title without a poster: the same two colors every time. */
export const colorWithoutPoster = (key: string): [from: string, to: string] => [
  `hsl(${hue(key)} 60% 45%)`,
  `hsl(${hue(key) + 40} 60% 35%)`,
];

/** The poster, else a still from the video, else the name on a color. */
export function Poster({
  item,
  large,
}: {
  item: Pick<Item, "key" | "name" | "posterPath" | "stillFrom">;
  large?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const online = posterAddress(item.posterPath, large ? "large" : "medium");
  const poster = online === failed ? null : online;
  const still = useStill(poster ? null : item.stillFrom);
  const address = poster ?? still;
  return address ? (
    <img
      className="poster"
      src={address}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(address)}
    />
  ) : (
    <span
      className="poster no-poster"
      style={{ "--hue": hue(item.key) } as React.CSSProperties}
      aria-hidden="true"
    >
      <bdi>{item.name}</bdi>
    </span>
  );
}

/** The line under a name: a year, a performer or how much there is of it. */
export function subtitle(item: Item): string {
  return [
    item.performer,
    item.year,
    item.kind === "series" && item.seasons > 0 && plural(item.seasons, "season"),
    item.kind === null && "Not identified",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const itemHref = ({ target }: Item): string => href(target.type, target.id);

/** Its own poster, else that of its first movie that has one. */
export function filmSeriesPoster({ key, name, posterPath, movies }: FilmSeries) {
  const from = movies.find((movie) => movie.posterPath) ?? movies.find((movie) => movie.stillFrom);
  return {
    key,
    name,
    posterPath: posterPath ?? from?.posterPath ?? null,
    stillFrom: from?.stillFrom ?? null,
  };
}

/** "1976 to 1982" */
export function yearsOf({ movies }: FilmSeries): string | null {
  const years = movies.flatMap(({ year }) => year ?? []);
  const [first, last] = [years[0], years.at(-1)];
  return first === undefined ? null : first === last ? `${first}` : `${first} to ${last}`;
}

function FilmSeriesCard({ series }: { series: FilmSeries }) {
  return (
    <a className="card" href={href("films", series.id)} data-target={series.key}>
      <span className="card-image stacked">
        <Poster item={filmSeriesPoster(series)} />
        <span className="badge">{plural(series.movies.length, "movie")}</span>
        <FilmSeriesMark series={series} />
      </span>
      <span className="card-name" dir="auto">
        {series.name}
      </span>
      <span className="card-more">{yearsOf(series)}</span>
    </a>
  );
}

/** A poster in a list: of an item, or of a film series. */
export const ShownCard = ({ item }: { item: Shown }) =>
  isFilmSeries(item) ? <FilmSeriesCard series={item} /> : <Card item={item} />;

/** `more` replaces the line under the name. */
export function Card({ item, more = subtitle(item) }: { item: Item; more?: string }) {
  return (
    <a className="card" href={itemHref(item)} data-target={item.key}>
      <span className="card-image">
        <Poster item={item} />
        {!item.owned && <span className="badge">Not in library</span>}
        <ItemMarks target={item.target} />
      </span>
      <span className="card-name" dir="auto">
        {item.name}
      </span>
      <span className="card-more" dir="auto">
        {more}
      </span>
    </a>
  );
}
