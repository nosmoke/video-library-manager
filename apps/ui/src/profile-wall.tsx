/** The wall of posters behind "Who is watching?", which changes with the profile in question. */
import type { ProfileItems } from "@vlm/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { services } from "./firebase.ts";
import { useWholeLibrary } from "./library-index.ts";
import { posterAddress } from "./picture-address.ts";
import { profilePosters } from "./profile-posters.ts";
import { followItems, type NamedProfile } from "./profiles.ts";
import { localDay, useWatching } from "./watching.ts";

const ROWS = 3;
const COLUMNS = 10;
const PLACES = ROWS * COLUMNS;
/** In place of those that do not load. */
const SPARE = 6;
/** With fewer, the same ones would be all over the wall. */
const LEAST = 4;
/** One slow poster should not hold up the others. */
const LONGEST_WAIT = 5000;
/** Passing over a profile on the way to another one should not cost a read. */
const REST = 200;

/**
 * The marks of the profile, and null while they load. Those of a profile that was looked at before are
 * still there. Like everywhere, a device that has them asks only for what is newer.
 */
function useMarksWhileChoosing(uid: string, profileId: string | null): ProfileItems | null {
  const [marks, setMarks] = useState<ReadonlyMap<string, ProfileItems>>(new Map());
  const followed = useRef(new Map<string, () => void>());
  useEffect(() => {
    const stops = followed.current;
    return () => {
      stops.forEach((stop) => stop());
      stops.clear();
    };
  }, []);
  useEffect(() => {
    const db = services?.db;
    if (!db || profileId === null || followed.current.has(profileId)) return;
    const timer = setTimeout(() => {
      const stop = followItems(
        { db, uid, profileId },
        (items) => setMarks((all) => new Map(all).set(profileId, items)),
        // Only the background is missing something.
        (error) => console.warn("The posters of a profile could not be chosen", error),
      );
      followed.current.set(profileId, stop);
    }, REST);
    return () => clearTimeout(timer);
  }, [uid, profileId]);
  return (profileId !== null && marks.get(profileId)) || null;
}

/** The address again once the picture is there, or null when it does not come. */
function loaded(address: string): Promise<string | null> {
  const image = new Image();
  image.src = address;
  return Promise.race([
    image.decode().then(
      () => address,
      () => null,
    ),
    new Promise<null>((resolve) => setTimeout(resolve, LONGEST_WAIT, null)),
  ]);
}

interface Wall {
  id: number;
  /** From the right, where they are largest, and from the top. Empty for the drawn wall. */
  posters: string[];
}

export function ProfileWall({ uid, profile }: { uid: string; profile: NamedProfile | null }) {
  const library = useWholeLibrary();
  const { whole } = useWatching();
  const marks = useMarksWhileChoosing(uid, profile?.id ?? null);
  // As text, because each change to the library or the marks makes a new list. Null while it loads.
  const wanted = useMemo(() => {
    if (!profile || !marks || !library.ready) return null;
    const items = profilePosters(library, whole, profile, marks, PLACES + SPARE, localDay());
    return items.flatMap(({ posterPath }) => posterAddress(posterPath, "medium") ?? []).join(" ");
  }, [library, whole, profile, marks]);

  /** The last one covers the one before it, once it has faded in. */
  const [walls, setWalls] = useState<Wall[]>([]);
  useEffect(() => {
    if (wanted === null) return;
    let gone = false;
    void Promise.all(wanted.split(" ").filter(Boolean).map(loaded)).then((all) => {
      if (gone) return;
      const found = all.filter((address) => address !== null).slice(0, PLACES);
      const posters = found.length < LEAST ? [] : found;
      setWalls((before) => {
        const last = before.at(-1);
        // Without any, the page has the drawn wall already.
        if ((last?.posters ?? []).join(" ") === posters.join(" ")) return before;
        return [...before.slice(-1), { id: (last?.id ?? 0) + 1, posters }];
      });
    });
    return () => {
      gone = true;
    };
  }, [wanted]);

  return (
    <div className="profile-walls" aria-hidden="true">
      {walls.map(({ id, posters }) => (
        <div key={id} className={posters.length > 0 ? "profile-wall" : "profile-wall drawn"}>
          {posters.length > 0 && (
            <div className="hung">
              <div>
                {Array.from({ length: PLACES }, (_, place) => (
                  <img key={place} src={posters[place % posters.length]} alt="" />
                ))}
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
