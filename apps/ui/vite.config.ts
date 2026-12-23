import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { parseFirebaseConfig } from "../../scripts/firebase-config.ts";

const versions = JSON.parse(
  readFileSync(new URL("../../versions.json", import.meta.url), "utf8"),
) as { web: string; windows: string };

/** One interface, built twice: `--mode web` and `--mode windows`. */
export default defineConfig(({ mode }) => {
  const platform = mode === "windows" ? "windows" : "web";
  const emulators = process.env.VLM_EMULATORS === "1";
  const config = emulators
    ? { apiKey: "demo", authDomain: "localhost", projectId: "demo-vlm", appId: "demo" }
    : parseFirebaseConfig(process.env.FIREBASE_WEB_CONFIG);

  return {
    root: import.meta.dirname,
    plugins: [
      react(),
      // An open website reads this to notice that a newer one was published.
      platform === "web" && {
        name: "version-file",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "version.json",
            source: JSON.stringify({ version: versions.web }),
          });
        },
      },
    ],
    define: {
      __PLATFORM__: JSON.stringify(platform),
      __APP_VERSION__: JSON.stringify(versions[platform]),
      __FIREBASE_CONFIG__: JSON.stringify(config),
      __EMULATORS__: JSON.stringify(emulators),
    },
    build: {
      outDir: `dist/${platform}`,
      emptyOutDir: true,
      chunkSizeWarningLimit: 1000,
      rolldownOptions: {
        // Libraries change rarely, so browsers keep them when a new version comes out.
        output: { codeSplitting: { groups: [{ name: "vendor", test: /node_modules/ }] } },
      },
    },
    server: { port: 5173, strictPort: true, fs: { allow: ["../.."] } },
    preview: { port: 5173, strictPort: true },
  };
});
