/** Age ratings given by hand, and the country of those from TMDB. */
import {
  RATING_AGES,
  RATING_COUNTRIES,
  describeAge,
  isRatedByHand,
  ratedByHand,
  ratedByTmdb,
  titleSchema,
  type Item,
} from "@vlm/core";
import { useMemo, useState, type FormEvent } from "react";
import { useRecord } from "./catalog.ts";
import { Dialog } from "./dialog.tsx";
import { identifier } from "./identify/identifier.ts";
import { saveRatings, writesForRatings, type Store } from "./identify/save.ts";
import { useWholeLibrary } from "./library-index.ts";
import { notify, reportFailure } from "./notices.tsx";
import { changeSharedSettings } from "./shared-settings.ts";
import { formatNumber, plural } from "./text.ts";
import { usageMeter } from "./usage-meter.ts";
import { useWatching } from "./watching.ts";

const NOT_SAVED = "The age rating could not be saved. Check the connection, and try again.";

/** More at once would use too much of the free daily limit. */
const MOST = 500;

/** "tmdb" leaves the rating to TMDB. */
type Choice = `${number}` | "none" | "tmdb";

async function rate(store: Store, titleIds: string[], choice: Choice): Promise<void> {
  if (writesForRatings(titleIds.length) > usageMeter.room().writes) {
    notify({
      text: "Too little is left of today’s free Firebase limit. Rate fewer titles, or try again tomorrow.",
      isProblem: true,
    });
    return;
  }
  try {
    const before = await saveRatings(store, titleIds, (title) =>
      choice === "tmdb"
        ? ratedByTmdb(title)
        : ratedByHand(title, choice === "none" ? null : Number(choice)),
    );
    if (choice === "tmdb") identifier.refreshSoon();
    notify({
      text: `The age rating of ${plural(before.size, "title")} was changed`,
      actions: [
        {
          label: "Undo",
          run: () =>
            void saveRatings(
              store,
              [...before.keys()],
              (title, id) => before.get(id) ?? title,
            ).catch(reportFailure(NOT_SAVED)),
        },
      ],
    });
  } catch (error) {
    reportFailure(NOT_SAVED)(error);
  }
}

const AgeOptions = () => (
  <>
    {RATING_AGES.map((age) => (
      <option key={age} value={age}>
        {describeAge(age)}
      </option>
    ))}
    <option value="none">{describeAge(null)}</option>
  </>
);

/** For one title, in the panel "Visibility" of its page. */
export function RateTitle({ store, titleId }: { store: Store; titleId: string }) {
  const title = useRecord("titles", titleId, titleSchema);
  const age = useWholeLibrary().titles.get(titleId)?.minimumAge ?? null;
  const byHand = title !== null && isRatedByHand(title);
  // What only OMDb knows is in the library, but not in the record.
  const isFromOmdb = title !== null && !byHand && title.minimumAge === null && age !== null;
  const hasSource = Boolean(title?.tmdb) || isFromOmdb;
  const source = isFromOmdb ? "OMDb" : "TMDB";
  const value: Choice = hasSource && !byHand ? "tmdb" : age === null ? "none" : `${age}`;
  return (
    <label className="field">
      Age rating
      <select
        disabled={title === null}
        value={value}
        onChange={(event) => void rate(store, [titleId], event.target.value as Choice)}
      >
        {title && hasSource && (
          <option value="tmdb">
            {byHand ? "From TMDB" : `From ${source}: ${title.ratingLabel ?? describeAge(age)}`}
          </option>
        )}
        <AgeOptions />
      </select>
    </label>
  );
}

/** For everything that a page of the library shows. */
export function RateTitles({ items, onClose }: { items: readonly Item[]; onClose: () => void }) {
  const { profile } = useWatching();
  // What is listed stays the same while the panel is open, although ratings are part of the filters.
  const [titles] = useState(() => items.filter(({ target }) => target.type === "title"));
  const listed = useMemo(() => titles.slice(0, MOST), [titles]);
  const [chosen, setChosen] = useState(() => new Set(listed.map(({ target }) => target.id)));
  const [choice, setChoice] = useState<Choice | "">("");
  const loose = items.length - titles.length;

  function save(event: FormEvent) {
    event.preventDefault();
    if (!profile || choice === "") return;
    void rate(profile.ref, [...chosen], choice);
    onClose();
  }
  return (
    <Dialog label="Age rating" className="sheet drawer" onClose={onClose}>
      <form className="rate-titles" onSubmit={save}>
        <h2>Age rating</h2>
        <label className="field">
          New rating
          <select
            required
            value={choice}
            onChange={({ target }) => setChoice(target.value as Choice)}
          >
            <option value="" disabled>
              Choose…
            </option>
            <AgeOptions />
            <option value="tmdb">From TMDB</option>
          </select>
        </label>
        <p className="quiet-text">
          TMDB does not change a rating that you set here.
          {titles.length > MOST &&
            ` These are the first ${MOST} of ${formatNumber(titles.length)} titles.`}
          {loose > 0 &&
            ` ${plural(loose, "video")} not identified yet cannot have a rating, and ${loose === 1 ? "is" : "are"} not listed.`}
        </p>
        <button
          type="button"
          onClick={() =>
            setChosen(chosen.size > 0 ? new Set() : new Set(listed.map(({ target }) => target.id)))
          }
        >
          {chosen.size > 0 ? "Select none" : "Select all"}
        </button>
        <fieldset aria-label="Titles">
          {listed.map(({ key, target, name, year, minimumAge }) => (
            <label key={key} className="option">
              <input
                type="checkbox"
                checked={chosen.has(target.id)}
                onChange={({ target: { checked } }) => {
                  const next = new Set(chosen);
                  if (checked) next.add(target.id);
                  else next.delete(target.id);
                  setChosen(next);
                }}
              />
              <span>
                <bdi>{name}</bdi> {year && `(${year})`}
              </span>{" "}
              <small>{describeAge(minimumAge)}</small>
            </label>
          ))}
        </fieldset>
        <div className="dialog-buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary" disabled={choice === "" || chosen.size === 0}>
            Rate {plural(chosen.size, "title")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const countryNames = new Intl.DisplayNames("en", { type: "region" });

/** For the Settings page. */
export function RatingCountry() {
  const { profile, shared } = useWatching();
  const countries = useMemo(
    () =>
      [...new Set<string>([...RATING_COUNTRIES, shared.ratingCountry])]
        .map((code) => [code, countryNames.of(code) ?? code] as const)
        .toSorted(([, a], [, b]) => a.localeCompare(b)),
    [shared.ratingCountry],
  );
  return (
    <section>
      <h2>Age ratings</h2>
      <label className="field">
        Country
        <select
          value={shared.ratingCountry}
          disabled={!profile}
          onChange={({ target }) => {
            if (!profile) return;
            changeSharedSettings(profile.ref, {
              ratingCountry: target.value,
              ratingCountryChangedAt: Date.now(),
            }).catch(reportFailure("The setting could not be saved. Try again in a moment."));
          }}
        >
          {countries.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <p>
        The ratings come from TMDB, and a title without one in this country gets the American one.
        After a change, the Windows app fetches the ratings again, which can take more than a day
        for a large library. Ratings that you set yourself stay.
      </p>
    </section>
  );
}
