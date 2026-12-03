import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import ts from "typescript";
import {
  buildPublicFunctionHeaders,
  readNamedApiKey,
  selectPublishableApiKey,
  selectSecretApiKey,
} from "../../supabase/functions/_shared/api-keys";

describe("Supabase modern API keys and legacy compatibility", () => {
  it("prefers SUPABASE_SECRET_KEYS over legacy service_role while keeping production fallback", () => {
    expect(
      selectSecretApiKey({
        secretKeysJson: JSON.stringify({ default: "sb_secret_modern_123" }),
        legacyServiceRoleKey: "eyJ_legacy_service",
      }),
    ).toBe("sb_secret_modern_123");

    expect(
      selectSecretApiKey({
        secretKeysJson: "{}",
        legacyServiceRoleKey: "eyJ_prod_service",
      }),
    ).toBe("eyJ_prod_service");

    expect(
      selectSecretApiKey({
        legacyServiceRoleKey: "eyJ_prod_service",
      }),
    ).toBe("eyJ_prod_service");
  });

  it("prefers SUPABASE_PUBLISHABLE_KEYS over legacy anon while keeping production fallback", () => {
    expect(
      selectPublishableApiKey({
        publishableKeysJson: JSON.stringify({ default: "sb_publishable_modern_123" }),
        legacyAnonKey: "eyJ_legacy_anon",
      }),
    ).toBe("sb_publishable_modern_123");

    expect(
      selectPublishableApiKey({
        publishableKeysJson: "{}",
        legacyAnonKey: "eyJ_prod_anon",
      }),
    ).toBe("eyJ_prod_anon");
  });

  it("parses non-default named keys cleanly and ignores empty JSON", () => {
    expect(readNamedApiKey(JSON.stringify({ rotated: "sb_secret_rotated" }))).toBe(
      "sb_secret_rotated",
    );
    expect(readNamedApiKey("{}")).toBeUndefined();
    expect(readNamedApiKey("")).toBeUndefined();
  });

  it("does not send sb_publishable_ keys as Bearer JWT on public Edge Function calls", () => {
    expect(buildPublicFunctionHeaders("sb_publishable_abc")).toEqual({
      "Content-Type": "application/json",
      apikey: "sb_publishable_abc",
    });
    expect(buildPublicFunctionHeaders("eyJlegacy.jwt.sig")).toEqual({
      "Content-Type": "application/json",
      apikey: "eyJlegacy.jwt.sig",
      Authorization: "Bearer eyJlegacy.jwt.sig",
    });
  });

  it("keeps _shared/supabase.ts and generate-monthly-billings off direct legacy-only auth", () => {
    const shared = readFileSync(
      resolve(process.cwd(), "supabase/functions/_shared/supabase.ts"),
      "utf8",
    );
    expect(shared).toContain("resolveSecretApiKey");
    expect(shared).toContain("resolvePublishableApiKey");
    expect(shared).not.toContain('getEnv("SUPABASE_SERVICE_ROLE_KEY")');

    const billing = readFileSync(
      resolve(process.cwd(), "supabase/functions/generate-monthly-billings/index.ts"),
      "utf8",
    );
    expect(billing).toContain('resolveSecretApiKey("SUPABASE_SERVICE_ROLE_KEY")');
    expect(billing).not.toContain('getEnv("SUPABASE_SERVICE_ROLE_KEY")');
  });

  it("compiles every Edge Function entrypoint without syntax or duplicate-declaration errors", () => {
    const functionsRoot = resolve(process.cwd(), "supabase/functions");
    const dirs = readdirSync(functionsRoot).filter((name) =>
      existsSync(resolve(functionsRoot, name, "index.ts")),
    );
    expect(dirs.length).toBeGreaterThanOrEqual(7);

    for (const dir of dirs) {
      const entry = resolve(functionsRoot, dir, "index.ts");
      const compiled = ts.transpileModule(readFileSync(entry, "utf8"), {
        fileName: entry,
        reportDiagnostics: true,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      });
      expect(compiled.diagnostics ?? [], dir).toEqual([]);
      expect(() => new vm.Script(compiled.outputText), dir).not.toThrow();
    }
  });

  it("never detaches supabase.rpc or supabase.from method receivers in src/", () => {
    const checkDir = (dirPath: string) => {
      for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
        const full = resolve(dirPath, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "test") checkDir(full);
          continue;
        }
        if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
        const content = readFileSync(full, "utf8");
        expect(content, full).not.toMatch(/=\s*\(?supabase\.(rpc|from)\b/);
      }
    };
    checkDir(resolve(process.cwd(), "src"));
  });
});
