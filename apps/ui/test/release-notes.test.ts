import { expect, test } from "vitest";
import versions from "../../../versions.json" with { type: "json" };
import { parseNote, releaseNotes } from "../src/release-notes.ts";

test("every component shows the notes of its current version", () => {
  for (const component of ["windows", "web", "database"] as const) {
    const note = releaseNotes(component).find((n) => n.version === String(versions[component]));
    expect(note?.lines.length).toBeGreaterThan(0);
  }
});

test("wrapped lines are joined, and bullets are kept", () => {
  expect(parseNote("One\ntwo.\n\n- a\n  b\n- c\n\nEnd.\r\n")).toEqual([
    { bullet: false, text: "One two." },
    { bullet: true, text: "a b" },
    { bullet: true, text: "c" },
    { bullet: false, text: "End." },
  ]);
});
