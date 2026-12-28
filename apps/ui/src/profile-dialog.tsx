/** Choosing, adding, changing and deleting profiles. */
import { useState, type FormEvent } from "react";
import { ANIMALS, animalOf } from "./animals.ts";
import { Dialog } from "./dialog.tsx";
import { useEditing } from "./editing.ts";
import { EditLimits, describeLimits } from "./limits.tsx";
import { notify, reportFailure } from "./notices.tsx";
import {
  PROFILE_COLORS,
  changeProfile,
  createProfile,
  deleteProfile,
  type Library,
  type NamedProfile,
} from "./profiles.ts";
import { showOverlay } from "./overlay.ts";
import { listNames } from "./text.ts";
import { useWatching } from "./watching.ts";

export const openProfiles = (): void => showOverlay("profiles");

/** The icon of a profile: its animal, or the first letter of its name, on its color. */
export function Avatar({ profile }: { profile: Pick<NamedProfile, "name" | "color" | "animal"> }) {
  const animal = animalOf(profile.animal);
  return (
    <span className="avatar" style={{ background: profile.color }} aria-hidden="true">
      {animal ? (
        <svg viewBox="0 0 512 512">
          <path d={animal.path} />
        </svg>
      ) : (
        // Takes a whole character, also outside the basic ones.
        [...profile.name.trim()][0]?.toUpperCase()
      )}
    </span>
  );
}

/** Shows who is using the app, for the top bar. */
export function ProfileButton() {
  const { profile, partners } = useWatching();
  if (!profile) return null;
  const others = partners.map(({ name }) => name);
  return (
    <button
      className="profile-button"
      aria-label={
        `Switch profile, now ${profile.name}` +
        (others.length > 0 ? `, together with ${listNames(others)}` : "")
      }
      title="Switch profile (U)"
      onClick={openProfiles}
    >
      <span className="avatars">
        {[profile, ...partners].map((each) => (
          <Avatar key={each.id} profile={each} />
        ))}
      </span>
      <span className="profile-name" dir="auto">
        {[profile.name, ...others].join(" + ")}
      </span>
    </button>
  );
}

type View =
  | { name: "choose" }
  | { name: "edit"; profile: NamedProfile | null }
  | { name: "limits"; profileId: string };

export function ProfileDialog({ library, onClose }: { library: Library; onClose: () => void }) {
  const [view, setView] = useState<View>({ name: "choose" });
  const { profile: current, profiles, choose, logOut, partners, setPartners } = useWatching();
  const together = partners.map(({ id }) => id);
  const editing = useEditing();
  const limited =
    view.name === "limits" ? profiles.find(({ id }) => id === view.profileId) : undefined;
  return (
    <Dialog label="Profiles" className="profiles" onClose={onClose}>
      {view.name === "choose" ? (
        <>
          <h2>Who is watching?</h2>
          <ul>
            {profiles.map((profile) => (
              <li key={profile.id}>
                <button
                  className="profile-choice"
                  aria-current={profile.id === current?.id ? "true" : undefined}
                  autoFocus={profile.id === current?.id}
                  onClick={() => {
                    choose(profile.id);
                    onClose();
                  }}
                >
                  <Avatar profile={profile} />
                  <span dir="auto">{profile.name}</span>
                </button>
                {current && profile.id !== current.id && (
                  <button
                    className="together"
                    aria-label={`Watch together with ${profile.name}`}
                    aria-pressed={together.includes(profile.id)}
                    onClick={() =>
                      setPartners(
                        together.includes(profile.id)
                          ? together.filter((id) => id !== profile.id)
                          : [...together, profile.id],
                      )
                    }
                  >
                    Together
                  </button>
                )}
                {editing && (
                  <button
                    aria-label={`Edit ${profile.name}`}
                    onClick={() => setView({ name: "edit", profile })}
                  >
                    Edit
                  </button>
                )}
              </li>
            ))}
          </ul>
          {current && profiles.length > 1 && (
            <p className="together-note">
              {partners.length > 0 ? (
                <>
                  What you watch now is saved to{" "}
                  <bdi>{listNames([current, ...partners].map(({ name }) => name))}</bdi>. This ends
                  when you switch profile or log out, or after 12 hours.
                </>
              ) : (
                "Press Together next to whoever is watching with you, and what you watch is saved to both."
              )}
            </p>
          )}
          <div className="row">
            {editing && (
              <button onClick={() => setView({ name: "edit", profile: null })}>
                Add a profile
              </button>
            )}
            <button onClick={logOut}>Log out</button>
            <button onClick={onClose}>Close</button>
          </div>
        </>
      ) : view.name === "limits" ? (
        limited && (
          <EditLimits
            library={library}
            profile={limited}
            back={() => setView({ name: "choose" })}
          />
        )
      ) : (
        <EditProfile
          key={view.profile?.id ?? "new"}
          library={library}
          profile={view.profile}
          isOnly={profiles.length === 1}
          unusedColor={
            PROFILE_COLORS.find((color) => !profiles.some((p) => p.color === color)) ??
            PROFILE_COLORS[0]
          }
          back={() => setView({ name: "choose" })}
          openLimits={(profileId) => setView({ name: "limits", profileId })}
        />
      )}
    </Dialog>
  );
}

const NOT_SAVED = "The profile could not be saved. Try again in a moment.";

function EditProfile({
  library,
  profile,
  isOnly,
  unusedColor,
  back,
  openLimits,
}: {
  library: Library;
  profile: NamedProfile | null;
  isOnly: boolean;
  unusedColor: string;
  back: () => void;
  openLimits: (profileId: string) => void;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  const [color, setColor] = useState(profile?.color ?? unusedColor);
  const [animal, setAnimal] = useState(profile?.animal ?? null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  function save(event: FormEvent) {
    event.preventDefault();
    if (saveName()) back();
  }

  /** Returns the ID of the profile, or null without a name. */
  function saveName(): string | null {
    if (!name.trim()) return null;
    const change = { name: name.trim(), color, animal };
    // Shown at once and sent when possible, so there is nothing to wait for.
    const { id, saved } = profile
      ? { id: profile.id, saved: changeProfile(library, profile.id, change) }
      : createProfile(library, change);
    saved.catch(reportFailure(NOT_SAVED));
    return id;
  }

  async function remove(gone: NamedProfile) {
    setDeleting(true);
    try {
      await deleteProfile({ ...library, profileId: gone.id });
      notify({ text: `Deleted the profile ${gone.name}` });
      back();
    } catch (error) {
      reportFailure("The profile could not be deleted completely. Try again later.")(error);
      setDeleting(false);
    }
  }

  if (confirming && profile) {
    return (
      <div>
        <h2>Delete {profile.name}?</h2>
        <p>
          This also deletes the favorites, wishlist, watched marks and history of this profile. It
          cannot be undone. Your videos stay as they are.
        </p>
        <div className="row">
          <button className="danger" disabled={deleting} onClick={() => void remove(profile)}>
            {deleting ? "Deleting…" : "Delete profile"}
          </button>
          <button autoFocus disabled={deleting} onClick={() => setConfirming(false)}>
            Keep it
          </button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={save}>
      <h2>{profile ? "Edit profile" : "Add a profile"}</h2>
      <label>
        Name
        <input
          autoFocus
          required
          dir="auto"
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <fieldset>
        <legend>Color</legend>
        {PROFILE_COLORS.map((option, index) => (
          <label key={option} className="color">
            <input
              type="radio"
              name="color"
              aria-label={`Color ${index + 1}`}
              checked={option === color}
              onChange={() => setColor(option)}
            />
            <span style={{ background: option }} />
          </label>
        ))}
      </fieldset>
      <fieldset className="animals">
        <legend>Icon</legend>
        {[null, ...Object.keys(ANIMALS)].map((option) => (
          <label key={option} className="color" title={option ? ANIMALS[option]!.name : "Letter"}>
            <input
              type="radio"
              name="animal"
              aria-label={option ? ANIMALS[option]!.name : "Letter"}
              checked={option === (animalOf(animal) ? animal : null)}
              onChange={() => setAnimal(option)}
            />
            <Avatar profile={{ name, color, animal: option }} />
          </label>
        ))}
      </fieldset>
      <p>
        Can see: {describeLimits(profile?.limits ?? null)}{" "}
        <button
          type="button"
          onClick={() => {
            const id = saveName();
            if (id) openLimits(id);
          }}
        >
          Change…
        </button>
      </p>
      <div className="row">
        <button className="primary">Save</button>
        <button type="button" onClick={back}>
          Cancel
        </button>
        {profile && !isOnly && (
          <button type="button" className="danger" onClick={() => setConfirming(true)}>
            Delete…
          </button>
        )}
      </div>
    </form>
  );
}
