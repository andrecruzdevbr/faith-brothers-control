import { corsHeaders, handleOptions } from "../_shared/cors.ts";
import { createServiceClient } from "../_shared/supabase.ts";
import { sanitizeLogError } from "../_shared/sanitize-log.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return handleOptions(req);
  const headers = { ...corsHeaders(req), "Content-Type": "application/json" };
  try {
    const body = await req.json();
    const token = String(body.token ?? "");
    if (token.length < 32) {
      return new Response(JSON.stringify({ error: "Link de autorização inválido ou expirado." }), {
        status: 400,
        headers,
      });
    }
    const supabase = createServiceClient();
    const { data: collectionEnabled, error: settingsError } = await supabase.rpc(
      "image_consent_invite_collection_enabled", { _token: token },
    );
    if (settingsError || typeof collectionEnabled !== "boolean") {
      return new Response(JSON.stringify({ error: "Não foi possível verificar a configuração. Tente novamente." }), {
        status: 503, headers,
      });
    }
    if (!collectionEnabled) {
      return new Response(JSON.stringify({ error: "Link indisponível ou coleta de imagem desativada." }), {
        status: 403, headers,
      });
    }
    // Database triggers remain authoritative if the setting changes after this check.
    const { data, error } = await supabase.rpc("consume_image_consent_invite", {
      _token: token,
      _decision: String(body.decision ?? ""),
      _read_confirmed: body.read_confirmed === true,
      _actor_name: String(body.actor_name ?? ""),
      _actor_role: String(body.actor_role ?? ""),
      _relationship: body.relationship ? String(body.relationship) : null,
      _document: body.document ? String(body.document) : null,
      _contact: body.contact ? String(body.contact) : null,
      _legal_authority: body.legal_authority_confirmed === true,
      _term_version: String(body.term_version ?? ""),
    });
    if (error) {
      return new Response(JSON.stringify({ error: "Não foi possível registrar a manifestação." }), {
        status: 400,
        headers,
      });
    }
    return new Response(JSON.stringify({ success: true, consent_id: data }), { headers });
  } catch (error) {
    console.error(sanitizeLogError(error));
    return new Response(JSON.stringify({ error: "Não foi possível registrar a manifestação." }), {
      status: 500,
      headers,
    });
  }
});
