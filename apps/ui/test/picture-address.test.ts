import { expect, test, vi } from "vitest";

const ALBUM = "0a1b2c3d-0000-4000-8000-000000000001";

async function addressesOn(platform: "windows" | "web") {
  vi.resetModules();
  vi.stubGlobal("__PLATFORM__", platform);
  vi.stubGlobal("__APP_VERSION__", "0.0.0");
  return import("../src/picture-address.ts");
}

test("the Windows app shows album covers from this PC, and other posters from their source", async () => {
  const { artAddress, posterAddress } = await addressesOn("windows");
  const kept = `http://cover.localhost/${ALBUM}`;
  expect(posterAddress(`album:${ALBUM}`, "medium")).toBe(kept);
  expect(posterAddress(`single:${ALBUM}`, "colors")).toBe(kept);
  expect(artAddress(`album:${ALBUM}`, "large")).toBe(kept);
  // The kept one has one size, and a full screen needs more.
  expect(posterAddress(`album:${ALBUM}`, "full")).toBe(
    `https://coverartarchive.org/release-group/${ALBUM}/front-1200`,
  );
  expect(posterAddress("/a.jpg", "medium")).toBe("https://image.tmdb.org/t/p/w342/a.jpg");
  expect(posterAddress("/a.jpg", "full")).toBe("https://image.tmdb.org/t/p/original/a.jpg");
  expect(posterAddress("album:unknown", "medium")).toBeNull();
  expect(posterAddress(null, "medium")).toBeNull();
});

test("the website shows album covers from the archive", async () => {
  const { posterAddress } = await addressesOn("web");
  expect(posterAddress(`album:${ALBUM}`, "medium")).toBe(
    `https://coverartarchive.org/release-group/${ALBUM}/front-500`,
  );
});
