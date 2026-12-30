// Capture the static poster used when WebGL is unavailable.
//
// The fallback in CloudOffice is a photograph of the same room, so it has to be
// rendered from the same scene the canvas draws — not hand-made. This script
// opens the studio page the app already ships for pose work, waits for the first
// frame, and writes the JPEG the fallback points at.
//
//   node scripts/capture-poster.mjs [baseUrl]
//
// Requires the dev server (npm run dev) and a Playwright chromium install.
import { chromium } from "@playwright/test";

const base = process.argv[2] || "http://127.0.0.1:1420";
const out = "public/models/cloud-office.jpg";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${base}/e2e/studio.html?pose=available&light=day`, {
    waitUntil: "networkidle",
  });
  const canvas = page.locator("canvas");
  await canvas.waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForFunction(
    () => document.querySelector("canvas")?.dataset.rendered === "true",
    undefined,
    { timeout: 30_000 },
  );
  // Let the materials settle and the idle animation reach a readable pose.
  await page.waitForTimeout(1200);
  // The scene animates, so an element screenshot would wait forever for a
  // "stable" element. Clip the page to the canvas box instead.
  const box = await canvas.boundingBox();
  if (!box) throw new Error("canvas has no box");
  await page.screenshot({
    path: out,
    type: "jpeg",
    quality: 88,
    clip: box,
    animations: "disabled",
  });
  console.log(`wrote ${out}`);
} finally {
  await browser.close();
}
