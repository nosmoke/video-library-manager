/**
 * Draws every icon of both apps, and the banner of the README, from the shapes in `brand/`.
 * Run it with `node scripts/render-icons.ts` after changing one of those, and commit the result.
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const WEB = "apps/ui/public";
const WINDOWS = "apps/windows/src-tauri/icons";
const drawing = (name: string) => readFileSync(`brand/${name}.svg`, "utf8");

const icon = drawing("icon");
/** Without its round corners, because a phone cuts the icon into a shape of its own. */
const square = icon.replace(/ rx="215"/, "");
/** Android may cut off all but the middle 80%. */
const maskable = square.replace(
  '<g id="mark">',
  '<g id="mark" transform="translate(512 512) scale(0.8) translate(-512 -512)">',
);
for (const [name, changed] of Object.entries({ square, maskable }))
  if (changed === icon || (changed === square && name === "maskable"))
    throw new Error(`brand/icon.svg no longer has what the ${name} icon changes`);

/** The whole picture is unreadable in the smallest sizes, so these have drawings of their own. */
const forSize = (size: number) =>
  size <= 24 ? drawing("icon-16") : size <= 32 ? drawing("icon-32") : icon;

// CHROMIUM is the path of another Chromium, where Playwright has not downloaded its own.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const page = await browser.newPage();

async function draw(svg: string, size: number) {
  const { png, pixels } = await page.evaluate(
    async ([source, side]) => {
      const image = new Image(side, side);
      image.src = `data:image/svg+xml,${encodeURIComponent(source)}`;
      await image.decode();
      const canvas = new OffscreenCanvas(side, side);
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0, side, side);
      return {
        png: [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())],
        pixels: [...context.getImageData(0, 0, side, side).data],
      };
    },
    [svg, size] as const,
  );
  return { size, png: Buffer.from(png), pixels };
}

/** The old format inside an .ico, which the installer needs for all but the largest size. */
function bitmap({ size, pixels }: { size: number; pixels: number[] }): Buffer {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // with the mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const colors = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [red, green, blue, alpha] = pixels.slice((y * size + x) * 4);
      colors.set([blue!, green!, red!, alpha!], ((size - 1 - y) * size + x) * 4);
    }
  const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
  return Buffer.concat([header, colors, mask]);
}

async function writeIco(path: string, sizes: number[]) {
  const images = [];
  for (const size of sizes) {
    const drawn = await draw(forSize(size), size);
    images.push({ size, data: size === 256 ? drawn.png : bitmap(drawn) });
  }
  const directory = Buffer.alloc(6 + 16 * images.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(images.length, 4);
  let offset = directory.length;
  for (const [index, { size, data }] of images.entries()) {
    const at = 6 + 16 * index;
    directory.writeUInt8(size % 256, at); // 0 stands for 256
    directory.writeUInt8(size % 256, at + 1);
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(data.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += data.length;
  }
  writeFileSync(path, Buffer.concat([directory, ...images.map(({ data }) => data)]));
}

for (const [path, svg, size] of [
  [`${WEB}/icon-192.png`, icon, 192],
  [`${WEB}/icon-512.png`, icon, 512],
  [`${WEB}/icon-maskable-512.png`, maskable, 512],
  [`${WEB}/apple-touch-icon.png`, square, 180],
  [`${WINDOWS}/32x32.png`, forSize(32), 32],
  [`${WINDOWS}/128x128.png`, icon, 128],
  [`${WINDOWS}/128x128@2x.png`, icon, 256],
  [`${WINDOWS}/icon.png`, icon, 512],
] as const)
  writeFileSync(path, (await draw(svg, size)).png);
await writeIco(`${WEB}/favicon.ico`, [16, 24, 32, 48]);
await writeIco(`${WINDOWS}/icon.ico`, [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]);

// The logo lies over the first posters.
const wall = readFileSync("apps/ui/src/posters.jpg").toString("base64");
await page.setViewportSize({ width: 1344, height: 756 });
await page.setContent(`<body style="margin:0;color:#fff">
  <img src="data:image/jpeg;base64,${wall}" style="position:absolute;width:100%;height:100%">
  <div style="position:absolute;left:5.45%;top:42.7%;width:33.9%">${drawing("logo")}</div>`);
await page.locator("img").evaluate((image: HTMLImageElement) => image.decode());
await page.screenshot({ path: "brand/banner.jpg", quality: 88 });
await browser.close();
