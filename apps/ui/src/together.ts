/**
 * Who is watching together with the current profile on this device. What is watched is then saved
 * to all of them. It ends by itself, because whoever forgets to turn it off would fill the history
 * of someone who is not there.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { NamedProfile } from "./profiles.ts";

export const TOGETHER_MS = 12 * 60 * 60_000;

interface Together {
  /** The profile that chose them. Another one starts alone. */
  profileId: string;
  partners: string[];
  until: number;
}

const keyOf = (uid: string) => `vlm.together.${uid}`;

function read(uid: string): Together | null {
  try {
    const saved = JSON.parse(localStorage.getItem(keyOf(uid)) ?? "null") as Together | null;
    return typeof saved?.profileId === "string" &&
      typeof saved.until === "number" &&
      Array.isArray(saved.partners)
      ? saved
      : null;
  } catch {
    return null;
  }
}

const NOBODY: NamedProfile[] = [];
/** A timer for all 12 hours would stand still while the PC sleeps. */
const CHECK_MS = 60_000;

/** The profiles that watch together with this one, and how to change them. */
export function useTogether(
  uid: string | null,
  profileId: string | null,
  profiles: readonly NamedProfile[],
): {
  partners: NamedProfile[];
  /** For the current profile, or for the one that is about to be chosen. */
  setPartners: (ids: readonly string[], ownerId?: string) => void;
} {
  const [changed, setChanged] = useState<{ uid: string; to: Together | null } | null>(null);
  const kept = useMemo(() => (uid === null ? null : read(uid)), [uid]);
  const saved = changed && changed.uid === uid ? changed.to : kept;
  const [now, setNow] = useState(Date.now);
  const until = saved?.until ?? null;
  useEffect(() => {
    if (until === null) return;
    const timer = setInterval(() => {
      if (Date.now() >= until) setNow(Date.now());
    }, CHECK_MS);
    return () => clearInterval(timer);
  }, [until]);

  const isOn = saved !== null && saved.profileId === profileId && now < saved.until;
  const partners = useMemo(() => {
    if (!isOn) return NOBODY;
    // Someone may have been deleted since.
    return profiles.filter(({ id }) => id !== profileId && saved.partners.includes(id));
  }, [isOn, saved, profiles, profileId]);

  const setPartners = useCallback(
    (ids: readonly string[], ownerId = profileId) => {
      if (uid === null) return;
      const to: Together | null =
        ownerId === null || ids.length === 0
          ? null
          : { profileId: ownerId, partners: [...ids], until: Date.now() + TOGETHER_MS };
      if (to) localStorage.setItem(keyOf(uid), JSON.stringify(to));
      else localStorage.removeItem(keyOf(uid));
      setNow(Date.now());
      setChanged({ uid, to });
    },
    [uid, profileId],
  );
  return { partners, setPartners };
}
