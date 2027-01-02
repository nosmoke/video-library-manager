/** The first page of every start: who is watching? There is no way around it into the library. */
import { useEffect, useRef, useState } from "react";
import { openFirstPage } from "./first-page.tsx";
import { ICONS } from "./icons.ts";
import { Logo } from "./logo.tsx";
import { showOverlay } from "./overlay.ts";
import { lastProfile } from "./profile-choice.ts";
import { Avatar } from "./profile-dialog.tsx";
import { ProfileWall } from "./profile-wall.tsx";
import { useScreenSaver } from "./screen-saver.ts";
import { Icon, Versions } from "./shell.tsx";
import { listNames } from "./text.ts";
import { useWatching } from "./watching.ts";

export function ChooseProfile({ uid }: { uid: string }) {
  const { profiles, choose } = useWatching();
  const last = lastProfile(uid);
  const first = profiles.find(({ id }) => id === last) ?? profiles[0];
  /** Those who watch together, in the order they were picked. Null while one click enters. */
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const togetherButton = useRef<HTMLButtonElement>(null);

  // Someone may have been deleted on another device.
  const group = (picked ?? []).flatMap((id) => profiles.find((each) => each.id === id) ?? []);
  const isPicking = picked !== null && profiles.length > 1;
  const [main, ...partners] = group;

  // Nothing behind the screen saver can be focused, such as when the profile was logged out there.
  const isCovered = useScreenSaver();
  const firstIndex = first ? profiles.indexOf(first) : 0;
  useEffect(() => {
    if (!isCovered && document.activeElement === document.body)
      list.current?.querySelectorAll("button")[firstIndex]?.focus();
  }, [isCovered, firstIndex]);

  function enter(id: string, partnerIds?: string[]) {
    // A key may have asked for a panel that has no place here.
    showOverlay(null);
    const profile = profiles.find((each) => each.id === id);
    if (profile) openFirstPage(uid, profile);
    choose(id, partnerIds);
  }
  function startPicking() {
    setPicked([]);
    // This button goes away, and the keys go on from the profiles.
    list.current?.querySelectorAll("button")[firstIndex]?.focus();
  }
  function stopPicking() {
    setPicked(null);
    // It is there again only after this.
    requestAnimationFrame(() => togetherButton.current?.focus());
  }

  // Under the mouse or the keys, whichever came last. The wall behind the page is about this one, or
  // about the main one of several, because its home page is next.
  const [pointedAt, setPointedAt] = useState<string | null>(null);
  const highlighted =
    (isPicking && main) || (profiles.find(({ id }) => id === pointedAt) ?? first ?? null);

  return (
    <div
      className="gate who"
      onKeyDown={(event) => {
        if (event.key === "Escape" && isPicking) stopPicking();
      }}
    >
      <ProfileWall key={uid} uid={uid} profile={highlighted} />
      <main>
        <Logo />
        <h1>Who is watching?</h1>
        {profiles.length === 0 ? (
          <p role="status">Loading the profiles…</p>
        ) : (
          <ul ref={list}>
            {profiles.map((profile) => {
              const isPicked = group.includes(profile);
              return (
                <li key={profile.id}>
                  <button
                    autoFocus={profile === first}
                    onFocus={() => setPointedAt(profile.id)}
                    onPointerEnter={() => setPointedAt(profile.id)}
                    aria-pressed={isPicking ? isPicked : undefined}
                    onClick={() => {
                      if (!isPicking) return enter(profile.id);
                      const others = group.filter((each) => each !== profile);
                      setPicked((isPicked ? others : [...group, profile]).map(({ id }) => id));
                    }}
                  >
                    {isPicking && (
                      <span className="pick-mark" aria-hidden="true">
                        <Icon path={ICONS.check} />
                      </span>
                    )}
                    <Avatar profile={profile} />
                    <span dir="auto">{profile.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {profiles.length > 1 && (
          <>
            <div className="row">
              {isPicking ? (
                <>
                  <button
                    className="primary"
                    disabled={partners.length === 0}
                    onClick={() => {
                      if (main) {
                        enter(
                          main.id,
                          partners.map(({ id }) => id),
                        );
                      }
                    }}
                  >
                    Start
                  </button>
                  <button onClick={stopPicking}>Cancel</button>
                </>
              ) : (
                <button ref={togetherButton} onClick={startPicking}>
                  Watching together
                </button>
              )}
            </div>
            <p className="together-hint" role="status">
              {!isPicking ? null : !main ? (
                "Choose everyone who is watching. The first one is whose home page and favorites you see."
              ) : partners.length === 0 ? (
                <>
                  You will see the home page and favorites of <bdi>{main.name}</bdi>. Now choose who
                  else is watching.
                </>
              ) : (
                <>
                  You will see the home page and favorites of <bdi>{main.name}</bdi>. What you watch
                  is saved to <bdi>{listNames(group.map(({ name }) => name))}</bdi>.
                </>
              )}
            </p>
          </>
        )}
      </main>
      <Versions link />
    </div>
  );
}
