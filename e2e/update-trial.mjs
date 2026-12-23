// Temporary: installs the app as 0.0.9 and lets it update itself from GitHub.
import { chromium } from "@playwright/test";
import { spawn, execSync } from "node:child_process";
const app = process.env.VLM_WINDOWS_APP;
const ps = (c) => execSync(`powershell -NoProfile -Command "${c}"`).toString().trim();
const version = () => ps(`(Get-Item '${app}').VersionInfo.ProductVersion`);
const pids = () => ps(`(Get-Process video-library-manager -ErrorAction SilentlyContinue).Id`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
console.log("before:", version());
const first = spawn(app, { stdio: "inherit" });
let page;
for (let i = 0; i < 30 && !page; i++) {
  await wait(1000);
  try {
    page = (await chromium.connectOverCDP("http://127.0.0.1:9222")).contexts()[0].pages()[0];
  } catch {}
}
await page.getByRole("link", { name: "About" }).click();
await page
  .locator(".about-update")
  .getByRole("button", { name: /^Install/ })
  .waitFor({ timeout: 40000 })
  .catch(() => {});
console.log("shows:", await page.locator(".about-update").innerText());
await page.locator(".about-update").getByRole("button").click();
for (let i = 0; i < 60; i++) {
  await wait(2000);
  let v = "";
  try {
    v = version();
  } catch {}
  const p = pids();
  if (i % 5 === 0) console.log(i, "version", v, "processes", p);
  if (v && !v.startsWith("0.0.9") && p && p !== String(first.pid)) {
    console.log("after:", v, "running as", p, "was", first.pid);
    process.exit(0);
  }
}
process.exit(1);
