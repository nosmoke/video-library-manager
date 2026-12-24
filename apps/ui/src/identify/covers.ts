/** Which album covers there are. Only the archive knows, so each is loaded once to find out. */
import { LookupError, coverPath, posterAddress, remembering, type Cover } from "@vlm/core";

/** One that is certainly there, to tell a missing cover from an archive that is out of reach. */
const KNOWN = "f32fab67-77dd-3937-addc-9062e28e4c37";
const PATIENCE = 30_000;
/** How long it is left alone after it could not be reached, or every song would wait for it. */
const PAUSE = 60 * 60_000;

/** The servers behind the archive may not let an app read their answers, but an image shows whether it loads. */
function loads(address: string): Promise<boolean> {
  const image = new Image();
  image.src = address;
  return Promise.race([
    image.decode().then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((done) => setTimeout(done, PATIENCE, false)),
  ]);
}

/** Songs of one album share its cover, so the answers are remembered. */
export function coverFinder(isThere = loads) {
  const once = remembering();
  let pausedUntil = 0;
  const addressOf = (releaseGroup: string) =>
    posterAddress(coverPath({ of: "album", releaseGroup }), "medium")!;
  const exists = ({ releaseGroup }: Cover) =>
    once(releaseGroup, async () => {
      const away = () => new LookupError("offline", "The Cover Art Archive could not be reached.");
      if (Date.now() < pausedUntil) throw away();
      if (await isThere(addressOf(releaseGroup))) return true;
      // With the time in it, the browser cannot answer from what it has kept.
      if (await isThere(`${addressOf(KNOWN)}?${Date.now()}`)) return false;
      pausedUntil = Date.now() + PAUSE;
      throw away();
    });
  /** The first of these that has a picture. */
  return async (covers: Cover[]): Promise<Cover | null> => {
    for (const cover of covers) if (await exists(cover)) return cover;
    return null;
  };
}

export const findCover = coverFinder();
