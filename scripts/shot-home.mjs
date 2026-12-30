// Screenshot Home at desktop and phone widths against a running gateway.
//
//   node scripts/shot-home.mjs <desktop.png> <phone.png>
//
// Needs the dev server (npm run dev) and a daemon:
//   NUBI_PORT=1429 NUBI_REMOTE_TOKEN=... NUBI_ALLOWED_ORIGINS=http://127.0.0.1:1420 \
//     NUBI_DATA_DIR=... ./src-tauri/target/debug/nubi-daemon
// Used to compare the running interface with the design reference; a compiled
// bundle is not evidence that the screen looks right.
import { chromium } from "@playwright/test";

const [desktop = "test-results/home-1440.png", phone = "test-results/home-390.png"] =
  process.argv.slice(2);
const base = process.env.NUBI_WEB || "http://127.0.0.1:1420";
const gateway = process.env.NUBI_E2E_GATEWAY || "http://127.0.0.1:1429";
const token = process.env.NUBI_E2E_TOKEN || "nubi_e2e_test_secret_token";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + "/");
  await page.locator("#gateway-url").fill(gateway);
  await page.getByTestId("remote-token-input").fill(token);
  await page.getByRole("button", { name: "Connect Securely" }).click();
  await page.waitForTimeout(3500);
  await page
    .getByTestId("nav-overview")
    .click()
    .catch(() => {
      /* already there */
    });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: desktop, animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: phone, animations: "disabled" });
  console.log(`wrote ${desktop} and ${phone}`);
} finally {
  await browser.close();
}
