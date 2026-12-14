import { requestData } from "./api";

export interface LlmPreset {
  key: string;
  label: string;
  base_url: string;
  model: string;
  json_mode: boolean;
  note: string;
  requires_key: boolean;
}

export interface LlmPersonalConfig {
  provider: string;
  base_url: string;
  model: string;
  json_mode: boolean;
  key_set: boolean;
  key_hint: string | null;
  updated_at: string;
}

export interface LlmServerConfig {
  provider: string;
  model: string;
  configured: boolean;
}

export interface LlmSettings {
  source: "server" | "personal";
  personal: LlmPersonalConfig | null;
  server: LlmServerConfig;
  presets: LlmPreset[];
}

export interface LlmConfigInput {
  provider: string;
  base_url: string;
  model: string;
  json_mode: boolean;
  api_key?: string | null;
}

export interface LlmTestResult {
  ok: boolean;
  model: string;
  latency_ms: number;
  reply: string;
}

export function getLlmSettings() {
  return requestData<LlmSettings>("/api/v1/settings/llm");
}

export function saveLlmSettings(input: LlmConfigInput) {
  return requestData<LlmSettings>("/api/v1/settings/llm", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function clearLlmSettings() {
  return requestData<LlmSettings>("/api/v1/settings/llm", {
    method: "DELETE",
  });
}

export function testLlmSettings(input: LlmConfigInput) {
  return requestData<LlmTestResult>("/api/v1/settings/llm/test", {
    method: "POST",
    body: JSON.stringify(input),
  });
}