import type { ProvidersResponse } from "@/lib/api";

export const previewModels: ProvidersResponse = {
  default_provider_id: "google_genai",
  default_model: "gemini-2.5-flash",
  providers: [
    {
      provider_id: "google_genai", name: "Google Gemini", configured: true,
      models: [
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash", context_window: 1_000_000 },
        { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro", context_window: 1_000_000 },
        { id: "gemini-2.5-flash-preview-tts", name: "Gemini 2.5 Flash Preview TTS", context_window: 8_200 },
        { id: "gemini-2.5-pro-preview-tts", name: "Gemini 2.5 Pro Preview TTS", context_window: 8_200 },
        { id: "gemma-4-26b-a4b-it", name: "Gemma 4 26B A4B IT", context_window: 262_000 },
        { id: "gemma-4-31b-it", name: "Gemma 4 31B IT", context_window: 262_000 },
      ],
    },
    {
      provider_id: "claude", name: "Claude", configured: true,
      models: [{ id: "claude-sonnet", name: "Claude Sonnet" }],
    },
    {
      provider_id: "codex", name: "Codex", configured: true,
      models: [{ id: "codex", name: "Codex" }],
    },
  ],
};
