/** The artwork of one title, large enough to fill the window. */
import { useEffect, useState, type CSSProperties } from "react";
import { COLUMNS, LINES, bestPart, interest } from "./focus.ts";
import { OpenPicture } from "./full-picture.tsx";
import { readable, useColorsOf } from "./page-colors.ts";
import { artAddress, posterAddress } from "./picture-address.ts";
import { Poster, type Pictured } from "./poster.tsx";
import { useIsPhone } from "./shell.tsx";

export type WithArt = Pictured & { artPath: string | null };

/** The parts of a picture that a tall window can show, by its address. */
const columnsOf = new Map<string, number[] | null>();
const MAX_KNOWN = 400;

async function look(address: string): Promise<number[] | null> {
  const known = columnsOf.get(address);
  if (known !== undefined) return known;
  const image = await readable(address);
  const canvas = document.createElement("canvas");
  canvas.width = COLUMNS;
  canvas.height = LINES;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let columns: number[] | null = null;
  if (image && context) {
    context.drawImage(image, 0, 0, COLUMNS, LINES);
    columns = interest(context.getImageData(0, 0, COLUMNS, LINES).data, COLUMNS, LINES);
  }
  columnsOf.set(address, columns);
  if (columnsOf.size > MAX_KNOWN) columnsOf.delete(columnsOf.keys().next().value!);
  return columns;
}

const small = (path: string | null) => artAddress(path, "small");

/** A picture that is narrower than the window is wide would be blurred, but few need the largest. */
export const artSizes = (path: string) =>
  path.startsWith("/")
    ? {
        src: artAddress(path, "large")!,
        srcSet: `${artAddress(path, "medium")} 780w, ${artAddress(path, "large")} 1280w, ${artAddress(path, "original")} 2560w`,
        sizes: "max(100vw, 178vh)",
      }
    : { src: artAddress(path, "large")! };

/**
 * Whether a title is shown with its wide picture. A phone is so narrow that only a slice of one
 * would fit, often without a face, so there a title keeps its poster if it has one.
 */
export const showsArt = (item: WithArt, isPhone: boolean): boolean =>
  item.artPath !== null && !(isPhone && item.posterPath !== null);

/** Has the next pictures ready before they are needed. */
export function prepareArt(items: readonly (WithArt | undefined)[], isPhone: boolean): void {
  for (const item of items) {
    if (!item) continue;
    if (!showsArt(item, isPhone)) {
      const poster = posterAddress(item.posterPath, "large");
      if (poster) new Image().src = poster;
      continue;
    }
    if (!item.artPath) continue;
    const { src, srcSet, sizes } = { srcSet: "", sizes: "", ...artSizes(item.artPath) };
    Object.assign(new Image(), { sizes, srcset: srcSet, src });
    void look(small(item.artPath)!);
  }
}

/**
 * `isMain` for the one that becomes a poster on the way to another page. See zoom.ts. With `canOpen`,
 * pressing a wide picture shows all of it.
 */
export function Art({
  item,
  isMain = true,
  canOpen = false,
}: {
  item: WithArt;
  isMain?: boolean;
  canOpen?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const isPhone = useIsPhone();
  const path = showsArt(item, isPhone) && item.artPath !== failed ? item.artPath : null;
  return path ? (
    <>
      <WideArt
        key={path}
        path={path}
        mark={isMain ? item.key : undefined}
        onError={() => setFailed(path)}
      />
      {canOpen && (
        <OpenPicture
          name={item.name}
          first={artAddress(path, "medium")!}
          full={artAddress(path, "original")}
        />
      )}
    </>
  ) : (
    <PosterArt item={item} mark={isMain ? item.key : undefined} />
  );
}

function WideArt({
  path,
  mark,
  onError,
}: {
  path: string;
  mark: string | undefined;
  onError: () => void;
}) {
  const first = small(path)!;
  const [columns, setColumns] = useState(() => columnsOf.get(first) ?? null);
  useEffect(() => {
    let gone = false;
    void look(first).then((found) => gone || setColumns(found));
    return () => {
      gone = true;
    };
  }, [first]);
  const { innerWidth, innerHeight } = window;
  const part = columns ? bestPart(columns, innerWidth / (innerHeight * (16 / 9))) : 0.5;
  return (
    <span
      className="art"
      data-art={mark}
      style={{ "--part": `${Math.round(part * 100)}%` } as CSSProperties}
    >
      {/* A small one at once, and the real one over it when it is there. */}
      {path.startsWith("/") && <img src={first} crossOrigin="anonymous" alt="" />}
      <img {...artSizes(path)} alt="" decoding="async" onError={onError} />
    </span>
  );
}

/** Without a wide picture: the poster itself, on its own colors. */
function PosterArt({ item, mark }: { item: WithArt; mark: string | undefined }) {
  const colors = useColorsOf(item);
  const isPhone = useIsPhone();
  const tiny = posterAddress(item.posterPath, "colors");
  return (
    <span className="art plain" style={{ "--own-glow": colors?.glow } as CSSProperties}>
      {/* On a phone, blurred, so that the poster seems to go on to the edges. */}
      {isPhone && tiny && <img className="around" src={tiny} crossOrigin="anonymous" alt="" />}
      <span className="own-poster" data-art={mark}>
        <Poster item={item} large />
      </span>
    </span>
  );
}
