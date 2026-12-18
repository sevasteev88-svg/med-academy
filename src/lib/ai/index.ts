/**
 * Єдиний модуль виклику моделей штучного інтелекту (п. 1.5).
 *
 * Підтримує двох провайдерів з можливістю перемикання:
 * 1. Google Gemini (за замовчуванням, модель gemini-4-neon, без збереження даних store: false).
 * 2. Anthropic Claude (модель claude-sonnet-5-5) — як альтернатива або авто-fallback, якщо GEMINI_API_KEY не заданий.
 * 3. Провайдер і модель налаштовуються в налаштуваннях клубу, у UI звіту, або через env (AI_PROVIDER, GEMINI_MODEL, ANTHROPIC_MODEL).
 * 4. Ключі лише в серверних env (GEMINI_API_KEY, ANTHROPIC_API_KEY).
 * 5. Обов'язкова позначка у кожній відповіді:
 *    «Згенеровано ШІ. Не є медичним висновком, перевіряє лікар.»
 */

export * from "./anonymizer.ts";

export const AI_DISCLAIMER =
  "Згенеровано ШІ. Не є медичним висновком, перевіряє лікар.";

export type AIProvider = "gemini" | "anthropic";
export type AIThinkingLevel = "low" | "medium" | "high" | "xhigh";

export const DEFAULT_AI_PROVIDER: AIProvider = "gemini";
export const CURRENT_GEMINI_MODEL = "gemini-4-neon";
export const CURRENT_SONNET_MODEL = "claude-sonnet-5-5";

export const GEMINI_MODEL_OPTIONS = [
  { id: "gemini-4-neon", label: "Gemini 4 Neon (рекомендовано)" },
  { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (швидший / економніший)" },
] as const;

export const ANTHROPIC_MODEL_OPTIONS = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (рекомендовано)" },
] as const;

const RETIRED_ANTHROPIC_MODELS = new Set([
  "claude-sonnet-4-5-20250929",
  "claude-sonnet-4-5",
  "claude-sonnet-4-20250514",
  "claude-sonnet-4-0",
  "claude-3-7-sonnet-20250219",
  "claude-3-5-sonnet-20241022",
  "claude-3-5-sonnet-20240620",
  "claude-3-sonnet-20240229",
  "claude-3-5-haiku-20241022",
  "claude-3-haiku-20240307",
]);

export function normalizeAIProvider(value?: string | null): AIProvider | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "gemini" || normalized === "google") return "gemini";
  if (normalized === "anthropic" || normalized === "claude") return "anthropic";
  return null;
}

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
}

export function getAnthropicApiKey(): string {
  return (process.env.ANTHROPIC_API_KEY || "").trim();
}

export function resolveAIProvider(requestedProvider?: string | null): AIProvider {
  const explicit = normalizeAIProvider(requestedProvider);
  if (explicit) return explicit;

  const envProvider = normalizeAIProvider(process.env.AI_PROVIDER);
  if (envProvider) return envProvider;

  if (getGeminiApiKey()) return "gemini";
  if (getAnthropicApiKey()) {
    console.warn(
      "[callAI] GEMINI_API_KEY is not configured; falling back to Anthropic Claude."
    );
    return "anthropic";
  }

  return DEFAULT_AI_PROVIDER;
}

export function getServerAIProviderStatus() {
  const hasGeminiKey = Boolean(getGeminiApiKey());
  const hasAnthropicKey = Boolean(getAnthropicApiKey());
  const envProvider = normalizeAIProvider(process.env.AI_PROVIDER);
  const effectiveDefaultProvider = resolveAIProvider();
  return {
    hasGeminiKey,
    hasAnthropicKey,
    envProvider,
    effectiveDefaultProvider,
  };
}

export function resolveGeminiModel(requestedModel?: string): string {
  const candidate = (
    requestedModel ||
    process.env.GEMINI_MODEL ||
    CURRENT_GEMINI_MODEL
  ).trim();

  if (
    !candidate ||
    candidate === "gemini-4-argon" ||
    /^gemini-(1(\.\d+)?|2(\.\d+)?)-/i.test(candidate)
  ) {
    if (candidate) {
      console.warn(
        `[callAI] Gemini model "${candidate}" is deprecated; falling back to "${CURRENT_GEMINI_MODEL}".`
      );
    }
    return CURRENT_GEMINI_MODEL;
  }

  return candidate;
}

export function resolveAnthropicModel(requestedModel?: string): string {
  const candidate = (
    requestedModel ||
    process.env.ANTHROPIC_MODEL ||
    CURRENT_SONNET_MODEL
  ).trim();

  if (!candidate || RETIRED_ANTHROPIC_MODELS.has(candidate)) {
    if (candidate) {
      console.warn(
        `[callAI] Model "${candidate}" is retired; falling back to "${CURRENT_SONNET_MODEL}".`
      );
    }
    return CURRENT_SONNET_MODEL;
  }

  return candidate;
}

export function resolveAIModel(
  requestedModel?: string,
  provider?: AIProvider
): string {
  if (provider === "gemini") return resolveGeminiModel(requestedModel);
  if (provider === "anthropic") return resolveAnthropicModel(requestedModel);

  const trimmed = requestedModel?.trim();
  if (trimmed?.startsWith("gemini-")) return resolveGeminiModel(trimmed);
  if (trimmed?.startsWith("claude-")) return resolveAnthropicModel(trimmed);

  return resolveAIProvider() === "gemini"
    ? resolveGeminiModel(requestedModel)
    : resolveAnthropicModel(requestedModel);
}

export const DEFAULT_AI_MODEL = resolveAIModel();

export type AICallOptions = {
  prompt: string;
  system?: string;
  maxTokens?: number;
  /** Sampling params (temperature/top_p/top_k) are ignored for Claude 5 / API 2026-10-21. */
  temperature?: number;
  model?: string;
  provider?: AIProvider;
  thinkingLevel?: AIThinkingLevel;
  image?: {
    base64: string;
    mediaType?: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  };
};

export type AICallResult = {
  text: string;
  model: string;
  provider: AIProvider;
  disclaimer: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
  };
};

/**
 * Єдина точка виклику зовнішньої моделі ШІ у системі.
 * За замовчуванням використовує Google Gemini (gemini-4-neon), з підтримкою перемикання на Anthropic Claude.
 */
export async function callAI(options: AICallOptions): Promise<AICallResult> {
  const provider = resolveAIProvider(options.provider);
  if (provider === "anthropic") {
    return callAnthropic(options);
  }
  return callGemini(options);
}

async function callGemini(options: AICallOptions): Promise<AICallResult> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      "API ключ GEMINI_API_KEY не налаштований у змінних середовища сервера (Vercel / .env.local)."
    );
  }

  const model = resolveGeminiModel(options.model);
  const maxTokens = options.maxTokens || 4000;

  let input: unknown;
  if (options.image?.base64) {
    input = [
      {
        type: "image",
        data: options.image.base64,
        mime_type: options.image.mediaType || "image/jpeg",
      },
      {
        type: "text",
        text: options.prompt,
      },
    ];
  } else {
    input = options.prompt;
  }

  const requestBody: Record<string, unknown> = {
    model,
    input,
    store: false,
    generation_config: {
      max_output_tokens: Math.max(maxTokens, 8192),
      thinking_level: options.thinkingLevel || "medium",
    },
  };

  if (options.system) {
    requestBody.system_instruction = options.system;
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1/interactions",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(45000),
    }
  );

  if (!response.ok) {
    const errorText = await response.text();
    console.error("[callAI] Gemini API error:", response.status, errorText);
    let message = `Помилка Gemini API (${response.status})`;
    try {
      const parsed = JSON.parse(errorText);
      if (parsed?.error?.message) {
        message = parsed.error.message;
      }
    } catch {}
    throw new Error(message);
  }

  const data = await response.json();
  const rawText = (data.steps ?? [])
    .filter((step: any) => step.type === "model_output")
    .flatMap((step: any) => step.content ?? [])
    .filter((block: any) => block.type === "text" && typeof block.text === "string")
    .map((block: any) => block.text)
    .join("\n");

  return {
    text: rawText,
    model,
    provider: "gemini",
    disclaimer: AI_DISCLAIMER,
    usage: {
      inputTokens: data.usage?.total_input_tokens,
      outputTokens: data.usage?.total_output_tokens,
    },
  };
}

async function callAnthropic(options: AICallOptions): Promise<AICallResult> {
  const apiKey = getAnthropicApiKey();

  if (!apiKey) {
    throw new Error(
      "API ключ ANTHROPIC_API_KEY не налаштований у змінних середовища сервера (.env.local)."
    );
  }

  const model = resolveAnthropicModel(options.model);
  const maxTokens = options.maxTokens || 4000;

  let userContent: unknown;
  if (options.image?.base64) {
    userContent = [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: options.image.mediaType || "image/jpeg",
          data: options.image.base64,
        },
      },
      {
        type: "text",
        text: options.prompt,
      },
    ];
  } else {
    userContent = options.prompt;
  }

  const requestBody: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    messages: [{ role: "user", content: userContent }],
  };

  if (model === CURRENT_SONNET_MODEL) {
    requestBody.thinking = { type: "between_tools" };
    requestBody.output_config = { effort: "medium" };
  } else if (/^claude-(sonnet|opus|haiku|fable)-5/.test(model)) {
    requestBody.output_config = { effort: "medium" };
  }

  if (options.system) {
    requestBody.system = options.system;
  }

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2026-10-21",
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error("[callAI] Anthropic API error:", response.status, errorText);
    let message = `Помилка Claude API (${response.status})`;
    try {
      const parsed = JSON.parse(errorText);
      if (parsed?.error?.message) {
        message = parsed.error.message;
      }
    } catch {}
    throw new Error(message);
  }

  const data = await response.json();
  const rawText =
    data.content
      ?.filter((block: any) => block.type === "text")
      ?.map((block: any) => block.text)
      ?.join("\n") || "";

  return {
    text: rawText,
    model,
    provider: "anthropic",
    disclaimer: AI_DISCLAIMER,
    usage: {
      inputTokens: data.usage?.input_tokens,
      outputTokens: data.usage?.output_tokens,
    },
  };
}
