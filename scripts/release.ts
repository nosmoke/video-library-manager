/**
 * Decides what a push releases, and publishes it. versions.json holds the three
 * version numbers; one whose tag does not exist yet is released.
 *
 *   node scripts/release.ts check     fails if the versions or notes are not in order
 *   node scripts/release.ts plan      writes what to release to GITHUB_OUTPUT
 *   node scripts/release.ts publish   tags the code and creates the GitHub releases
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { isMain } from "./lib.ts";

export interface Versions {
  windows: string;
  web: string;
  database: number;
}
export type Component = keyof Versions;
const COMPONENTS: Component[] = ["database", "web", "windows"];

/** A branch with this prefix rehearses a release without touching real tags or the website. */
export const TRIAL_BRANCH = "release-trial/";

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function tagFor(component: Component, versions: Versions, trial = false): string {
  const tag =
    component === "database"
      ? `database-v${versions.database}`
      : `${component}-v${versions[component]}`;
  return trial ? `trial-${tag}` : tag;
}

export const notesFor = (component: Component, versions: Versions): string =>
  `release-notes/${component}/${versions[component]}.md`;

const byNumber = new Intl.Collator("en", { numeric: true });

/** Everything that would make the versions unfit for a release. */
export function findProblems(
  versions: Versions,
  tags: string[],
  readNotes: (path: string) => string | null,
): string[] {
  return COMPONENTS.flatMap((component) => {
    const version = String(versions[component]);
    const valid = component === "database" ? /^[1-9]\d*$/.test(version) : VERSION.test(version);
    if (!valid) return [`${component}: "${version}" is not a valid version`];

    const problems: string[] = [];
    const notes = notesFor(component, versions);
    if (!readNotes(notes)?.trim()) problems.push(`${component}: ${notes} is missing or empty`);

    const prefix = `${component}-v`;
    const newest = tags
      .filter((tag) => tag.startsWith(prefix))
      .map((tag) => tag.slice(prefix.length))
      .toSorted(byNumber.compare)
      .at(-1);
    if (newest !== undefined && byNumber.compare(version, newest) < 0)
      problems.push(`${component}: ${version} is older than ${newest}, which is already released`);
    return problems;
  });
}

export function findReleases(versions: Versions, tags: string[], trial = false): Component[] {
  return COMPONENTS.filter((component) => !tags.includes(tagFor(component, versions, trial)));
}

const TITLES: Record<Component, string> = {
  windows: "Windows app",
  web: "Website",
  database: "Database format",
};

/** Arguments for `gh`, which creates the tag and the release together. */
export function releaseCommand(
  component: Component,
  versions: Versions,
  commit: string,
  files: string[],
  trial: boolean,
): string[] {
  return [
    "release",
    "create",
    tagFor(component, versions, trial),
    ...files,
    "--target",
    commit,
    "--title",
    `${trial ? "Trial: " : ""}${TITLES[component]} ${versions[component]}`,
    "--notes-file",
    notesFor(component, versions),
    // Only the Windows app has something to download, so it is the "latest" one.
    `--latest=${component === "windows" && !trial}`,
    ...(trial ? ["--prerelease"] : []),
  ];
}

function main(command: string | undefined): void {
  const versions = JSON.parse(readFileSync("versions.json", "utf8")) as Versions;
  const run = (file: string, args: string[]) => execFileSync(file, args, { encoding: "utf8" });
  const readNotes = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);
  const trial = (process.env.GITHUB_REF_NAME ?? "").startsWith(TRIAL_BRANCH);
  const tags = run("git", ["tag", "--list"]).split("\n").filter(Boolean);

  const problems = findProblems(versions, tags, readNotes);
  if (problems.length > 0) throw new Error(`Not ready to release:\n  ${problems.join("\n  ")}`);

  const releases = findReleases(versions, tags, trial);
  switch (command) {
    case "check":
      console.log(`Not released yet: ${releases.join(", ") || "nothing"}`);
      return;
    case "plan": {
      const output = [
        `trial=${trial}`,
        `any=${releases.length > 0}`,
        ...COMPONENTS.map((component) => `${component}=${releases.includes(component)}`),
      ].join("\n");
      console.log(output);
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${output}\n`);
      return;
    }
    case "publish": {
      const commit = process.env.GITHUB_SHA;
      if (!commit) throw new Error("GITHUB_SHA is not set");
      const installers = readdirSync("installer")
        .filter((name) => name.endsWith(".exe"))
        .map((name) => `installer/${name}`);
      if (releases.includes("windows") && installers.length !== 1)
        throw new Error(`Expected one installer, found ${installers.length}`);
      for (const component of releases) {
        const files = component === "windows" ? installers : [];
        console.log(run("gh", releaseCommand(component, versions, commit, files, trial)).trim());
      }
      return;
    }
    default:
      throw new Error("Use: release.ts check | plan | publish");
  }
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
