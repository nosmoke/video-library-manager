/**
 * Reads Firebase's web settings from the FIREBASE_WEB_CONFIG variable. Accepts
 * both JSON and the JavaScript snippet that the Firebase console offers to copy.
 */
import { isMain } from "./lib.ts";

const REQUIRED = ["apiKey", "authDomain", "projectId", "appId"] as const;
export type FirebaseConfig = Record<(typeof REQUIRED)[number], string>;

export function parseFirebaseConfig(text: string | undefined): FirebaseConfig | null {
  if (!text?.trim()) return null;
  const entries = REQUIRED.map((key) => {
    const value = new RegExp(`\\b${key}\\b["']?\\s*:\\s*["']([^"']+)["']`).exec(text)?.[1];
    if (!value) throw new Error(`FIREBASE_WEB_CONFIG has no ${key}`);
    return [key, value] as const;
  });
  return Object.fromEntries(entries) as FirebaseConfig;
}

/** `node scripts/firebase-config.ts` prints the project ID for deploying. */
if (isMain(import.meta.url)) {
  const config = parseFirebaseConfig(process.env.FIREBASE_WEB_CONFIG);
  if (!config) throw new Error("FIREBASE_WEB_CONFIG is empty");
  console.log(config.projectId);
}
