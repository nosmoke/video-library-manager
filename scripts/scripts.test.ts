import { expect, test } from "vitest";
import { checkOnline, parseFirebaseConfig } from "./firebase-config.ts";
import { findProblems, findReleases, releaseCommand, tagFor } from "./release.ts";

const versions = { windows: "0.10.0", web: "0.9.1", database: 2 };
const notes = () => "Something new.";

test("a version without a tag is released, once", () => {
  expect(findReleases(versions, [])).toEqual(["database", "web", "windows"]);
  expect(findReleases(versions, ["web-v0.9.1", "database-v2"])).toEqual(["windows"]);
  expect(findReleases(versions, ["web-v0.9.1", "database-v2", "windows-v0.10.0"])).toEqual([]);
});

test("a trial uses its own tags", () => {
  expect(tagFor("windows", versions, true)).toBe("trial-windows-v0.10.0");
  expect(findReleases(versions, ["windows-v0.10.0"], true)).toContain("windows");
  const command = releaseCommand("windows", versions, "abc", ["a.exe"], true);
  expect(command).toContain("--prerelease");
  expect(command).toContain("--latest=false");
});

test("versions compare by number, not by text", () => {
  expect(findProblems(versions, ["windows-v0.9.0", "database-v1"], notes)).toEqual([]);
  expect(findProblems(versions, ["windows-v0.11.0"], notes)).toEqual([
    "windows: 0.10.0 is older than 0.11.0, which is already released",
  ]);
  expect(findProblems(versions, ["trial-windows-v9.0.0"], notes)).toEqual([]);
});

test("a release needs notes and a valid number", () => {
  expect(findProblems(versions, [], () => " \n")).toHaveLength(3);
  expect(findProblems(versions, [], (path) => (path.includes("/web/") ? null : "x"))).toEqual([
    "web: release-notes/web/0.9.1.md is missing or empty",
  ]);
  expect(findProblems({ ...versions, windows: "v1.0" }, [], notes)).toEqual([
    'windows: "v1.0" is not a valid version',
  ]);
});

test("Firebase settings are read from JSON and from the console's snippet", () => {
  const expected = { apiKey: "k", authDomain: "p.firebaseapp.com", projectId: "p", appId: "1:2" };
  expect(parseFirebaseConfig(JSON.stringify(expected))).toEqual(expected);
  expect(
    parseFirebaseConfig(`// Your web app's Firebase configuration
      const firebaseConfig = {
        apiKey: "k",
        authDomain: "p.firebaseapp.com",
        projectId: 'p',
        storageBucket: "p.appspot.com",
        appId: "1:2"
      };`),
  ).toEqual(expected);
  expect(parseFirebaseConfig("")).toBeNull();
  expect(() => parseFirebaseConfig("{}")).toThrow("no apiKey");
});
  expect(() => parseFirebaseConfig(hidden)).toThrow("copy the full key");
});

// 0.1.0 was published with the dots that the Firebase console shows instead of the key, so nobody
// could sign in.
test("a key copied while it was hidden stops the build", () => {
  for (const apiKey of [`AIzaSyA9${"•".repeat(31)}`, "AIzaSyA9...", "AIzaSyA9*******"]) {
    const snippet = `const firebaseConfig = {
      apiKey: "${apiKey}",
      authDomain: "p.firebaseapp.com",
      projectId: "p",
      appId: "1:2"
    };`;
    expect(() => parseFirebaseConfig(snippet)).toThrow("copy the full key");
  }
});

test("a complete key that Google refuses stops the release", async () => {
  const config = { apiKey: "AIza-wrong", authDomain: "a", projectId: "p", appId: "1:2" };
  const asked: string[] = [];
  const answer = (status: number, body: object) => async (url: string | URL | Request) => {
    asked.push(String(url));
    return Response.json(body, { status });
  };
  await expect(
    checkOnline(config, answer(400, { error: { message: "API key not valid." } })),
  ).rejects.toThrow("API key not valid.");
  await expect(checkOnline(config, answer(200, { projectId: "1" }))).resolves.toBeUndefined();
  expect(asked[0]).toContain("key=AIza-wrong");
});
