import {
  CLAUDE_MODELS,
  createOmdb,
  createTmdb,
  createTvdb,
  createYoutube,
  hasScore,
  OMDB_ADDRESS,
  omdbSource,
  TVDB_ADDRESS,
  type LocalSettings,
} from "@vlm/core";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { isBackupStep, useBackupState } from "../backup.ts";
import { services } from "../firebase.ts";
import { useLibrary, useWholeLibrary } from "../library-index.ts";
import { updateLocalSettings, useLocalSettings } from "../local-settings.ts";
import { native, openLink } from "../platform.ts";
import { href } from "../route.ts";
import { identifier, useRunnerState } from "./identifier.ts";
import { plural } from "../text.ts";
import { asIdentifyError, type Reason } from "./problem.ts";
import { unidentified } from "./runner.ts";
import { changeSharedSettings, useSharedSettings, type Store } from "../shared-settings.ts";

const WHAT_TO_DO: Record<Reason, string> = {
  "not-installed":
    "Install Claude Code from claude.com/claude-code, sign in to it once, and start again.",
  "signed-out": "Open Claude Code on this PC and sign in, or check your API key, and start again.",
  "claude-limit": "Your Claude plan has reached its limit for now.",
  "daily-limit": "It goes on after the daily reset, once any scan has finished.",
  "monthly-limit": "It goes on after the monthly reset, which the Usage page shows.",
  "tmdb-key": "Check your TMDB key below.",
  offline: "Check the internet connection.",
  failed: "",
};

const WORKING = {
  retrying: "Trying again what is on the review list",
  identifying: "Identifying videos",
  discs: "Adding what you have on disc",
  grouping: "Looking for web series, concerts and staged musicals",
  completing: "Looking for missing episode lists",
  stills: "Making still images",
  picturing: "Looking for posters",
  refreshing: "Updating titles",
  listing: "Looking for web series in YouTube",
  scoring: "Looking up scores and awards",
  albums: "Checking which songs are on each album",
  trailers: "Looking for trailers",
};

type Model = LocalSettings["identification"]["model"];
const MODEL_NAMES: Record<Model, string> = {
  haiku: "Haiku: fastest, uses the least of your plan",
  sonnet: "Sonnet: recommended",
  opus: "Opus: uses the most of your plan",
};

const time = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

export function turnIdentification(on: boolean): void {
  updateLocalSettings((now) => ({ identification: { ...now.identification, on } }));
  if (on) void identifier.start();
  else identifier.stop();
}

/** Why identification stopped, and what helps. */
export function IdentificationProblem() {
  const { problem, retryAt } = useRunnerState();
  if (!problem) return null;
  return (
    <p role="alert">
      {problem.message} {WHAT_TO_DO[problem.reason]}
      {retryAt !== null && ` Next try: ${time.format(retryAt)}.`}
    </p>
  );
}

export function IdentificationPage() {
  const library = useLibrary();
  const { identification } = useLocalSettings();
  const {
    working,
    done,
    total,
    problem,
    retryAt,
    waitsForScan,
    youtubeProblem,
    tvdbProblem,
    omdbProblem,
    omdbLimit,
  } = useRunnerState();
  const { step } = useBackupState();
  const uid = services?.auth.currentUser?.uid ?? null;
  const store = useMemo(() => (services && uid ? { db: services.db, uid } : null), [uid]);
  const settings = useSharedSettings(store);

  // It works for every profile, so everything counts. Only Review leaves out what is hidden here.
  const whole = useWholeLibrary();
  const waiting = useMemo(() => unidentified(whole).length, [whole]);
  const scored = useMemo(() => {
    const ids = [...whole.titles].flatMap(([id, title]) => (omdbSource(title) ? id : []));
    const known = ids.flatMap((id) => whole.omdb.get(id) ?? []);
    return { all: ids.length, checked: known.length, found: known.filter(hasScore).length };
  }, [whole]);
  const withTrailer = useMemo(
    () => [...whole.trailers.values()].filter(({ ids }) => ids.length > 0).length,
    [whole],
  );
  const toReview = useMemo(
    () =>
      [...library.files].filter(
        ([id, file]) => file.needsReview && !file.missing && !library.ignored.has(id),
      ).length,
    [library],
  );
  const active = identification.on && (!problem || retryAt !== null);
  const restOfScores = !active
    ? "The rest waits until you start identification above."
    : waitsForScan
      ? "The rest waits, as shown at the top."
      : problem && retryAt !== null
        ? `The rest comes after the next try: ${time.format(retryAt)}.`
        : "The rest comes next.";

  return (
    <>
      <h1>Identification</h1>
      <p>
        Claude reads the names of your files and folders and works out what each video is. Only the
        names are sent, never the videos.
      </p>

      <section className="status-panel" aria-label="Progress">
        {working ? (
          <>
            <p role="status">
              {WORKING[working]}: {done.toLocaleString()} of {total.toLocaleString()}
            </p>
            <progress value={done} max={Math.max(1, total)} aria-label={WORKING[working]} />
            {working !== "identifying" && waiting > 0 && (
              <p>{waiting.toLocaleString()} videos are not identified yet. They come after this.</p>
            )}
          </>
        ) : (
          <p role="status">
            {waiting === 0
              ? "Every video in your library has been identified."
              : `${waiting.toLocaleString()} videos are not identified yet.`}
          </p>
        )}
        {waitsForScan && isBackupStep(step) && (
          <p>
            It waits for the backup or the restore, and then goes on by itself.{" "}
            <a href={href("backup")}>Look at it</a>
          </p>
        )}
        {waitsForScan && !isBackupStep(step) && (
          <p>
            It waits until the library is scanned, and then goes on by itself.{" "}
            <a href={href("this-pc")}>Look at the scan</a>
          </p>
        )}
        <IdentificationProblem />
        <p>
          {active ? (
            <button onClick={() => turnIdentification(false)}>Stop</button>
          ) : (
            <button
              className="primary"
              disabled={!settings?.tmdbKey}
              onClick={() => turnIdentification(true)}
            >
              {problem ? "Start again" : "Start"}
            </button>
          )}{" "}
          {toReview > 0 && <a href={href("review")}>{toReview.toLocaleString()} to review</a>}
        </p>
        <p className="hint">
          {settings && !settings.tmdbKey
            ? "Add your TMDB key below to start."
            : identification.on
              ? "New videos are identified by themselves while the app is open."
              : "After you start it once, new videos are identified by themselves."}
        </p>
      </section>

      <h2>Claude</h2>
      <p>
        The app uses the Claude Code that you installed and signed in to on this PC, and with it
        your own Claude plan.
      </p>
      <label className="field">
        Model
        <select
          value={identification.model}
          onChange={(event) => {
            const model = event.target.value as Model;
            updateLocalSettings((now) => ({ identification: { ...now.identification, model } }));
          }}
        >
          {CLAUDE_MODELS.map((model) => (
            <option key={model} value={model}>
              {MODEL_NAMES[model]}
            </option>
          ))}
        </select>
      </label>
      <ApiKey />

      <h2>The Movie Database (TMDB)</h2>
      <p>
        Details of movies come from TMDB, and so do the age ratings of series. It needs a free key
        of your own. Everything else about series comes from TVmaze, which needs no key. Read its
        terms first, and then create the key. Either the API key or the read access token works. It
        is saved in your library, so your other devices can use it too.
      </p>
      <TmdbKey store={store} saved={Boolean(settings?.tmdbKey)} />
      <label className="check">
        <input
          type="checkbox"
          checked={settings?.tmdbForClaude ?? true}
          disabled={!settings}
          onChange={(event) => {
            if (store) void changeSharedSettings(store, { tmdbForClaude: event.target.checked });
          }}
        />
        Let Claude choose between TMDB’s results
      </label>
      <p className="hint">
        When the title, the year and the length do not settle it, Claude sees the titles and years
        that TMDB found, and nothing else from TMDB.
      </p>

      <h2>OMDb</h2>
      <p>
        Optional, and free. With a key of your own, the app looks up what IMDb, Rotten Tomatoes and
        Metacritic say about your movies and series, their awards and what they earned. You can sort
        and filter by scores and awards. An age rating, plot, genres, names or poster that TMDB and
        TVmaze lack comes from there too. All of it is from{" "}
        <a href={OMDB_ADDRESS} target="_blank" rel="noreferrer">
          OMDb
        </a>
        , for personal use only. Create a key of the type “FREE”, and open the link in the e-mail
        that you get, because the key works only after that. It is saved in your library, so your
        other PCs can use it too.
      </p>
      <div className="buttons">
        <button onClick={() => void openLink(`${OMDB_ADDRESS}/legal.htm`)}>Read the terms</button>
        <button onClick={() => void openLink(`${OMDB_ADDRESS}/apikey.aspx`)}>Create a key</button>
      </div>
      <SecretField
        label="OMDb key"
        saved={Boolean(settings?.omdbKey)}
        save={async (key) => {
          if (!store) return;
          if (key) await createOmdb(key).check();
          await changeSharedSettings(store, { omdbKey: key });
          identifier.omdbChanged();
        }}
      />
      {settings?.omdbKey && scored.all > 0 && (
        <p>
          {scored.checked.toLocaleString()} of {scored.all.toLocaleString()} titles were looked up,
          and {scored.found.toLocaleString()} of them have a score.
          {omdbLimit && " Today’s free lookups are used. It goes on by itself."}
          {scored.checked < scored.all && !omdbLimit && !omdbProblem && ` ${restOfScores}`}
        </p>
      )}
      {omdbProblem && settings?.omdbKey && <p role="alert">{omdbProblem} What was found stays.</p>}
      <p className="hint">
        A free key allows 1,000 lookups a day, so a large library takes a few days. Only the numbers
        of titles in IMDb are sent to OMDb, and nothing from OMDb goes to Claude. Scores are looked
        up again after half a year, and those of new titles every month.
      </p>

      <h2>TheTVDB</h2>
      <p>
        Optional. With a key of your own, the app looks in{" "}
        <a href={TVDB_ADDRESS} target="_blank" rel="noreferrer">
          TheTVDB
        </a>{" "}
        for the episodes of each series that has videos without a place in its list, also of those
        that are in your library already. It uses that list only when more of your videos are in it.
        TheTVDB decides whether a key is free. Choose “Negotiated Contract”, because a key for
        “End-User Subscriptions” needs a paid PIN. The key is saved in your library, so your other
        PCs can use it too.
      </p>
      <div className="buttons">
        <button onClick={() => void openLink(`${TVDB_ADDRESS}/api-information`)}>
          Read the terms
        </button>
        <button onClick={() => void openLink(`${TVDB_ADDRESS}/api-information/signup`)}>
          Create a key
        </button>
      </div>
      <SecretField
        label="TheTVDB key"
        saved={Boolean(settings?.tvdbKey)}
        save={async (key) => {
          if (!store) return;
          if (key) await createTvdb(key).check();
          await changeSharedSettings(store, { tvdbKey: key });
          identifier.tvdbChanged();
        }}
      />
      {tvdbProblem && settings?.tvdbKey && (
        <p role="alert">
          {tvdbProblem} Episodes that were found with it stay as they are, but their lists are not
          updated.
        </p>
      )}
      <p className="hint">
        Only the names and numbers of series are sent to TheTVDB, and nothing from TheTVDB goes to
        Claude. What you have watched and what you corrected stays with its episode, also where
        TheTVDB numbers the episodes in another way.
      </p>

      <h2>YouTube</h2>
      <p>
        Optional, and free. With a key of your own, the app finds the playlist or channel of each
        web series, and its page shows the title and date of every video, also of those that you do
        not have. It also searches for the trailers that TMDB lacks, and replaces those that stop
        playing before you notice. Turn on YouTube Data API v3 in a Google Cloud project, create an
        API key there, and restrict the key to that API. It is saved in your library, so your other
        devices can use it too.
      </p>
      <div className="buttons">
        <button
          onClick={() =>
            void openLink("https://console.cloud.google.com/apis/library/youtube.googleapis.com")
          }
        >
          Turn on the API
        </button>
        <button onClick={() => void openLink("https://console.cloud.google.com/apis/credentials")}>
          Create a key
        </button>
      </div>
      <SecretField
        label="YouTube key"
        saved={Boolean(settings?.youtubeKey)}
        save={async (key) => {
          if (!store) return;
          if (key) await createYoutube(key).check();
          await changeSharedSettings(store, { youtubeKey: key });
          identifier.youtubeChanged();
        }}
      />
      {withTrailer > 0 && (
        <p>
          {plural(withTrailer, "title")} without a trailer file {withTrailer === 1 ? "has" : "have"}{" "}
          one from YouTube.
        </p>
      )}
      {youtubeProblem && settings?.youtubeKey && <p role="alert">{youtubeProblem}</p>}
      <p className="hint">
        Only the names of web series, and the names and years of titles without a trailer, are sent
        to YouTube, and nothing from YouTube goes to Claude. What YouTube says is kept in your
        library for 30 days at most, and fetched again before that. By saving a key you agree to{" "}
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">
          YouTube’s terms
        </a>{" "}
        and{" "}
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">
          Google’s privacy policy
        </a>
        .
      </p>
    </>
  );
}

/** Where to get the key of TMDB, and the field for it. A key that TMDB refuses is not saved. */
export function TmdbKey({ store, saved }: { store: Store | null; saved: boolean }) {
  return (
    <>
      <div className="buttons">
        <button onClick={() => void openLink("https://www.themoviedb.org/api-terms-of-use")}>
          Read the terms
        </button>
        <button onClick={() => void openLink("https://www.themoviedb.org/settings/api")}>
          Create a key
        </button>
      </div>
      <SecretField
        label="TMDB key"
        saved={saved}
        save={async (key) => {
          if (!store) return;
          if (key) await createTmdb(key).search("movie", "Metropolis");
          await changeSharedSettings(store, { tmdbKey: key });
        }}
      />
    </>
  );
}

function ApiKey() {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    native
      .hasClaudeApiKey()
      .then(setSaved)
      .catch((error: unknown) => console.warn("The API key could not be read", error));
  }, []);
  return (
    <details>
      <summary>Use an API key instead</summary>
      <p>
        For anyone without a Claude plan. Claude Code must still be installed. The key stays in
        Windows Credential Manager on this PC, and Anthropic bills its use to you.
      </p>
      <SecretField
        label="Claude API key"
        saved={saved}
        save={async (key) => {
          await native.setClaudeApiKey(key);
          setSaved(key !== null);
        }}
      />
    </details>
  );
}

function SecretField({
  label,
  saved,
  save,
}: {
  label: string;
  saved: boolean;
  save: (key: string | null) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (key: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await save(key);
      setText("");
    } catch (failure) {
      setError(asIdentifyError(failure).message);
    } finally {
      setBusy(false);
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) void submit(text.trim());
  };
  return (
    <form className="field" onSubmit={onSubmit}>
      <label>
        {label}
        <input
          type="password"
          autoComplete="off"
          value={text}
          placeholder={saved ? "Saved. Enter another one to replace it." : ""}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <button disabled={busy || !text.trim()}>{busy ? "Checking…" : "Save"}</button>
      {saved && (
        <button type="button" disabled={busy} onClick={() => void submit(null)}>
          Remove
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
