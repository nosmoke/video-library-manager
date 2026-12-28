/** The first page of every start: who is watching? There is no way around it into the library. */
import { Logo } from "./logo.tsx";
import { showOverlay } from "./overlay.ts";
import { lastProfile } from "./profile-choice.ts";
import { Avatar } from "./profile-dialog.tsx";
import { Versions } from "./shell.tsx";
import { useWatching } from "./watching.ts";

export function ChooseProfile({ uid }: { uid: string }) {
  const { profiles, choose } = useWatching();
  const last = lastProfile(uid);
  const first = profiles.find(({ id }) => id === last) ?? profiles[0];
  return (
    <div className="gate who">
      <main>
        <Logo />
        <h1>Who is watching?</h1>
        {profiles.length === 0 ? (
          <p role="status">Loading the profiles…</p>
        ) : (
          <ul>
            {profiles.map((profile) => (
              <li key={profile.id}>
                <button
                  autoFocus={profile === first}
                  onClick={() => {
                    // A key may have asked for a panel that has no place here.
                    showOverlay(null);
                    choose(profile.id);
                  }}
                >
                  <Avatar profile={profile} />
                  <span dir="auto">{profile.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
      <Versions link />
    </div>
  );
}
