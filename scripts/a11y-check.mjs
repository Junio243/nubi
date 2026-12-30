// A structural accessibility probe that needs no extra dependency.
//
//   node scripts/a11y-check.mjs [desktop|phone]
//
// It checks the things that break most often in this app and that a screenshot
// cannot show: controls with no accessible name, images without alt text,
// headings that skip a level, landmarks, tap-target size on phones, and the
// contrast of every rendered text node against its own background.
//
// This is a floor, not a substitute for an axe-core sweep in CI.
import { chromium } from "@playwright/test";

const mode = process.argv[2] || "desktop";
const viewport =
  mode === "phone" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
const base = process.env.NUBI_WEB || "http://127.0.0.1:1420";
const gateway = process.env.NUBI_E2E_GATEWAY || "http://127.0.0.1:1429";
const token = process.env.NUBI_E2E_TOKEN || "nubi_e2e_test_secret_token";

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport });
  await page.goto(base + "/");
  await page.locator("#gateway-url").fill(gateway);
  await page.getByTestId("remote-token-input").fill(token);
  await page.getByRole("button", { name: "Connect Securely" }).click();
  await page.waitForTimeout(4000);

  const report = await page.evaluate(() => {
    const name = (el) =>
      (
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        el.textContent ||
        ""
      ).trim();
    // A <label for> or a wrapping <label> is a real accessible name, so it has
    // to be resolved or every properly labelled field is a false positive.
    const labelled = (el) =>
      !!el.id && !!document.querySelector(`label[for="${CSS.escape(el.id)}"]`) ||
      !!el.closest("label");
    const unlabelled = [...document.querySelectorAll("button, a[href], input, select, textarea")].filter(
      (el) => !name(el) && !el.getAttribute("aria-labelledby") && !labelled(el),
    );

    const imagesWithoutAlt = [...document.querySelectorAll("img")].filter(
      (img) => !img.hasAttribute("alt"),
    );

    const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) =>
      Number(h.tagName[1]),
    );
    const skips = [];
    for (let i = 1; i < headings.length; i += 1) {
      if (headings[i] - headings[i - 1] > 1) skips.push(`${headings[i - 1]} → ${headings[i]}`);
    }

    const smallEls = [...document.querySelectorAll("button, a[href]")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.width < 44 || r.height < 44);
    });
    const smallTargets = smallEls.length;
    const smallTargetNames = smallEls
      .slice(0, 12)
      .map((el) => `${el.className || el.tagName}: ${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 28)}`);

    // Contrast: flatten the background by walking the ancestor chain.
    const parse = (value) => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = "1"] = m[1].split(",").map((s) => parseFloat(s));
      return { r, g, b, a };
    };
    const background = (el) => {
      for (let node = el; node; node = node.parentElement) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c && c.a > 0.5) return c;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const lowContrast = [];
    for (const el of document.querySelectorAll("p, span, small, strong, h1, h2, h3, label, button, li, div")) {
      if (el.children.length) continue;
      const text = (el.textContent || "").trim();
      if (!text) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      const fg = parse(style.color);
      if (!fg) continue;
      const bg = background(el);
      const l1 = lum(fg);
      const l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const floor = large ? 3 : 4.5;
      if (ratio < floor) {
        lowContrast.push({ text: text.slice(0, 40), ratio: Math.round(ratio * 100) / 100, size });
      }
    }

    return {
      landmarks: {
        nav: document.querySelectorAll("nav").length,
        main: document.querySelectorAll("main").length,
        aside: document.querySelectorAll("aside").length,
      },
      liveRegions: [...document.querySelectorAll('[role="log"],[role="status"],[aria-live]')].length,
      unlabelled: unlabelled.slice(0, 10).map((el) => el.outerHTML.slice(0, 90)),
      unlabelledCount: unlabelled.length,
      imagesWithoutAlt: imagesWithoutAlt.length,
      headingSkips: skips,
      smallTargets,
      smallTargetNames,
      lowContrast: lowContrast.slice(0, 12),
      lowContrastCount: lowContrast.length,
    };
  });

  console.log(JSON.stringify(report, null, 1));
} finally {
  await browser.close();
}
