/** Finds pictures for titles without a poster, on the web and in the videos. */
import {
  chooseMoments,
  isUsableShape,
  readWikipediaPicture,
  showsName,
  toLocalPath,
  wikipediaPicture,
  type FileEntry,
  type NewPicture,
  type TitleEntry,
} from "@vlm/core";
import { getLocalSettings } from "../local-settings.ts";
import { native } from "../platform.ts";

function locationOf(file: FileEntry): string {
  const location = getLocalSettings().rootLocations[file.rootId];
  if (!location) throw new Error("This folder is not on this PC");
  return location;
}

/** Whether this PC can open the video now. */
export async function isReachable(file: FileEntry): Promise<boolean> {
  try {
    const [size = null] = await native.videoSizes(locationOf(file), [file.path]);
    return size !== null;
  } catch {
    return false;
  }
}

/** An article in Wikipedia does not name its poster, but Wikipedia tells when asked. */
async function pictureAddress(page: string): Promise<string | null> {
  const question = wikipediaPicture(page);
  if (!question) return page;
  try {
    return readWikipediaPicture(await (await fetch(question)).json());
  } catch {
    return null;
  }
}

export async function findOnWeb(pages: string[], title: TitleEntry): Promise<NewPicture[]> {
  const pageOf = new Map<string, string>();
  for (const page of pages) {
    const address = await pictureAddress(page);
    if (address) pageOf.set(address, page);
  }
  if (pageOf.size === 0) return [];
  const found = await native.webPictures([...pageOf.keys()]);
  return found.filter(isUsableShape).map(({ page, width, height, image, lines }) => ({
    from: "web",
    page: pageOf.get(page) ?? page,
    seconds: null,
    width,
    height,
    jpegBase64: image,
    showsName: showsName(lines, title),
  }));
}

/** Moments that show the title, the picture that Windows shows for the video, and another one. */
export async function findInVideo(file: FileEntry, title: TitleEntry): Promise<NewPicture[]> {
  const path = toLocalPath(locationOf(file), file.path);
  const moments = chooseMoments(await native.readFrames(path), title);
  const pictures =
    moments.length === 0
      ? []
      : await native.picturesAt(
          path,
          moments.map(({ seconds }) => seconds),
        );
  const found = pictures.map(({ width, height, image }, i): NewPicture => ({
    ...moments[i]!,
    page: null,
    width,
    height,
    jpegBase64: image,
  }));
  const still = await native.stillImage(path);
  if (!still) return found;
  const usual: NewPicture = {
    from: "video",
    page: null,
    seconds: null,
    width: still.width,
    height: still.height,
    jpegBase64: still.image,
    showsName: false,
  };
  const [another] = found.filter(({ from }) => from === "video");
  return [...found.filter(({ from }) => from === "title"), usual, ...(another ? [another] : [])];
}
