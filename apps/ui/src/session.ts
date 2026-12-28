import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { useCallback, useEffect, useState } from "react";
import { deviceId } from "./device.ts";
import { stopEditing } from "./editing.ts";
import { services, signIn } from "./firebase.ts";
import { connect, registerDevice, type Connection } from "./library.ts";
import { startUsageMeter } from "./usage-meter.ts";
import { appVersion, native, platform } from "./platform.ts";
import { leaveProfile } from "./profile-choice.ts";

export type Session =
  | { state: "not-configured" }
  | { state: "loading" }
  | { state: "signed-out"; busy: boolean; error: string | null }
  | (Connection & { user: User });

export function describeSignInError(error: unknown): string | null {
  const text =
    error instanceof Error && "code" in error
      ? String(error.code)
      : error instanceof Error
        ? error.message
        : String(error);
  // Closing the window, or starting again, is a choice and not a problem.
  if (/popup-closed-by-user|cancelled-popup-request|sign-in cancelled/.test(text)) return null;
  if (text.includes("popup-blocked"))
    return "Your browser blocked the sign-in window. Allow pop-ups for this site and try again.";
  if (text.includes("network-request-failed"))
    return "Google could not be reached. Check your internet connection and try again.";
  if (text.includes("user-mismatch")) return "Use the account that owns this library.";
  return `Sign-in did not work: ${text}`;
}

async function thisDevice() {
  const name =
    platform === "windows"
      ? await native.computerName()
      : `Browser on ${/Android|iPhone|iPad|Windows|Mac|Linux/.exec(navigator.userAgent)?.[0] ?? "unknown device"}`;
  return { id: deviceId(), name, platform, appVersion };
}

export function useSession() {
  const [session, setSession] = useState<Session>(
    services ? { state: "loading" } : { state: "not-configured" },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!services) return;
    const { auth, db } = services;
    let latest = 0;
    const stop = onAuthStateChanged(auth, async (user) => {
      const mine = ++latest;
      if (!user) {
        leaveProfile();
        setSession({ state: "signed-out", busy: false, error: null });
        return;
      }
      setSession({ state: "loading" });
      const connection = await connect(db, user.uid);
      if (mine !== latest) return; // the account changed while connecting
      setSession({ ...connection, user });
      if (connection.state === "ready") {
        startUsageMeter(db, user.uid);
        // Only informative, so a failure must not disturb the person.
        thisDevice()
          .then((device) => registerDevice(db, user.uid, device))
          .catch((error: unknown) => console.warn("Could not record this device", error));
      }
    });
    return () => {
      latest = -1;
      stop();
    };
    // `attempt` starts the connection again.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [attempt]);

  const startSignIn = useCallback(async () => {
    if (!services) return;
    setSession({ state: "signed-out", busy: true, error: null });
    try {
      await signIn(services.auth);
    } catch (error) {
      setSession({ state: "signed-out", busy: false, error: describeSignInError(error) });
    }
  }, []);

  const leave = useCallback(async () => {
    stopEditing();
    if (services) await signOut(services.auth);
  }, []);

  const retry = useCallback(() => {
    setSession({ state: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { session, signIn: startSignIn, signOut: leave, retry };
}
