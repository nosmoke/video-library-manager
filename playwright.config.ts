import { defineConfig, devices } from "@playwright/test";

const WINDOWS = ["windows.spec.ts", "player.spec.ts", "windows-play.spec.ts"];

/**
 * `desktop` and `phone` test the website against the Firebase emulators.
 * `scan` does the same with the Windows app's interface, on real folders but with
 * a stand-in for the native part; see e2e/scan.spec.ts and
 * several-pcs.spec.ts.
 * `windows` starts the built Windows app itself; see e2e/windows-app.ts.
 */
export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  // The tests share one database.
  workers: 1,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: "http://127.0.0.1:5173",
    trace: "retain-on-failure",
    // Moving posters only cost time here. front-row.spec.ts has a test with them.
    contextOptions: { reducedMotion: "reduce" },
  },
  projects: [
    {
      name: "desktop",
      testMatch:
        /(website|choose-profile|about|browsing|categories|episode-search|front-row|long-names|film-series|releases|ignored|watching|statistics|suggestions|limits|correct|review|poster-review|duplicates|theme|web-series|shorts-between-seasons|concerts|musicals|music-files|discs-collection|editing|pick|backup|omdb|purchases|trailers|full-picture|rewatching)\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "phone",
      testMatch:
        /(website|choose-profile|about|browsing|categories|episode-search|front-row|long-names|film-series|releases|ignored|watching|statistics|suggestions|limits|correct|review|poster-review|duplicates|theme|web-series|shorts-between-seasons|concerts|musicals|music-files|discs-collection|editing|pick|backup|omdb|purchases|trailers|full-picture|rewatching)\.spec\.ts/,
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "scan",
      testMatch: [
        "scan.spec.ts",
        "first-run.spec.ts",
        "identify.spec.ts",
        "several-pcs.spec.ts",
        "dvd-profiler.spec.ts",
        "forgotten-pin.spec.ts",
        "resume.spec.ts",
        "rewatching.spec.ts",
        "arrows.spec.ts",
        "show-in-folder.spec.ts",
        "full-screen.spec.ts",
        "purchases-full-screen.spec.ts",
        "screen-saver.spec.ts",
      ],
      use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:5174" },
    },
    { name: "windows", testMatch: WINDOWS },
  ],
  ...(process.env.VLM_WINDOWS_APP
    ? {}
    : {
        webServer: [
          { mode: "web", port: 5173 },
          { mode: "windows", port: 5174 },
        ].map(({ mode, port }) => ({
          command:
            "npx vite preview apps/ui --config apps/ui/vite.config.ts --host 127.0.0.1 " +
            `--mode ${mode} --port ${port}`,
          url: `http://127.0.0.1:${port}`,
        })),
      }),
});
