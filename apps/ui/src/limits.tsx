/** Choosing what each profile may see, while editing is on. */
import {
  KIND_LABELS,
  KID_FRIENDLY_AGE,
  TITLE_KINDS,
  buildCatalog,
  foldersOf,
  foldersToAdd,
  isLimited,
  languageName,
  limitLibrary,
  maximumAgeOf,
  profileLimitsSchema,
  sameTarget,
  searchFolders,
  targetKey,
  typeOfTitle,
  type ItemTarget,
  type ProfileLimits,
  type Target,
  type TitleKind,
} from "@vlm/core";
import {
  useDeferredValue,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Dialog } from "./dialog.tsx";
import { ICONS } from "./icons.ts";
import { useWholeLibrary } from "./library-index.ts";
import { clickFor } from "./move-sound.ts";
import { notify, reportFailure } from "./notices.tsx";
import { changeLimits, setVisibility, type Library, type NamedProfile } from "./profiles.ts";
import { useRoots } from "./roots.ts";
import { RateTitle } from "./rating.tsx";
import { Icon } from "./shell.tsx";
import { formatNumber } from "./text.ts";
import { useWatching } from "./watching.ts";

const NOT_SAVED = "The limits could not be saved. Try again in a moment.";

/** With the American ratings of that age, as examples. */
const AGES: [age: number, label: string][] = [
  [0, "All ages (G)"],
  [7, "Up to 7 (TV-Y7)"],
  [10, "Up to 10 (PG)"],
  [13, "Up to 13 (PG-13)"],
  [15, "Up to 15 (TV-14)"],
  [17, "Up to 17 (R)"],
];

type Filter = NonNullable<ProfileLimits["filter"]>;
const NO_FILTER: Filter = { types: [], genres: [], languages: [], folders: [] };

/** What a limit cannot tell apart, or what is shown together. */
const TOGETHER: Partial<Record<TitleKind, string>> = {
  movie: "Movies and staged musicals",
  series: "TV and web series",
  "music-video": "Music videos and concerts",
};

const without = <T,>(values: readonly T[], value: T) => values.filter((other) => other !== value);

/** In words, for the button that opens the limits. */
export function describeLimits(limits: ProfileLimits | null): string {
  if (!isLimited(limits)) return "Everything";
  const age = maximumAgeOf(limits);
  const parts = [
    limits.kidFriendly && "kid-friendly",
    age !== null && (age === 0 ? "all ages" : `up to age ${age}`),
    Object.values(limits.filter ?? {}).some((part) => Array.isArray(part) && part.length > 0) &&
      "filtered",
    limits.alwaysHide.length > 0 && `${formatNumber(limits.alwaysHide.length)} always hidden`,
  ].filter(Boolean);
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The most common first. */
function common(values: Iterable<string>): string[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].toSorted((a, b) => b[1] - a[1]).map(([value]) => value);
}

export function EditLimits({
  library,
  profile,
  back,
}: {
  library: Library;
  profile: NamedProfile;
  back: () => void;
}) {
  const whole = useWholeLibrary();
  const { whole: catalog } = useWatching();
  const roots = useRoots();
  const [limits, setLimits] = useState(() => profile.limits ?? profileLimitsSchema.parse({}));
  const filter = limits.filter ?? NO_FILTER;
  const change = (part: Partial<ProfileLimits>) => setLimits((now) => ({ ...now, ...part }));
  const changeFilter = (part: Partial<Filter>) => change({ filter: { ...filter, ...part } });

  const choices = useMemo(() => {
    const titles = [...whole.titles.values()];
    const types = new Set(titles.map(typeOfTitle));
    return {
      types: TITLE_KINDS.map((kind) => [typeOfTitle({ kind, isConcert: false }), kind] as const)
        .filter(([type]) => types.has(type))
        .map(([type, kind]) => [type, TOGETHER[kind] ?? KIND_LABELS[kind]] as const),
      genres: common(titles.flatMap((title) => title.genres)),
      languages: common(titles.flatMap((title) => title.language ?? [])),
      folders: foldersOf(whole.files.values()),
    };
  }, [whole]);

  const latest = useDeferredValue(limits);
  const count = useMemo(() => {
    const { titles, files, ignored } = limitLibrary(whole, latest);
    return buildCatalog(titles, files, ignored).items.length;
  }, [whole, latest]);

  const nameOf = (target: Target): string => {
    if (target.type === "folder") {
      const root = roots.get(target.rootId)?.name ?? "Unknown folder";
      return [root, ...target.path.split("/").filter(Boolean)].join(" / ");
    }
    return catalog.byKey.get(targetKey(target))?.name ?? "No longer in the library";
  };

  function save(event: FormEvent) {
    event.preventDefault();
    const { kidFriendly, maximumAge, alwaysShow, alwaysHide } = limits;
    const before = profile.limits;
    const isEmpty = !isLimited({ ...NONE, filter });
    changeLimits(library, profile.id, {
      kidFriendly,
      maximumAge,
      filter: isEmpty ? null : filter,
      // Another device may just have added a title, so an untouched list is left alone.
      ...(alwaysShow !== before?.alwaysShow && { alwaysShow }),
      ...(alwaysHide !== before?.alwaysHide && { alwaysHide }),
    }).catch(reportFailure(NOT_SAVED));
    back();
  }

  const onlyFolders = filter.folders.map((folder): Target => ({ type: "folder", ...folder }));
  const list = (kind: "alwaysShow" | "alwaysHide", label: string) => (
    <TargetList
      label={label}
      targets={limits[kind]}
      otherLists={[...onlyFolders, ...limits[kind === "alwaysShow" ? "alwaysHide" : "alwaysShow"]]}
      nameOf={nameOf}
      folders={choices.folders}
      change={(targets) => change({ [kind]: targets })}
    />
  );
  return (
    <form className="profile-limits" onSubmit={save}>
      <h2>
        What <bdi>{profile.name}</bdi> can see
      </h2>
      <label className="field">
        Age limit
        <select
          value={limits.maximumAge ?? ""}
          onChange={({ target: { value } }) =>
            change({ maximumAge: value === "" ? null : Number(value) })
          }
        >
          <option value="" disabled={limits.kidFriendly}>
            No limit
          </option>
          {limits.maximumAge !== null && !AGES.some(([age]) => age === limits.maximumAge) && (
            <option value={limits.maximumAge}>Up to {limits.maximumAge}</option>
          )}
          {AGES.map(([age, label]) => (
            <option key={age} value={age}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={limits.kidFriendly}
          onChange={({ target: { checked } }) =>
            change({
              kidFriendly: checked,
              ...(checked && { maximumAge: limits.maximumAge ?? KID_FRIENDLY_AGE }),
            })
          }
        />
        <span>
          Kid-friendly
          <small>Also hides everything without an age rating, until you allow it.</small>
        </span>
      </label>

      <Choices
        label="Only these types"
        all={choices.types}
        chosen={filter.types}
        change={(types) => changeFilter({ types })}
      />
      <Choices
        label="Only these genres"
        all={choices.genres.map((genre) => [genre, genre])}
        chosen={filter.genres}
        change={(genres) => changeFilter({ genres })}
      />
      <Choices
        label="Only these original languages"
        all={choices.languages.map((tag) => [tag, languageName(tag)])}
        chosen={filter.languages}
        change={(languages) => changeFilter({ languages })}
      />
      <TargetList
        label="Only these folders"
        none="All"
        targets={onlyFolders}
        otherLists={[...limits.alwaysShow, ...limits.alwaysHide]}
        nameOf={nameOf}
        folders={choices.folders}
        change={(targets) =>
          changeFilter({
            folders: targets.flatMap((target) =>
              target.type === "folder" ? [{ rootId: target.rootId, path: target.path }] : [],
            ),
          })
        }
      />
      {list("alwaysShow", "Always show")}
      {list("alwaysHide", "Always hide")}
      <p className="quiet-text">
        “Always show” wins over the choices above it, and “Always hide” wins over everything. Add a
        title on its own page, with “Visibility”.
      </p>
      <div className="dialog-buttons">
        <span role="status">
          Shows {formatNumber(count)} of {formatNumber(catalog.items.length)}
        </span>
        <button type="button" onClick={back}>
          Cancel
        </button>
        <button className="primary">Save</button>
      </div>
    </form>
  );
}

const NONE = profileLimitsSchema.parse({});

function Choices<T extends string>({
  label,
  all,
  chosen,
  change,
}: {
  label: string;
  all: readonly (readonly [T, ReactNode])[];
  chosen: readonly T[];
  change: (chosen: T[]) => void;
}) {
  // What was chosen stays there, even if nothing in the library has it any more.
  const gone = chosen.filter((value) => !all.some(([other]) => other === value));
  const options = [...all, ...gone.map((value) => [value, value] as const)];
  if (options.length === 0) return null;
  return (
    <details open={chosen.length > 0 || undefined}>
      <summary>
        {label} <small>{chosen.length === 0 ? "All" : formatNumber(chosen.length)}</small>
      </summary>
      <fieldset aria-label={label}>
        {options.map(([value, name]) => (
          <label key={value} className="option">
            <input
              type="checkbox"
              checked={chosen.includes(value)}
              onChange={({ target: { checked } }) =>
                change(checked ? [...chosen, value] : without(chosen, value))
              }
            />
            {name}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

function TargetList({
  label,
  none = "None",
  targets,
  otherLists,
  nameOf,
  folders,
  change,
}: {
  label: string;
  /** What an empty list means. */
  none?: string;
  targets: Target[];
  /** What is on the other lists of this profile. */
  otherLists: Target[];
  nameOf: (target: Target) => string;
  folders: { rootId: string; path: string }[];
  change: (targets: Target[]) => void;
}) {
  const free = foldersToAdd(folders, targets, otherLists);
  return (
    <details open={targets.length > 0 || undefined}>
      <summary>
        {label} <small>{targets.length === 0 ? none : formatNumber(targets.length)}</small>
      </summary>
      <ul>
        {targets.map((target) => (
          <li key={JSON.stringify(target)}>
            <bdi>{nameOf(target)}</bdi>
            <button
              type="button"
              aria-label={`Remove ${nameOf(target)} from “${label}”`}
              onClick={() => change(without(targets, target))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      {free.length > 0 && (
        <AddFolder
          label={`Add a folder to “${label}”`}
          folders={free}
          nameOf={nameOf}
          add={(folder) => change([...targets, folder])}
        />
      )}
    </details>
  );
}

type FolderTarget = Extract<Target, { type: "folder" }>;

/** As many as anyone scrolls through. More would only slow down the typing. */
const MOST_FOLDERS = 200;

/** A button that opens a list of folders to search in. It stays open, to add several. */
function AddFolder({
  label,
  ...picker
}: {
  label: string;
  folders: { rootId: string; path: string }[];
  nameOf: (target: Target) => string;
  add: (folder: FolderTarget) => void;
}) {
  const [isOpen, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="add-folder">
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={isOpen}
        onClick={() => setOpen(!isOpen)}
      >
        Add a folder…
      </button>
      {isOpen && (
        <FolderSearch
          {...picker}
          close={() => {
            setOpen(false);
            button.current?.focus();
          }}
        />
      )}
    </div>
  );
}

function FolderSearch({
  folders,
  nameOf,
  add,
  close,
}: {
  folders: { rootId: string; path: string }[];
  nameOf: (target: Target) => string;
  add: (folder: FolderTarget) => void;
  close: () => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [position, setPosition] = useState(0);
  const found = searchFolders(
    folders.map((folder) => ({ ...folder, name: nameOf({ type: "folder", ...folder }) })),
    text,
  );
  const shown = found.slice(0, MOST_FOLDERS);
  const current = Math.min(position, shown.length - 1);

  const choose = (folder: (typeof shown)[number] | undefined) => {
    if (folder) add({ type: "folder", rootId: folder.rootId, path: folder.path });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      if (shown.length === 0) return;
      const next = (current + step + shown.length) % shown.length;
      setPosition(next);
      if (next !== current) clickFor(event);
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") choose(shown[current]);
    else if (event.key === "Escape") close();
    else return;
    // Enter would save the limits, and Esc would close the whole dialog.
    event.preventDefault();
  };
  return (
    <>
      <input
        autoFocus
        role="combobox"
        aria-label="Search folders"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={shown.length > 0 ? `${id}-${current}` : undefined}
        placeholder="Search folders"
        autoComplete="off"
        spellCheck={false}
        dir="auto"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setPosition(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id={id} role="listbox" aria-label="Folders">
        {shown.map((folder, index) => (
          <li
            key={JSON.stringify([folder.rootId, folder.path])}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            onPointerMove={() => setPosition(index)}
            // The box keeps the focus, to go on typing.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(folder)}
          >
            <bdi>{folder.name}</bdi>
          </li>
        ))}
      </ul>
      {found.length === 0 && <p role="status">No other folder has this name.</p>}
      {found.length > shown.length && (
        <p>And {formatNumber(found.length - shown.length)} more. Type to find them.</p>
      )}
    </>
  );
}

type Choice = "show" | "hide" | "auto";
const CHOICE_TEXTS: Record<Exclude<Choice, "auto">, string> = {
  show: "Always shown",
  hide: "Always hidden",
};

/** For the page of a title: shows it to, or hides it from, single profiles. */
export function WhoSeesThis({ target, name }: { target: ItemTarget; name: string }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon path={ICONS.eye} />
        Visibility
      </button>
      {isOpen && (
        <Dialog label="Visibility" className="profiles" onClose={() => setOpen(false)}>
          <VisibilityList target={target} name={name} />
          <div className="dialog-buttons">
            <button className="primary" onClick={() => setOpen(false)}>
              Done
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function VisibilityList({ target, name }: { target: ItemTarget; name: string }) {
  const whole = useWholeLibrary();
  const { profiles, profile: current } = useWatching();
  const rows = useMemo(
    () =>
      profiles.map((profile) => {
        const { alwaysShow = [], alwaysHide = [] } = profile.limits ?? {};
        const has = (list: readonly Target[]) => list.some((other) => sameTarget(other, target));
        const choice: Choice = has(alwaysHide) ? "hide" : has(alwaysShow) ? "show" : "auto";
        const { titles, files } = limitLibrary(whole, profile.limits);
        const isShown = (target.type === "title" ? titles : files).has(target.id);
        return { profile, choice, isShown };
      }),
    [profiles, whole, target],
  );
  if (!current) return null;
  const { db, uid } = current.ref;

  function choose(profile: NamedProfile, before: Choice, choice: Choice) {
    const save = (value: Choice) =>
      void setVisibility({ db, uid }, profile.id, target, value === "auto" ? null : value).catch(
        reportFailure(NOT_SAVED),
      );
    save(choice);
    if (choice === "hide")
      notify({
        text: `${name} is now hidden from ${profile.name}`,
        actions: [{ label: "Undo", run: () => save(before) }],
      });
  }
  return (
    <>
      <h2 dir="auto">{name}</h2>
      {target.type === "title" && <RateTitle store={{ db, uid }} titleId={target.id} />}
      <h3>Who sees this</h3>
      {rows.map(({ profile, choice, isShown }) => (
        <label key={profile.id} className="field">
          <bdi>{profile.name}</bdi>
          <select
            value={choice}
            onChange={({ target: { value } }) => choose(profile, choice, value as Choice)}
          >
            <option value="auto">
              {choice === "auto"
                ? `By the limits: ${isShown ? "shown" : "hidden"}`
                : "By the limits"}
            </option>
            {(["show", "hide"] as const).map((value) => (
              <option key={value} value={value}>
                {CHOICE_TEXTS[value]}
              </option>
            ))}
          </select>
        </label>
      ))}
    </>
  );
}
