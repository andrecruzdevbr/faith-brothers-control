import { expect, test, type Page } from "@playwright/test";

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

for (const width of [390, 1280]) {
  test(`public screens stay usable at 200% zoom on ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/cadastro");
    await page.evaluate(() => {
      document.documentElement.style.zoom = "200%";
    });
    await expect(page.getByRole("button", { name: /Finalizar cadastro/i })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);

    await page.goto("/login");
    await page.evaluate(() => {
      document.documentElement.style.zoom = "200%";
    });
    await expect(page.getByRole("button", { name: /Entrar/i })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
  });
}
