import type { LocalSettings } from "@vlm/core";
import { useEffect, useState } from "react";
import { updateLocalSettings, useLocalSettings } from "./local-settings.ts";
import { reportFailure } from "./notices.tsx";
import { can, native } from "./platform.ts";
import { PLAYERS, choosePreset, chooseProgram, knownPlayer } from "./players.ts";
import { changeSharedSettings } from "./shared-settings.ts";
import { useWatching } from "./watching.ts";

type Player = LocalSettings["player"];

/** One argument on each line, so that spaces and quotes need no rules. */
const toLines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** For the Settings page: which player opens videos on this PC. */
export function PlayerSettings() {
  const { player, youtubeFullScreen } = useLocalSettings();
  const [search, setSearch] = useState<{ preset: string; path: string | null } | null>(null);
  /** Undefined while it is still looking. */
  const found = search?.preset === player.preset ? search.path : undefined;
  const program = knownPlayer(player);
  const known = program && PLAYERS[program];
  const change = (next: (now: Player) => Player) =>
    updateLocalSettings((now) => ({ player: next(now.player) }));

  useEffect(() => {
    let current = true;
    native
      .findPlayer(player.preset)
      .catch(() => null)
      .then((path) => current && setSearch({ preset: player.preset, path }))
      .catch(console.error);
    return () => {
      current = false;
    };
  }, [player.preset]);

  async function pick() {
    const path = await native.pickProgram();
    if (path) change((now) => chooseProgram(now, path));
  }

  return (
    <section>
      <h2>Media player</h2>
      <p>This applies to this PC only. Each PC has its own player.</p>
      <label className="field">
        Player
        <select
          value={player.preset}
          onChange={(event) =>
            change((now) => choosePreset(now, event.target.value as Player["preset"]))
          }
        >
          {Object.entries(PLAYERS).map(([preset, { name }]) => (
            <option key={preset} value={preset}>
              {name}
            </option>
          ))}
          <option value="custom">Another player</option>
        </select>
      </label>
      <p data-testid="player-path">
        {player.path ? (
          <span className="selectable">{player.path}</span>
        ) : found ? (
          <>
            Found at <span className="selectable">{found}</span>
          </>
        ) : found === null ? (
          player.preset === "custom" ? (
            "Choose the program that should open your videos."
          ) : (
            "Not found on this PC. Install it, or choose where it is."
          )
        ) : (
          "Looking for it…"
        )}
      </p>
      <div className="row">
        <button
          onClick={() => void pick().catch(reportFailure("The program could not be chosen."))}
        >
          Choose program…
        </button>
        {player.path && player.preset !== "custom" && (
          <button onClick={() => change((now) => chooseProgram(now, ""))}>
            Find it automatically
          </button>
        )}
      </div>
      {known?.lacks && (
        <p>
          The app knows no option of {known.name} for {known.lacks}. Look for that in the settings
          of the player itself.
        </p>
      )}
      <details>
        <summary>Extra options for the player</summary>
        <label className="field">
          One option on each line. The video goes last, or where you write {"{file}"}.
          <textarea
            key={[player.preset, ...player.arguments].join("\n")}
            rows={3}
            spellCheck={false}
            defaultValue={player.arguments.join("\n")}
            onBlur={({ target }) => change((now) => ({ ...now, arguments: toLines(target.value) }))}
          />
        </label>
        {known && known.options.length > 0 && (
          <p>
            By default: {known.options.filter((each) => each !== "{file}").join(" and ")}. Delete
            what you do not want.
          </p>
        )}
      </details>
      {can("youtube-full-screen") && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={youtubeFullScreen}
              onChange={({ target }) =>
                updateLocalSettings(() => ({ youtubeFullScreen: target.checked }))
              }
            />
            Play YouTube purchases in full screen
          </label>
          <p className="hint">
            They open in your browser. Once the movie is in front there, the app presses F, which is
            the key of YouTube for full screen.
          </p>
        </>
      )}
    </section>
  );
}

/** For the Settings page: when a video counts as watched, on every device. */
export function WatchedSetting() {
  const { profile, shared } = useWatching();
  const percent = Math.round(shared.watchedThreshold * 100);
  const [draft, setDraft] = useState<string | null>(null);

  function save(text: string) {
    setDraft(null);
    const value = Math.round(Number(text));
    if (!profile || !(value >= 5 && value <= 100) || value === percent) return;
    changeSharedSettings(profile.ref, { watchedThreshold: value / 100 }).catch(
      reportFailure("The setting could not be saved. Try again in a moment."),
    );
  }
  return (
    <section>
      <h2>Watching</h2>
      <label className="field">
        A video counts as watched after this much of its running time, in percent
        <input
          type="number"
          min={5}
          max={100}
          value={draft ?? percent}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => save(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") save(event.currentTarget.value);
          }}
        />
      </label>
      <p>This applies to all profiles, on every device. You can correct any video by hand.</p>
    </section>
  );
}

const IDLE_CHOICES: readonly (readonly [minutes: number, label: string])[] = [
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [180, "3 hours"],
  [240, "4 hours"],
  [360, "6 hours"],
  [480, "8 hours"],
  [720, "12 hours"],
  [0, "Never"],
];

/** For the Settings page: when a profile that nobody uses is logged out, on every device. */
export function IdleSetting() {
  const { profile, shared } = useWatching();
  if (!profile) return null;
  return (
    <section>
      <h2>Logging out</h2>
      <label className="field">
        Log out of the profile when the app has not been used for
        <select
          value={shared.idleMinutes}
          onChange={(event) =>
            void changeSharedSettings(profile.ref, {
              idleMinutes: Number(event.target.value),
            }).catch(reportFailure("The setting could not be saved. Try again in a moment."))
          }
        >
          {IDLE_CHOICES.map(([minutes, label]) => (
            <option key={minutes} value={minutes}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p>
        The app then asks again who is watching. It does not log out while a video is playing. This
        applies to all profiles, on every device.
      </p>
    </section>
  );
}
