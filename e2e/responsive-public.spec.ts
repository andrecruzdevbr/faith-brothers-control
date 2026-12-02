import { expect, test } from "@playwright/test";

const widths = [320, 390, 768, 1024, 1440, 1920];

async function overflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

for (const width of widths) {
  test(`public login and registration fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Acesse sua conta/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Entrar/i })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `e2e-artifacts/login-${width}.png`, fullPage: true });

    await page.goto("/cadastro");
    await expect(page.getByRole("heading", { name: /Cadastro de Aluno/i })).toBeVisible();
    await expect(page.locator("#image-consent-heading")).toBeVisible();
    await expect(page.getByText("Selecione o plano desejado")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Finalizar cadastro/i })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `e2e-artifacts/cadastro-${width}.png`, fullPage: true });
  });
}
