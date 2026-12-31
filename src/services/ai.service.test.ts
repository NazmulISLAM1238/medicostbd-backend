import assert from "node:assert/strict";
import test from "node:test";
import { getAiConfig } from "./ai.service.js";

test("DeepSeek config defaults to the DeepSeek API and chat model", () => {
  const config = getAiConfig({
    DEEPSEEK_API_KEY: "test-deepseek-key",
  });
  assert.equal(config.apiKey, "test-deepseek-key");
  assert.equal(config.baseUrl, "https://api.deepseek.com");
  assert.equal(config.model, "deepseek-chat");
  assert.equal(config.maxTokens, 1000);
});

test("AI config supports provider overrides and validates token limits", () => {
  const config = getAiConfig({
    DEEPSEEK_API_KEY: "test-key",
    AI_BASE_URL: "https://provider.example/v1/",
    AI_MODEL: "custom-free-model",
    AI_MAX_TOKENS: "2048",
  });
  assert.equal(config.baseUrl, "https://provider.example/v1");
  assert.equal(config.model, "custom-free-model");
  assert.equal(config.maxTokens, 2048);

  const invalid = getAiConfig({
    DEEPSEEK_API_KEY: "test-key",
    AI_MAX_TOKENS: "-1",
  });
  assert.equal(invalid.maxTokens, 1000);
});
