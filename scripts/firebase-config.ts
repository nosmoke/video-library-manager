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
  const config = Object.fromEntries(entries) as FirebaseConfig;
  // The Firebase console can show the key as "AIza••••", and copies it that way.
  if (!/^[\w-]+$/.test(config.apiKey))
    throw new Error("The apiKey in FIREBASE_WEB_CONFIG is hidden or damaged; copy the full key");
  return config;
}

/** Asks Google whether the key works, so that a release cannot go out with a wrong one. */
export async function checkOnline(
  { apiKey }: FirebaseConfig,
  request: typeof fetch = fetch,
): Promise<void> {
  const url = `https://identitytoolkit.googleapis.com/v1/projects?key=${encodeURIComponent(apiKey)}`;
  const response = await request(url);
  if (!response.ok) {
    const { error } = (await response.json()) as { error?: { message?: string } };
    throw new Error(`Google refused FIREBASE_WEB_CONFIG: ${error?.message ?? response.status}`);
  }
}

/**
 *   node scripts/firebase-config.ts           prints the project ID for deploying
 *   node scripts/firebase-config.ts check     fails unless Google accepts the settings
 */
if (isMain(import.meta.url)) {
  const config = parseFirebaseConfig(process.env.FIREBASE_WEB_CONFIG);
  if (!config) throw new Error("The secret FIREBASE_WEB_CONFIG is missing");
  if (process.argv[2] === "check") await checkOnline(config);
  else console.log(config.projectId);
}
