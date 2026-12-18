import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_GEMINI_MODEL,
  CURRENT_SONNET_MODEL,
  callAI,
  resolveAIModel,
  resolveAIProvider,
  resolveAnthropicModel,
  resolveGeminiModel,
} from "../src/lib/ai/index.ts";

const originalFetch = globalThis.fetch;
const envKeys = [
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GEMINI_MODEL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_MODEL",
  "AI_PROVIDER",
] as const;

const originalEnv = Object.fromEntries(
  envKeys.map((key) => [key, process.env[key]])
);

afterEach(() => {
  globalThis.fetch = originalFetch;

  for (const key of envKeys) {
    const val = originalEnv[key];
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
});

describe("Dual AI provider (Gemini default + Claude fallback/switch)", () => {
  it("selects gemini by default when GEMINI_API_KEY is present, even if ANTHROPIC_API_KEY is also set", () => {
    delete process.env.AI_PROVIDER;
    process.env.GEMINI_API_KEY = "gem-key";
    process.env.ANTHROPIC_API_KEY = "ant-key";

    assert.equal(resolveAIProvider(), "gemini");
  });

  it("auto-falls back to anthropic when GEMINI_API_KEY is absent and ANTHROPIC_API_KEY is present", () => {
    delete process.env.AI_PROVIDER;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    process.env.ANTHROPIC_API_KEY = "ant-key";

    assert.equal(resolveAIProvider(), "anthropic");
  });

  it("respects explicit provider argument and AI_PROVIDER env var", () => {
    process.env.GEMINI_API_KEY = "gem-key";
    process.env.ANTHROPIC_API_KEY = "ant-key";

    process.env.AI_PROVIDER = "anthropic";
    assert.equal(resolveAIProvider(), "anthropic");
    assert.equal(resolveAIProvider("gemini"), "gemini");

    process.env.AI_PROVIDER = "gemini";
    assert.equal(resolveAIProvider("claude"), "anthropic");
  });

  it("falls back from deprecated Gemini and retired Claude models", () => {
    assert.equal(resolveGeminiModel("gemini-2.5-pro"), CURRENT_GEMINI_MODEL);
    assert.equal(resolveGeminiModel("gemini-4-argon"), "gemini-4-neon");
    assert.equal(resolveGeminiModel("gemini-4-hydrogen"), "gemini-4-hydrogen");

    assert.equal(
      resolveAnthropicModel("claude-sonnet-4-5-20250929"),
      CURRENT_SONNET_MODEL
    );
    assert.equal(
      resolveAIModel("claude-sonnet-4-6", "anthropic"),
      "claude-sonnet-4-6"
    );
  });

  it("calls Gemini v1 Interactions API with store:false and extracts model_output text", async () => {
    process.env.GEMINI_API_KEY = "gem-test-key";
    process.env.ANTHROPIC_API_KEY = "ant-test-key";
    delete process.env.AI_PROVIDER;
    delete process.env.GEMINI_MODEL;

    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          steps: [
            { type: "thought", signature: "sig-1", summary: "thinking" },
            {
              type: "model_output",
              content: [{ type: "text", text: "Тижневий звіт Gemini" }],
            },
          ],
          usage: { total_input_tokens: 120, total_output_tokens: 45 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const result = await callAI({
      prompt: "Склади звіт",
      system: "Ти спортивний лікар",
      maxTokens: 4000,
    });

    assert.equal(
      capturedUrl,
      "https://generativelanguage.googleapis.com/v1/interactions"
    );
    assert.ok(capturedInit);

    const headers = capturedInit.headers as Record<string, string>;
    assert.equal(headers["x-goog-api-key"], "gem-test-key");

    const body = JSON.parse(String(capturedInit.body));
    assert.equal(body.model, "gemini-4-neon");
    assert.equal(body.store, false);
    assert.equal(body.system_instruction, "Ти спортивний лікар");
    assert.equal(body.input, "Склади звіт");
    assert.deepEqual(body.generation_config, {
      max_output_tokens: 8192,
      thinking_level: "medium",
    });

    assert.equal(result.provider, "gemini");
    assert.equal(result.model, "gemini-4-neon");
    assert.equal(result.text, "Тижневий звіт Gemini");
    assert.deepEqual(result.usage, { inputTokens: 120, outputTokens: 45 });
  });

  it("sends multimodal image array to Gemini Interactions API", async () => {
    process.env.GEMINI_API_KEY = "gem-test-key";
    delete process.env.AI_PROVIDER;

    let capturedBody: any;
    globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          steps: [
            {
              type: "model_output",
              content: [{ type: "text", text: '{"resting_hr_bpm": 54}' }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const res = await callAI({
      prompt: "Parse biometrics",
      thinkingLevel: "low",
      image: { base64: "AAAA", mediaType: "image/png" },
    });

    assert.deepEqual(capturedBody.input, [
      { type: "image", data: "AAAA", mime_type: "image/png" },
      { type: "text", text: "Parse biometrics" },
    ]);
    assert.equal(capturedBody.generation_config.thinking_level, "low");
    assert.equal(res.text, '{"resting_hr_bpm": 54}');
  });

  it("switches to Anthropic Claude 2026-10-21 without temperature when requested", async () => {
    process.env.GEMINI_API_KEY = "gem-test-key";
    process.env.ANTHROPIC_API_KEY = "ant-test-key";
    delete process.env.ANTHROPIC_MODEL;

    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit
    ) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          content: [
            { type: "thinking", thinking: "" },
            { type: "text", text: "Звіт Claude" },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    const result = await callAI({
      provider: "anthropic",
      prompt: "test",
      system: "sys",
      temperature: 0.3,
    });

    assert.equal(capturedUrl, "https://api.anthropic.com/v1/messages");
    assert.ok(capturedInit);

    const headers = capturedInit.headers as Record<string, string>;
    assert.equal(headers["anthropic-version"], "2026-10-21");
    assert.equal(headers["x-api-key"], "ant-test-key");

    const body = JSON.parse(String(capturedInit.body));
    assert.equal(body.model, "claude-sonnet-5-5");
    assert.deepEqual(body.thinking, { type: "between_tools" });
    assert.deepEqual(body.output_config, { effort: "medium" });
    assert.equal("temperature" in body, false);

    assert.equal(result.provider, "anthropic");
    assert.equal(result.model, "claude-sonnet-5-5");
    assert.equal(result.text, "Звіт Claude");
    assert.deepEqual(result.usage, { inputTokens: 10, outputTokens: 5 });
  });
});
