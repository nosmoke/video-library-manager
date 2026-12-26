import type { ProfileItems } from "@vlm/core";
import { useEffect, useMemo, useState } from "react";
import { reportFailure } from "./notices.tsx";
import { followItems } from "./profiles.ts";
import type { Firestore } from "./metered.ts";

/** The marks of other profiles, in the order of `ids`. Null until all are loaded. */
export function useMarksOf(
  db: Firestore | null | undefined,
  uid: string | null | undefined,
  ids: readonly string[],
): ProfileItems[] | null {
  const [marks, setMarks] = useState<ReadonlyMap<string, ProfileItems>>(new Map());
  const list = ids.join(" ");
  useEffect(() => {
    if (!db || !uid || !list) return;
    const stops = list
      .split(" ")
      .map((profileId) =>
        followItems(
          { db, uid, profileId },
          (items) => setMarks((all) => new Map(all).set(profileId, items)),
          reportFailure("What the others have watched could not be loaded. Try again in a moment."),
        ),
      );
    return () => {
      stops.forEach((stop) => stop());
      // Nobody follows these any more, so they would be out of date the next time.
      setMarks(new Map());
    };
  }, [db, uid, list]);
  return useMemo(() => {
    const found = ids.flatMap((id) => marks.get(id) ?? []);
    return found.length === ids.length ? found : null;
  }, [ids, marks]);
}
