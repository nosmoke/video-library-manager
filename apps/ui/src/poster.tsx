import { type Item } from "@vlm/core";
import { useState } from "react";
import { useStill } from "./catalog.ts";
import { countOf } from "./format.ts";
import { href } from "./route.ts";
import { ItemMarks } from "./watching-parts.tsx";

const POSTERS = "https://image.tmdb.org/t/p/";

/** The same color every time for the same title. */
function hue(key: string): number {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)!) % 360;
  return hash;
}

/** The poster, else a still from the video, else the name on a color. */
export function Poster({ item, large }: { item: Item; large?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const online = item.posterPath?.startsWith("/")
    ? `${POSTERS}${large ? "w500" : "w342"}${item.posterPath}`
    : null;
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
    item.kind === "series" && item.seasons > 0 && countOf(item.seasons, "season"),
    item.kind === null && "Not identified",
  ]
    .filter(Boolean)
    .join(" · ");
}

export const itemHref = ({ target }: Item): string => href(target.type, target.id);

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
