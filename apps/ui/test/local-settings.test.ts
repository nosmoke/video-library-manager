// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
const load = () => import("../src/local-settings.ts");

test("features change their own settings and keep the others", async () => {
  const { updateLocalSettings } = await load();
  updateLocalSettings({ player: { preset: "vlc", path: "C:\\vlc.exe", arguments: [] } });
  updateLocalSettings((now) => ({ rootLocations: { ...now.rootLocations, r: "D:\\Videos" } }));

  vi.resetModules();
  const { getLocalSettings } = await load();
  expect(getLocalSettings()).toMatchObject({
    player: { preset: "vlc" },
    rootLocations: { r: "D:\\Videos" },
  });
});

test("damaged settings start again with the same device ID", async () => {
  localStorage.setItem("vlm.deviceId", "d");
  localStorage.setItem("vlm.localSettings", "{");
  const { getLocalSettings } = await load();
  expect(getLocalSettings()).toMatchObject({ deviceId: "d", rootLocations: {} });
});
