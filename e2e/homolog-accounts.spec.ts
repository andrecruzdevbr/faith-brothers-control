import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";

type Account = { phone: string; password: string; role: string };

const accounts = JSON.parse(fs.readFileSync("credentials/homolog-accounts.json", "utf8")) as Account[];

function account(phone: string) {
  const row = accounts.find((item) => item.phone === phone);
  if (!row) throw new Error(`Conta de teste ausente: ${phone}`);
  return row;
}

async function login(page: Page, phone: string) {
  const row = account(phone);
  await page.goto("/login");
  await page.getByLabel("WhatsApp").fill(row.phone);
  await page.getByRole("textbox", { name: "Senha" }).fill(row.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}

test("aluno anual vê doze meses cobertos", async ({ page }) => {
  await login(page, "11900000002");
  await page.goto("/meu-financeiro");
  await expect(page.getByRole("heading", { name: /SITUAÇÃO DO PLANO/i })).toBeVisible();
  await expect(page.getByText("12 meses")).toBeVisible();
  await page.screenshot({ path: "e2e-artifacts/anual-financeiro.png", fullPage: true });
});

test("aluno personalizado vê seis meses sem plano de catálogo", async ({ page }) => {
  await login(page, "11900000003");
  await page.goto("/meu-financeiro");
  await expect(page.getByRole("heading", { name: /SITUAÇÃO DO PLANO/i })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Plano negociado").first()).toBeVisible();
  await expect(page.getByText("6 meses")).toBeVisible();
  await expect(page.getByText(/900/).first()).toBeVisible();
  await page.screenshot({ path: "e2e-artifacts/personalizado-financeiro.png", fullPage: true });
});

test("aluno presencial vê a mensalidade quitada", async ({ page }) => {
  await login(page, "11900000004");
  await page.goto("/meu-financeiro");
  await expect(page.getByText(/Pago|pago|Em Dia/).first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "e2e-artifacts/presencial-financeiro.png", fullPage: true });
});

test("responsável familiar vê uma obrigação de 350", async ({ page }) => {
  await login(page, "11900000005");
  await page.goto("/meu-financeiro");
  await expect(page.getByText(/350/).first()).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "e2e-artifacts/familia-financeiro.png", fullPage: true });
});

test("aluno sem permissão não entra no financeiro administrativo", async ({ page }) => {
  await login(page, "11900000007");
  await page.goto("/financeiro");
  await expect(page).not.toHaveURL(/\/financeiro$/);
  await page.goto("/alunos");
  await expect(page).not.toHaveURL(/\/alunos$/);
});

test("administrador localiza os cadastros autenticados", async ({ page }) => {
  await login(page, "11900000001");
  await page.goto("/alunos");
  await expect(page.getByText("HOMOLOG AUTH Anual").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("HOMOLOG AUTH Personalizado").first()).toBeVisible();
  await expect(page.getByText("HOMOLOG AUTH Presencial").first()).toBeVisible();
  await expect(page.getByText("HOMOLOG AUTH Familia").first()).toBeVisible();
  await page.screenshot({ path: "e2e-artifacts/admin-alunos.png", fullPage: true });
});
