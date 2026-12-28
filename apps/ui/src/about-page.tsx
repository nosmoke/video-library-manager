import { useState, type ReactNode } from "react";
import "./about-page.css";
import { Logo } from "./logo.tsx";
import { appVersion, platform } from "./platform.ts";
import { UpdateCheck } from "./update-button.tsx";
import { releaseNotes, type Component } from "./release-notes.ts";

const REPOSITORY = "https://github.com/nosmoke/video-library-manager";

const NAMES: Record<Component, string> = {
  windows: "Windows app",
  web: "Website",
  database: "Database",
};

/** Where to get the app that is not running. */
const OTHER_APP = {
  windows: { component: "web", link: "https://video-library-manager.web.app", label: "Open it" },
  web: { component: "windows", link: `${REPOSITORY}/releases/latest`, label: "Get the app" },
} as const;

/** Older notes stay behind a button. */
const NOTES_SHOWN = 3;

export function AboutPage({ databaseVersion }: { databaseVersion: number | null }) {
  const other = OTHER_APP[platform];
  return (
    <div className="about">
      <h1>About</h1>

      <section className="about-hero" aria-label="Versions">
        <div className="about-name">
          <Logo />
          <p>Everything you can watch at home, in one place.</p>
        </div>
        <dl className="about-versions">
          <Version name={NAMES[platform]} running note="You are using this">
            <span data-testid="app-version">{appVersion}</span>
          </Version>
          {/* This app only knows what the other one was when it was built. */}
          <Version
            name={NAMES[other.component]}
            note={
              <>
                As of this release · <Outside href={other.link}>{other.label}</Outside>
              </>
            }
          >
            {releaseNotes(other.component)[0]?.version}
          </Version>
          <Version
            name={NAMES.database}
            note={databaseVersion === null ? "Sign in to see it" : "The format of your library"}
          >
            <span data-testid="database-version">{databaseVersion ?? "–"}</span>
          </Version>
        </dl>
        <UpdateCheck />
      </section>

      <section>
        <h2>Credits</h2>
        <dl className="credits">
          <Credit role="Made by">Guy Harel-Eilam and Claude</Credit>
          <Credit role="Source code">
            <Outside href={REPOSITORY}>GitHub</Outside>
          </Credit>
          <Credit role="Movie details">
            <span className="tmdb">
              <Outside href="https://www.themoviedb.org">
                <img src="/tmdb.svg" alt="The Movie Database (TMDB)" width="56" height="56" />
              </Outside>
              This product uses the TMDB API but is not endorsed or certified by TMDB.
            </span>
          </Credit>
          <Credit role="Series details">
            <span>
              <Outside href="https://www.tvmaze.com">TVmaze</Outside>, licensed under{" "}
              <Outside href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</Outside>
            </span>
          </Credit>
          <Credit role="Scores and awards">
            <span>
              IMDb, Rotten Tomatoes and Metacritic, with awards, box office and what the other
              sources lack, by way of <Outside href="https://www.omdbapi.com">OMDb</Outside>,
              licensed under{" "}
              <Outside href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</Outside>
              . The logos are trademarks of their owners, and none of them endorses this app.
            </span>
          </Credit>
          <Credit role="More episode lists">
            <Outside href="https://thetvdb.com">TheTVDB</Outside>
          </Credit>
          <Credit role="Trailers, and videos of web series">
            <span>
              <Outside href="https://www.youtube.com">YouTube</Outside>, under its{" "}
              <Outside href="https://www.youtube.com/t/terms">terms</Outside> and{" "}
              <Outside href="https://policies.google.com/privacy">Google’s privacy policy</Outside>
            </span>
          </Credit>
          <Credit role="Album covers">
            <span>
              <Outside href="https://coverartarchive.org">Cover Art Archive</Outside>, by{" "}
              <Outside href="https://musicbrainz.org">MusicBrainz</Outside> and the{" "}
              <Outside href="https://archive.org">Internet Archive</Outside>. The covers belong to
              their owners.
            </span>
          </Credit>
          <Credit role="Song details">
            <span>
              Shortened texts from <Outside href="https://www.wikipedia.org">Wikipedia</Outside>,
              licensed under{" "}
              <Outside href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</Outside>
              , and facts from <Outside href="https://www.wikidata.org">Wikidata</Outside> and{" "}
              <Outside href="https://musicbrainz.org">MusicBrainz</Outside>
            </span>
          </Credit>
          <Credit role="Animals of the profiles">
            <span>
              Icons made by Delapouite, Lorc, Caro Asercion, Cathelineau, Skoll and Carl Olsen, from{" "}
              <Outside href="https://game-icons.net">Game-icons.net</Outside>, licensed under{" "}
              <Outside href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</Outside>, and
              silhouettes made from{" "}
              <Outside href="https://github.com/googlefonts/noto-emoji">Noto Emoji</Outside> by
              Google, licensed under the{" "}
              <Outside href="https://www.apache.org/licenses/LICENSE-2.0">
                Apache License 2.0
              </Outside>
            </span>
          </Credit>
          <Credit role="Fonts of the titles">
            <span>
              <Outside href="https://github.com/Omnibus-Type/Archivo">Archivo</Outside> and, for
              Hebrew, <Outside href="https://github.com/OdedEzer/heebo">Heebo</Outside>, under the{" "}
              <Outside href="https://openfontlicense.org">SIL Open Font License</Outside>
            </span>
          </Credit>
        </dl>
      </section>

      <ReleaseNotes />
    </div>
  );
}

function Version(props: { name: string; note: ReactNode; running?: boolean; children: ReactNode }) {
  return (
    <div className={props.running ? "running" : undefined}>
      <dt>{props.name}</dt>
      <dd className="number">{props.children}</dd>
      <dd className="version-note">{props.note}</dd>
    </div>
  );
}

/** One line of the credits. A data source with a logo or a required notice gets a line too. */
function Credit({ role, children }: { role: string; children: ReactNode }) {
  return (
    <div>
      <dt>{role}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Outside({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function ReleaseNotes() {
  const [component, setComponent] = useState<Component>(platform);
  const [all, setAll] = useState(false);
  const notes = releaseNotes(component);
  const shown = all ? notes : notes.slice(0, NOTES_SHOWN);
  const choices: Component[] = [platform, OTHER_APP[platform].component, "database"];
  return (
    <section>
      <header className="notes-header">
        <h2>Release notes</h2>
        <div role="group" aria-label="Show release notes of">
          {choices.map((choice) => (
            <button
              key={choice}
              aria-pressed={choice === component}
              onClick={() => {
                setComponent(choice);
                setAll(false);
              }}
            >
              {NAMES[choice]}
            </button>
          ))}
        </div>
      </header>
      <ol className="notes">
        {shown.map((note) => (
          <li key={note.version}>
            <h3>{note.version}</h3>
            <div>
              {note.lines.map((line, index) => (
                <p key={index} className={line.bullet ? "bullet" : undefined}>
                  {line.text}
                </p>
              ))}
            </div>
          </li>
        ))}
      </ol>
      {shown.length < notes.length && (
        <button onClick={() => setAll(true)}>Show older versions</button>
      )}
    </section>
  );
}
