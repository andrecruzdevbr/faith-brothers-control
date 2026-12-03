import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

/** The server owns the decision; unknown or failed status is never treated as enabled. */
export function useImageConsentCollection(academyId?: string | null, inviteToken?: string) {
  return useQuery({
    queryKey: ["image-consent-collection", academyId ?? null, inviteToken ?? null],
    enabled: Boolean(academyId || inviteToken),
    staleTime: 0,
    retry: false,
    queryFn: async () => {
      const db = supabase as unknown as {
        rpc: (name: string, args: Record<string, string>) => Promise<{ data: unknown; error: { message: string } | null }>;
      };
      const result = inviteToken
        ? await db.rpc("image_consent_invite_collection_enabled", { _token: inviteToken })
        : await db.rpc("image_consent_collection_enabled", { _academy_id: academyId! });
      if (result.error || typeof result.data !== "boolean") {
        throw new Error("Não foi possível verificar a configuração de autorização de imagem.");
      }
      return result.data;
    },
  });
}
