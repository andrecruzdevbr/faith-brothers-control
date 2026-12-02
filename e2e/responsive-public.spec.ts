import { expect, test, type Page } from "@playwright/test";

const widths = [320, 360, 375, 390, 393, 414, 430, 600, 768, 820, 1024, 1280, 1366, 1440, 1920, 2560, 3440, 3840];

async function pageOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

for (const width of widths) {
  test(`public screens fit ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width >= 1024 ? 900 : 800 });

    await page.goto("/login");
    await expect(page.getByRole("heading", { name: /Acesse sua conta/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Entrar/i })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1);

    await page.goto("/cadastro");
    await expect(page.getByRole("heading", { name: /Cadastro de Aluno/i })).toBeVisible();
    await expect(page.locator("#image-consent-heading")).toBeVisible();
    await expect(page.getByText("Selecione o plano desejado")).toHaveCount(0);
    await expect(page.getByText("Já sou aluno / Veterano")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Finalizar cadastro/i })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1);

    await page.goto("/recuperar-senha");
    await expect(page.getByRole("heading", { name: /Recuperar Senha/i })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1);

    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: /Acesse sua conta/i })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1);

    if ([320, 768, 1920, 3840].includes(width)) {
      await page.screenshot({ path: `e2e-artifacts/public-${width}.png`, fullPage: false });
    }
  });

  test(`public screens fit ${width}px in a short landscape viewport`, async ({ page }) => {
    await page.setViewportSize({ width, height: 360 });
    await page.goto("/cadastro");
    await expect(page.getByRole("button", { name: /Finalizar cadastro/i })).toBeVisible();
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1);
  });
}
