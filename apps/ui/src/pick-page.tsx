/**
 * Pick for me: three reels of posters that stop at titles nobody here has started, by mood, length
 * and who is watching. The one in the middle is the pick, and fills the window with its artwork.
 */
import {
  LENGTHS,
  MOODS,
  draw,
  fitting,
  isPickable,
  limitLibrary,
  profileLimitsSchema,
  type Item,
  type ProfileItems,
} from "@vlm/core";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useOpenItem } from "./actions.ts";
import { prepareArt } from "./art.tsx";
import { useCatalog } from "./catalog.ts";
import { Facts } from "./facts.tsx";
import { Backdrop, BigName, factsOf, type Direction } from "./front-row.tsx";
import { ICONS } from "./icons.ts";
import { useLibrary } from "./library-index.ts";
import { LibraryStatus } from "./library-status.tsx";
import { reportFailure } from "./notices.tsx";
import { usePosterColors } from "./page-colors.ts";
import { posterAddress } from "./picture-address.ts";
import { Poster, colorWithoutPoster, itemHref } from "./poster.tsx";
import { followItems } from "./profiles.ts";
import { currentStep, go, href, replace, type Route } from "./route.ts";
import { Icon, useIsPhone } from "./shell.tsx";
import { formatNumber } from "./text.ts";
import { ItemActions } from "./watching-parts.tsx";
import { isStarted, useWatching } from "./watching.ts";

const REELS = 3;
/** The posters that pass by in a reel. Each reel has more than the one that stops before it. */
const PASSING = [12, 24, 18];
/** When each reel stops, in milliseconds. The one in the middle is the last. */
const STOPS = [900, 1700, 1300];
const LONGEST = Math.max(...STOPS);

const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Stands for children beside the profiles in the address. No profile has this ID. */
const KIDS = "~kids";
const KIDS_LIMITS = profileLimitsSchema.parse({ kidFriendly: true });

interface Drawn {
  /** The choices it was drawn for. */
  by: string;
  keys: string[];
  chosen: number;
}

/** What each step in the browser's history showed, so that Back returns to it. */
const steps = new Map<string, Drawn>();
/** The titles that were drawn since the app was opened, the last one at the end. */
let recent: string[] = [];
const MOST_RECENT = 300;

/** The marks of other profiles, by profile. Null until all are loaded. */
function useMarksOf(ids: readonly string[]): ProfileItems[] | null {
  const { profile } = useWatching();
  const { db, uid } = profile?.ref ?? {};
  const [marks, setMarks] = useState<ReadonlyMap<string, ProfileItems>>(new Map());
  const list = ids.join(" ");
  useEffect(() => {
    if (!db || !uid || !list) return;
    const stops = list
      .split(" ")
      .map((profileId) =>
        followItems(
          { db, uid, profileId },
          (items) => setMarks((all) => new Map(all).set(profileId, items)),
          reportFailure("What the others have watched could not be loaded. Try again in a moment."),
        ),
      );
    return () => stops.forEach((stop) => stop());
  }, [db, uid, list]);
  return useMemo(() => {
    const found = ids.flatMap((id) => marks.get(id) ?? []);
    return found.length === ids.length ? found : null;
  }, [ids, marks]);
}

/** What everyone who is watching may see, and none of them has started. Null while it loads. */
function useUnseen(company: readonly string[]): Item[] | null {
  const library = useLibrary();
  const catalog = useCatalog();
  const { items: own, ready, profiles } = useWatching();
  const others = useMemo(
    () => profiles.filter(({ id }) => company.includes(id)),
    [profiles, company],
  );
  const marks = useMarksOf(useMemo(() => others.map(({ id }) => id), [others]));
  const withKids = company.includes(KIDS);
  return useMemo(() => {
    if (!library.ready || !ready || !marks) return null;
    const allowed = [...others.map(({ limits }) => limits), ...(withKids ? [KIDS_LIMITS] : [])].map(
      (limits) => limitLibrary(library, limits).titles,
    );
    return catalog.items.filter(
      (item) =>
        isPickable(item) &&
        allowed.every((titles) => titles.has(item.target.id)) &&
        [own, ...marks].every((items) => !isStarted(library, items, item.target)),
    );
  }, [library, catalog, own, ready, marks, others, withKids]);
}

/** Before the first draw, the page keeps its own color. */
function usePageColorsOf(item: Item | null): void {
  usePosterColors(
    useMemo(() => (item ? [item] : []), [item]),
    true,
  );
}

export function PickPage({ route }: { route: Route }) {
  const { query } = route;
  const { byKey } = useCatalog();
  const { profile, profiles } = useWatching();
  const mood = query.get("mood");
  const length = query.get("length");
  const company = useMemo(() => query.getAll("with"), [query]);
  const unseen = useUnseen(company);
  const pool = useMemo(() => unseen && fitting(unseen, { mood, length }), [unseen, mood, length]);

  const by = `${profile?.id} ${query}`;
  const [drawn, setDrawn] = useState(() => steps.get(currentStep().key) ?? null);
  /** The last draw while the reels turn, and null when they stand still. */
  const [turn, setTurn] = useState<{ n: number; before: Drawn | null; passing: Item[][] } | null>(
    null,
  );
  const [direction, setDirection] = useState<Direction>("up");
  // The catalog has only what the profile may see, also after switching.
  const itemsOf = (one: Drawn | null) => (one?.keys ?? []).map((key) => byKey.get(key) ?? null);
  const items = itemsOf(drawn);
  const before = itemsOf(turn?.before ?? null);
  const item = items[drawn?.chosen ?? 0] ?? null;
  const shown = turn ? (before[turn.before?.chosen ?? 0] ?? null) : item;

  const isPhone = useIsPhone();
  const spin = useCallback(() => {
    if (!pool) return;
    const [first, ...others] = draw(pool, REELS, recent);
    const next = first ? [...others.slice(0, 1), first, ...others.slice(1)] : [];
    const keys = next.map(({ key }) => key);
    recent = [...recent.filter((key) => !keys.includes(key)), ...keys].slice(-MOST_RECENT);
    prepareArt(first ? [first, ...others] : [], isPhone);
    setDirection("up");
    setDrawn({ by, keys, chosen: Math.max(0, next.indexOf(first!)) });
    if (calm.matches || !first) {
      setTurn(null);
      return;
    }
    const pictured = draw(
      pool.filter(({ posterPath }) => posterPath),
      Math.max(...PASSING),
    );
    setTurn((last) => ({
      n: (last?.n ?? 0) + 1,
      before: last ? last.before : drawn,
      passing: PASSING.map((count, reel) =>
        pictured.length === 0
          ? []
          : Array.from({ length: count }, (_, i) => pictured[(i + reel * 5) % pictured.length]!),
      ),
    }));
  }, [pool, by, drawn, isPhone]);

  // The first draw, and a new one when what was drawn no longer fits the choices.
  const isStale = pool !== null && (drawn?.by !== by || (!item && pool.length > 0));
  useEffect(() => {
    if (!isStale) return;
    const timer = setTimeout(spin);
    return () => clearTimeout(timer);
  }, [isStale, spin]);
  useEffect(() => {
    if (!turn) return;
    const timer = setTimeout(() => setTurn(null), LONGEST);
    return () => clearTimeout(timer);
  }, [turn]);
  useEffect(() => {
    if (drawn) steps.set(currentStep().key, drawn);
  }, [drawn]);
  useOpenItem(turn ? null : (item?.target ?? null));
  usePageColorsOf(shown);

  const change = (name: string, value: string) => {
    const next = new URLSearchParams(query);
    if (next.has(name, value)) next.delete(name, value);
    else if (name === "with") next.append(name, value);
    else next.set(name, value);
    replace(href("pick", null, next));
  };
  const choose = (reel: number) => {
    if (!drawn || !items[reel]) return;
    if (reel === drawn.chosen) return go(itemHref(items[reel]));
    setDirection(reel > drawn.chosen ? "right" : "left");
    setDrawn({ ...drawn, chosen: reel });
  };

  const moods = MOODS.filter(({ id, has }) => id === mood || unseen?.some(has));
  const people = [
    ...profiles.filter(({ id }) => id !== profile?.id).map(({ id, name }) => ({ id, label: name })),
    ...(profile?.limits?.kidFriendly ? [] : [{ id: KIDS, label: "Kids" }]),
  ];
  const fits = (choices: { mood: string | null; length: string | null }) =>
    unseen === null || fitting(unseen, choices).length > 0;

  return (
    <section className="front-row pick">
      <h1 className="unseen">Pick for me</h1>
      {shown && <Backdrop item={shown} direction={direction} />}
      <div className="art-words">
        <LibraryStatus />
        <div className="pick-stage">
          <div className="now" inert={turn !== null} aria-live="polite">
            {!turn && item && (
              <div key={item.key}>
                <BigName name={item.name} />
                <Facts facts={factsOf(item)} />
                <div className="now-buttons">
                  <ItemActions target={item.target} inShort />
                  <a className="button" href={itemHref(item)}>
                    About
                  </a>
                </div>
              </div>
            )}
            {!item && pool?.length === 0 && (
              <>
                <h2>Nothing left to pick</h2>
                <p>
                  {query.size > 0
                    ? "Nothing that you have not started fits these choices."
                    : "You have started every movie and series that is here."}
                </p>
                {query.size > 0 && (
                  <div className="now-buttons">
                    <button onClick={() => replace(href("pick"))}>Clear the choices</button>
                  </div>
                )}
              </>
            )}
          </div>
          <div className="reels" inert={turn !== null}>
            {items.map(
              (each, reel) =>
                each && (
                  <Reel
                    key={reel}
                    item={each}
                    before={before[reel] ?? null}
                    passing={turn?.passing[reel] ?? null}
                    turn={turn?.n ?? 0}
                    stop={STOPS[reel]!}
                    isChosen={!turn && reel === drawn!.chosen}
                    onChoose={() => choose(reel)}
                  />
                ),
            )}
          </div>
        </div>
        <div className="pick-bar">
          <div className="pick-choices">
            <Choices
              label="Mood"
              options={moods.map(({ id, label }) => ({
                id,
                label,
                isOn: id === mood,
                fits: fits({ mood: id, length }),
              }))}
              onChange={(id) => change("mood", id)}
            />
            <Choices
              label="Length"
              options={LENGTHS.map(({ id, label }) => ({
                id,
                label,
                isOn: id === length,
                fits: fits({ mood, length: id }),
              }))}
              onChange={(id) => change("length", id)}
            />
            <Choices
              label="With"
              options={people.map((each) => ({
                ...each,
                isOn: company.includes(each.id),
                fits: true,
              }))}
              onChange={(id) => change("with", id)}
            />
          </div>
          <div className="pick-go">
            <button className="primary spin" disabled={!pool?.length} onClick={spin}>
              <Icon path={ICONS.pick} />
              Spin
            </button>
            {pool && pool.length > 0 && (
              <small>From {formatNumber(pool.length)} you have not started</small>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function Choices({
  label,
  options,
  onChange,
}: {
  label: string;
  /** One that would leave nothing to pick can only be turned off. */
  options: { id: string; label: string; isOn: boolean; fits: boolean }[];
  onChange: (id: string) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className="pick-row" role="group" aria-label={label}>
      <span aria-hidden="true">{label}</span>
      {options.map((option) => (
        <button
          key={option.id}
          aria-pressed={option.isOn}
          disabled={!option.fits && !option.isOn}
          onClick={() => onChange(option.id)}
        >
          <bdi>{option.label}</bdi>
        </button>
      ))}
    </div>
  );
}

/** One poster, or while it turns, a column of them that moves down until the new one is there. */
function Reel({
  item,
  before,
  passing,
  turn,
  stop,
  isChosen,
  onChoose,
}: {
  item: Item;
  before: Item | null;
  /** Null when it stands still. */
  passing: Item[] | null;
  turn: number;
  stop: number;
  isChosen: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      className="reel"
      aria-pressed={isChosen}
      aria-label={item.name}
      title={isChosen ? `About ${item.name}` : item.name}
      data-target={item.key}
      onClick={onChoose}
    >
      <span
        key={turn}
        className={passing ? "run turning" : "run"}
        style={{ "--cells": (passing?.length ?? 0) + 1, "--stop": `${stop}ms` } as CSSProperties}
      >
        <Poster item={item} />
        {passing?.map((each, i) => (
          <Passing key={i} item={each} />
        ))}
        {passing && (before ? <Poster item={before} /> : <span className="poster" />)}
      </span>
    </button>
  );
}

/** Too fast to be read, so a small picture is enough. */
function Passing({ item }: { item: Item }) {
  const address = posterAddress(item.posterPath, "small");
  return address ? (
    <img className="poster" src={address} alt="" />
  ) : (
    <span className="poster" style={{ background: colorWithoutPoster(item.key)[0] }} />
  );
}
