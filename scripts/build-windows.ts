/**
 * Builds the Windows app with the version from versions.json. Extra arguments
 * go to `tauri build`, for example `--debug` or `--no-bundle`.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { windows } = JSON.parse(readFileSync("versions.json", "utf8")) as { windows: string };

function run(command: string, args: string[], cwd?: string): void {
  const result = spawnSync(process.execPath, [command, ...args], { cwd, stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("node_modules/vite/bin/vite.js", [
  "build",
  "apps/ui",
  "--config",
  "apps/ui/vite.config.ts",
  "--mode",
  "windows",
]);
run(
  "../../node_modules/@tauri-apps/cli/tauri.js",
  ["build", "--config", JSON.stringify({ version: windows }), ...process.argv.slice(2)],
  "apps/windows",
);
