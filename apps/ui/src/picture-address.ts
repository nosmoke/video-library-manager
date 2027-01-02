/**
 * Where the interface gets a poster or a wide picture. The Windows app keeps album covers on this PC
 * and answers for them itself, in one size, which is not the full one; see apps/windows/src-tauri/src/covers.rs.
 */
import {
  artAddress as onlineArt,
  posterAddress as onlinePoster,
  releaseGroupOfCover,
} from "@vlm/core";
import { can } from "./platform.ts";

function keptCover(path: string | null): string | null {
  const releaseGroup = can("keep-covers") ? releaseGroupOfCover(path) : null;
  return releaseGroup && `http://cover.localhost/${releaseGroup}`;
}

export const posterAddress: typeof onlinePoster = (path, size) =>
  (size === "full" ? null : keptCover(path)) ?? onlinePoster(path, size);

export const artAddress: typeof onlineArt = (path, size) =>
  keptCover(path) ?? onlineArt(path, size);
