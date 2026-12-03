import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8").replace(/\r\n/g, "\n");
const migration = read("supabase/migrations/20261203100000_image_consent_collection_control.sql");
const edge = read("supabase/functions/register-student/index.ts");
const previous = read("supabase/migrations/20261202180100_apply_admin_commercial_approval.sql");

function definition(source: string, name: string, end: string) {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const last = source.indexOf(end, start);
  expect(last).toBeGreaterThan(start);
  return source.slice(start, last + end.length);
}

const check = `  -- Keep registration's view of the setting stable for its whole transaction.
  -- A public signup has no plan; admin-created registrations require a plan.
  IF _plan_id IS NULL THEN
    PERFORM pg_advisory_xact_lock_shared(1111708487, hashtext(_academy_id::text));
    IF COALESCE(_require_image_consent, FALSE) IS DISTINCT FROM public.image_consent_collection_enabled(_academy_id) THEN
      RAISE EXCEPTION 'Configuração de autorização alterada. Atualize a página e tente novamente.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
`;

describe("image consent collection backend guard", () => {
  it("defaults to off, enforces permission and audits changes", () => {
    expect(migration).toContain("enabled BOOLEAN NOT NULL DEFAULT FALSE");
    expect(migration).toContain("COALESCE((SELECT enabled FROM public.image_consent_collection_settings");
    expect(migration).toContain("NOT public.is_admin_only(_academy_id)");
    expect(migration).toContain("INSERT INTO public.image_consent_collection_audit");
    expect(migration).toContain("REVOKE ALL ON public.image_consent_collection_settings FROM PUBLIC, anon, authenticated");
  });
  it("guards consent and invite writes while leaving revocation events untouched", () => {
    expect(migration).toContain("BEFORE INSERT ON public.student_image_consents");
    expect(migration).toContain("BEFORE INSERT ON public.image_consent_invites");
    expect(migration).not.toContain("BEFORE INSERT ON public.image_consent_events");
    expect(migration).toContain("pg_advisory_xact_lock_shared");
    expect(migration).toContain("pg_advisory_xact_lock(1111708487");
  });
  it("keeps original registration functions except the state and concurrency guard", () => {
    for (const [name, delimiter] of [["complete_student_registration_atomic", "$function$;"], ["register_family_wizard_atomic", "$$;"]]) {
      expect(definition(migration, name, delimiter).replace(check, "")).toBe(definition(previous, name, delimiter));
    }
  });
  it("makes the edge handler query authoritative state and fail on lookup errors", () => {
    expect(edge).toContain('"image_consent_collection_enabled", { _academy_id: academyId }');
    expect(edge).toContain('consentSettingsError || typeof consentCollectionEnabled !== "boolean"');
    expect(edge.match(/_require_image_consent: publicSignup && consentCollectionEnabled/g)).toHaveLength(2);
  });
});
