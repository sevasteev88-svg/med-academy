import { createAdminClient } from "@/utils/supabase/admin";
import {
  type AIProvider,
  normalizeAIProvider,
  resolveAIProvider,
  resolveAnthropicModel,
  resolveGeminiModel,
} from "./index";

export interface ClubAIConfig {
  provider: AIProvider | null;
  geminiModel: string;
  anthropicModel: string;
}

export async function getClubAIConfig(
  clubId?: string | null
): Promise<ClubAIConfig> {
  const fallback: ClubAIConfig = {
    provider: null,
    geminiModel: resolveGeminiModel(),
    anthropicModel: resolveAnthropicModel(),
  };

  if (!clubId) {
    return fallback;
  }

  try {
    const admin = createAdminClient();
    const { data: club } = await admin
      .from("clubs")
      .select("settings")
      .eq("id", clubId)
      .maybeSingle();

    const ai = (club as any)?.settings?.ai;
    if (!ai || typeof ai !== "object") {
      return fallback;
    }

    return {
      provider: normalizeAIProvider(ai.provider),
      geminiModel: resolveGeminiModel(
        typeof ai.gemini_model === "string" ? ai.gemini_model : undefined
      ),
      anthropicModel: resolveAnthropicModel(
        typeof ai.anthropic_model === "string" ? ai.anthropic_model : undefined
      ),
    };
  } catch {
    return fallback;
  }
}

export function resolveCallAIOverrides(
  clubConfig: ClubAIConfig,
  requestedProvider?: string | null
): { provider: AIProvider; model: string } {
  const provider = resolveAIProvider(requestedProvider || clubConfig.provider);
  const model =
    provider === "gemini"
      ? clubConfig.geminiModel
      : clubConfig.anthropicModel;

  return { provider, model };
}
