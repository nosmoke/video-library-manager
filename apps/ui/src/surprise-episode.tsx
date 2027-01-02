/** Chooses an episode of a series that the person has watched, to watch it again. */
import {
  episodeName,
  episodeListSchema,
  episodesOf,
  isExtra,
  marksOf,
  surpriseFrom,
  targetKey,
  videoWatchedAt,
  type ItemTarget,
  type Seen,
} from "@vlm/core";
import { useState } from "react";
import { useRecord } from "./catalog.ts";
import { ICONS } from "./icons.ts";
import { can } from "./platform.ts";
import { href, useRoute } from "./route.ts";
import { Icon } from "./shell.tsx";
import { formatDay } from "./text.ts";
import { useCommands } from "./watching-parts.tsx";
import { filesOf, itemName, localDay, partLabel, type LibraryFile } from "./watching.ts";

/** The address of a series page that begins with a surprise. */
export const surpriseHref = (target: ItemTarget): string =>
  href("title", target.id, new URLSearchParams({ surprise: "1" }));

/** Every episode that is here and was watched. Of several copies, the first. */
export function useSeenEpisodes(target: ItemTarget): (Seen & { file: LibraryFile; key: string })[] {
  const { library, watching } = useCommands();
  const favorites = watching.items.get(targetKey(target))?.favoriteEpisodes ?? {};
  const seen = new Map<string, Seen & { file: LibraryFile; key: string }>();
  for (const file of filesOf(library, target)) {
    const key = marksOf(file).keys[0]!;
    const at = videoWatchedAt(watching.items, file);
    if (isExtra(file.role) || file.missing || at === null || seen.has(key)) continue;
    seen.set(key, { file, key, at, isFavorite: favorites[key] !== undefined });
  }
  return [...seen.values()];
}

/** The button, and what it chose below it. */
export function SurpriseEpisode({
  target,
  isMain,
}: {
  target: ItemTarget;
  /** Whether nothing else is offered, so that it is the main button. */
  isMain: boolean;
}) {
  const { library, watching, act } = useCommands();
  const route = useRoute();
  const seen = useSeenEpisodes(target);
  const [chosen, setChosen] = useState<string | null>(null);
  const choose = () => {
    // Another one each time, as long as there is one.
    const others = seen.filter(({ key }) => key !== chosen);
    setChosen(surpriseFrom(others.length > 0 ? others : seen, Math.random())?.key ?? null);
  };
  const isAsked = watching.ready && route.id === target.id && route.query.has("surprise");
  const [first] = useState(Math.random);
  // Home leads here with the wish for a surprise. Once chosen, it stays when something changes.
  if (isAsked && chosen === null && seen.length > 0) setChosen(surpriseFrom(seen, first)!.key);
  const pick = seen.find(({ key }) => key === chosen);
  const list = useRecord("episodes", pick ? target.id : null, episodeListSchema);
  if (seen.length < 2) return null;
  const [number] = pick ? episodesOf(pick.file) : [];
  const info = list?.episodes.find(
    (one) => one.season === number?.season && one.episode === number.episode,
  );
  const label = pick && partLabel(library, pick.file);
  const name =
    number && episodeName(info?.name, number.episode, pick!.file.path, [itemName(library, target)]);
  const place = new URLSearchParams(
    number
      ? { season: String(number.season), episode: String(number.episode) }
      : { file: pick?.file.id ?? "" },
  );
  return (
    <>
      <button className={isMain ? "primary" : "wide"} disabled={!watching.ready} onClick={choose}>
        <Icon path={ICONS.pick} />
        Surprise episode
      </button>
      {pick && (
        <div className="beside surprise" role="status">
          <p>
            <a href={href("title", target.id, place)}>
              <bdi>{[label, name].filter(Boolean).join(": ")}</bdi>
            </a>
            <small>
              {pick.isFavorite && "One of your favorites. "}Watched{" "}
              {formatDay(localDay(new Date(pick.at)))}
            </small>
          </p>
          {can("play") && (
            <button className="primary" onClick={() => void act.playFile(pick.file)}>
              <Icon path={ICONS.play} />
              Play {number ? label : "it"}
            </button>
          )}
          {seen.length > 1 && <button onClick={choose}>Another one</button>}
        </div>
      )}
    </>
  );
}
