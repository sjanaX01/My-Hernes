import { ChevronDown } from "lucide-react";
import { ProviderLogo } from "@/components/models/provider-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const providers = [
  { id: "codex", name: "ChatGPT · Codex", description: "Use your eligible ChatGPT plan for conversations." },
  { id: "google_vertex", name: "Google Cloud", description: "Use Gemini on Vertex AI, billed to your Google Cloud project." },
  { id: "claude", name: "Claude", description: "Connect an Anthropic Console API key for Claude models." },
] as const;

export function AccountConnections() {
  return providers.map(({ id, name, description }) => (
    <details key={id} className="group py-3 first:pt-0 last:pb-0">
      <summary className="flex w-full cursor-pointer list-none items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background"><ProviderLogo id={id} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{name}</span>
          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{description}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-3 rounded-lg border bg-background p-3">
        {id === "google_vertex" && <>
          <label className="grid gap-1 text-xs">OAuth client JSON<Input type="file" accept="application/json,.json" disabled /></label>
          <label className="grid gap-1 text-xs">Vertex AI location<Input defaultValue="global" disabled /></label>
          <label className="grid gap-1 text-xs">Gemini model IDs<Input placeholder="Enter model IDs" disabled /></label>
          <Button type="button" size="sm" disabled>Save Google client</Button>
          <Button type="button" size="sm" disabled>Continue with Google</Button>
        </>}
        {id === "claude" && <>
          <label className="grid gap-1.5 text-xs">Anthropic API key<Input type="password" placeholder="Enter your API key" disabled /></label>
          <Button type="button" size="sm" disabled>Connect key</Button>
        </>}
        {id === "codex" && <Button type="button" size="sm" disabled>Continue with ChatGPT</Button>}
      </div>
    </details>
  ));
}
