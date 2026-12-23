/**
 * Writes firebase/build/firestore.rules with the allowed address filled in.
 * The address comes from the ALLOWED_EMAIL environment variable.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isMain } from "./lib.ts";

const PLACEHOLDER = "__ALLOWED_EMAIL__";

export function renderRules(template: string, address: string | undefined): string {
  const email = (address ?? "").trim().toLowerCase();
  // Quotes and backslashes would end the string inside the rules.
  if (!/^[^\s'"\\@]+@[^\s'"\\@]+\.[^\s'"\\@]+$/.test(email))
    throw new Error("ALLOWED_EMAIL must hold exactly one email address");
  if (template.split(PLACEHOLDER).length !== 2)
    throw new Error(`The rules must contain ${PLACEHOLDER} exactly once`);
  return template.replace(PLACEHOLDER, () => email);
}

if (isMain(import.meta.url)) {
  const rules = renderRules(
    readFileSync("firebase/firestore.rules", "utf8"),
    process.env.ALLOWED_EMAIL,
  );
  mkdirSync("firebase/build", { recursive: true });
  writeFileSync("firebase/build/firestore.rules", rules);
}
