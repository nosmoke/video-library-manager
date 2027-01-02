import {
  isDiscOnly,
  isPurchaseOnly,
  isFilmSeries,
  isMusicGroup,
  videosIn,
  type FilmSeries,
  type Item,
  type MusicGroup,
  type Shown,
} from "@vlm/core";
import { createContext, use, useState } from "react";
import { useStill } from "./catalog.ts";
import { ICONS } from "./icons.ts";
import { posterAddress } from "./picture-address.ts";
import { Icon } from "./shell.tsx";
import { plural } from "./text.ts";
import { href } from "./route.ts";
import { FilmSeriesMark, ItemMarks, StopBar } from "./watching-parts.tsx";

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

/** The poster, else a still from the video. */
export function usePicture(item: Pictured, large = false) {
  const [failed, setFailed] = useState<string | null>(null);
  const online = posterAddress(item.posterPath, large ? "large" : "medium");
  const poster = online === failed ? null : online;
  const still = useStill(poster ? null : item.stillFrom, item.stillChangedAt);
  return { address: poster ?? still, isStill: !poster, onError: setFailed };
}

/** The poster, else a still from the video, else the name on a color. */
export const Poster = ({ item, large }: { item: Pictured; large?: boolean }) => (
  <Picture item={item} {...usePicture(item, large)} />
);

export function Picture({
  item,
  address,
  onError,
}: { item: Pictured } & Pick<ReturnType<typeof usePicture>, "address" | "onError">) {
  return address ? (
    <img
      className="poster"
      src={address}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => onError(address)}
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
    item.seasons === 0 && videosIn(item) > 0 && plural(videosIn(item), "video"),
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
    stillChangedAt: from?.stillChangedAt ?? 0,
  };
}

const musicPoster = ({ key, name, pictured }: MusicGroup) => ({
  key,
  name,
  posterPath: pictured.posterPath,
  stillFrom: pictured.stillFrom,
  stillChangedAt: pictured.stillChangedAt,
});

/** What stands for one item in a list, or for several that are shown as one. */
export type Pictured = Pick<Item, "key" | "name" | "posterPath" | "stillFrom" | "stillChangedAt">;
export const pictureOf = (shown: Shown): Pictured =>
  isFilmSeries(shown) ? filmSeriesPoster(shown) : isMusicGroup(shown) ? musicPoster(shown) : shown;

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

export const musicHref = ({ type, id }: Pick<MusicGroup, "type" | "id">): string => href(type, id);

function MusicCard({ group }: { group: MusicGroup }) {
  const count = plural(group.videos.length, "video");
  const isAlbum = group.type === "album";
  const isStack = group.videos.length > 1;
  return (
    <a className="card" href={musicHref(group)} data-target={group.key}>
      <span className={isStack ? "card-image stacked" : "card-image"}>
        <Poster item={musicPoster(group)} />
        {isAlbum && isStack && <span className="badge">{count}</span>}
      </span>
      <span className="card-name" dir="auto">
        {group.name}
      </span>
      <span className="card-more" dir="auto">
        {isAlbum
          ? [group.year, group.performer ?? "Several performers"].filter(Boolean).join(" · ")
          : count}
      </span>
    </a>
  );
}

/** A poster in a list: of an item, a film series, an album or a performer. */
export const ShownCard = ({ item }: { item: Shown }) =>
  isFilmSeries(item) ? (
    <FilmSeriesCard series={item} />
  ) : isMusicGroup(item) ? (
    <MusicCard group={item} />
  ) : (
    <Card item={item} />
  );

/** While posters are being chosen, a click chooses one and does not open it. */
export const ChoosingPosters = createContext<{
  chosen: ReadonlySet<string>;
  toggle: (key: string) => void;
} | null>(null);

/** "Also on Blu-ray + DVD", or "On DVD" for what has no video file. Null without a disc. */
export function describePhysical(
  item: Pick<Item, "physical" | "hasVideo" | "purchased">,
): string | null {
  if (!item.physical) return null;
  const formats = item.physical.formats.join(" + ") || "disc";
  return `${isDiscOnly(item) ? "On" : "Also on"} ${formats}`;
}

/** Tells on a poster that there is a physical copy, by its best format. */
function DiscBadge({ item }: { item: Item }) {
  const label = describePhysical(item)!;
  return (
    <span className="badge disc-badge" title={label}>
      <Icon path={ICONS.disc} />
      <span aria-hidden="true">{item.physical!.formats[0] ?? "Disc"}</span>
      <span className="unseen">{label}</span>
    </span>
  );
}

/** `more` replaces the line under the name. */
export function Card({ item, more = subtitle(item) }: { item: Item; more?: string }) {
  const choosing = use(ChoosingPosters);
  const isChosen = choosing?.chosen.has(item.key) ?? false;
  return (
    <a
      className={isChosen ? "card chosen" : "card"}
      href={itemHref(item)}
      data-target={item.key}
      {...(choosing && {
        role: "checkbox",
        "aria-checked": isChosen,
        onClick: (event) => {
          event.preventDefault();
          choosing.toggle(item.key);
        },
        onKeyDown: (event) => {
          if (event.key !== " ") return;
          event.preventDefault();
          choosing.toggle(item.key);
        },
      })}
    >
      <span className="card-image">
        <Poster item={item} />
        {choosing && (
          <span className="tick" aria-hidden="true">
            {isChosen && <Icon path={ICONS.watched} />}
          </span>
        )}
        {!item.owned && <span className="badge">Not in library</span>}
        {item.physical ? (
          <DiscBadge item={item} />
        ) : (
          isPurchaseOnly(item) && (
            <span className="badge disc-badge" title="On YouTube">
              YouTube
            </span>
          )
        )}
        <ItemMarks target={item.target} />
        <StopBar target={item.target} />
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
