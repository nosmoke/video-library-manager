/** The same files that become the notes of the GitHub releases. */
const files = import.meta.glob<string>("../../../release-notes/*/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export type Component = "windows" | "web" | "database";
export interface ReleaseNote {
  version: string;
  lines: { bullet: boolean; text: string }[];
}

/** Notes are plain paragraphs and "- " bullets; a wrapped line joins the previous one. */
export function parseNote(markdown: string): ReleaseNote["lines"] {
  const lines: ReleaseNote["lines"] = [];
  let startNew = true;
  for (const raw of markdown.split(/\r?\n/)) {
    const text = raw.trim();
    const last = lines.at(-1);
    if (text === "") startNew = true;
    else if (text.startsWith("- ")) {
      lines.push({ bullet: true, text: text.slice(2) });
      startNew = false;
    } else if (startNew || !last) {
      lines.push({ bullet: false, text });
      startNew = false;
    } else last.text += ` ${text}`;
  }
  return lines;
}

const newestFirst = new Intl.Collator("en", { numeric: true });

export function releaseNotes(component: Component): ReleaseNote[] {
  return Object.entries(files)
    .flatMap(([path, markdown]) => {
      const match = /\/([^/]+)\/([^/]+)\.md$/.exec(path);
      return match?.[1] === component && match[2]
        ? [{ version: match[2], lines: parseNote(markdown) }]
        : [];
    })
    .toSorted((a, b) => newestFirst.compare(b.version, a.version));
}
