/** How good the picture of a video is, in words. */
import type { Hdr } from "./format.ts";

/**
 * What the height says about the quality. Wide movies are cut at the top and
 * bottom, so 1920 × 800 is still 1080p.
 */
export function quality(height: number | null): string | null {
  if (height === null || height === 0) return null;
  if (height > 1500) return "4K";
  if (height > 1100) return "1440p";
  if (height > 730) return "1080p";
  if (height > 500 && height !== 540 && height !== 576) return "720p";
  return "SD";
}

export const HDR_NAMES: Record<Hdr, string> = { hdr: "HDR", "dolby-vision": "Dolby Vision" };

/** "4K HDR", "1080p", or null when nothing is known. */
export const describeQuality = ({
  height,
  hdr,
}: {
  height: number | null;
  hdr: Hdr | null;
}): string | null => [quality(height), hdr && HDR_NAMES[hdr]].filter(Boolean).join(" ") || null;
