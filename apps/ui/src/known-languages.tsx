/** The Settings for the languages whose titles keep their original name. */
import { allLanguages, baseLanguage, languageName } from "@vlm/core";
import { useMemo } from "react";
import { useWholeLibrary } from "./library-index.ts";
import { reportFailure } from "./notices.tsx";
import { changeSharedSettings } from "./shared-settings.ts";
import { useWatching } from "./watching.ts";

/** For the Settings page. */
export function KnownLanguages() {
  const { profile, shared } = useWatching();
  const { titles } = useWholeLibrary();
  // English is what all other titles are shown in, so it cannot be removed.
  const known = useMemo(
    () => shared.knownLanguages.filter((tag) => tag !== "en"),
    [shared.knownLanguages],
  );
  const [here, others] = useMemo(() => {
    const used = new Set(
      [...titles.values()].map(({ language }) => language && baseLanguage(language)),
    );
    const free = allLanguages().filter(([tag]) => tag !== "en" && !known.includes(tag));
    return [free.filter(([tag]) => used.has(tag)), free.filter(([tag]) => !used.has(tag))];
  }, [titles, known]);

  const change = (languages: string[]) => {
    if (!profile) return;
    changeSharedSettings(profile.ref, { knownLanguages: ["en", ...languages] }).catch(
      reportFailure("The setting could not be saved. Try again in a moment."),
    );
  };
  const options = (languages: typeof here) =>
    languages.map(([tag, name]) => (
      <option key={tag} value={tag}>
        {name}
      </option>
    ));
  return (
    <section>
      <h2>Languages you know</h2>
      <p>
        A title in one of these languages is shown under its original name, with the English name in
        small letters below it. All other titles are shown under their English name when there is
        one.
      </p>
      <ul className="rows">
        <li>
          <span>English</span>
          <span className="quiet-text">Always on the list</span>
        </li>
        {known.map((tag) => (
          <li key={tag}>
            <span>{languageName(tag)}</span>
            <button
              aria-label={`Remove ${languageName(tag)}`}
              disabled={!profile}
              onClick={() => change(known.filter((other) => other !== tag))}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <label className="field">
        Add a language
        <select
          value=""
          disabled={!profile}
          onChange={({ target }) => change([...known, target.value])}
        >
          <option value="">Choose…</option>
          {here.length > 0 && <optgroup label="In your library">{options(here)}</optgroup>}
          <optgroup label={here.length > 0 ? "Others" : "All languages"}>
            {options(others)}
          </optgroup>
        </select>
      </label>
    </section>
  );
}
