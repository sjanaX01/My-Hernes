import Image from "next/image";
import { Boxes } from "lucide-react";

const marks: Record<string, string> = {
  anthropic: "anthropic", claude: "claude-color", azure_openai: "azureai-color", codex: "codex-color",
  google_vertex: "vertexai-color", cohere: "cohere-color", fireworks: "fireworks-color", google_genai: "gemini-color",
  groq: "groq", mistral: "mistral-color", nvidia: "nvidia-color", ollama: "ollama",
  openai: "openai", openrouter: "openrouter", together: "together-color", zhipuai: "zhipu-color",
};

export function ProviderLogo({ id, className = "size-5" }: { id: string; className?: string }) {
  const mark = marks[id];
  if (!mark) return <Boxes aria-hidden="true" className={className} />;
  return <Image unoptimized src={`/providers/${mark}.svg`} alt="" width={24} height={24}
    className={`shrink-0 object-contain ${className} ${mark.endsWith("-color") ? "" : "dark:invert"}`} />;
}
