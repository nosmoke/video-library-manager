import { defineConfig, devices } from "@playwright/test";

const WINDOWS = ["windows.spec.ts", "player.spec.ts", "windows-play.spec.ts"];

/**
 * `desktop` and `phone` test the website against the Firebase emulators.
 * `windows` starts the built Windows app itself; see e2e/windows-app.ts.
 */
export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  // The tests share one database.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: "http://127.0.0.1:5173", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", testIgnore: WINDOWS, use: { ...devices["Desktop Chrome"] } },
    { name: "phone", testIgnore: WINDOWS, use: { ...devices["Pixel 7"] } },
    { name: "windows", testMatch: WINDOWS },
  ],
  ...(process.env.VLM_WINDOWS_APP
    ? {}
    : {
        webServer: {
          command:
            "npx vite preview apps/ui --config apps/ui/vite.config.ts --mode web --host 127.0.0.1",
          url: "http://127.0.0.1:5173",
        },
      }),
});
