import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AgentCharacter, agentCharacters, avatarPalette, characterSymbol, findCharacter } from "./agent-character";
import type { Agent, AgentAvatarConfig } from "@/lib/api";
import { cn } from "@/lib/utils";

const validColor = /^#[0-9a-f]{6}$/i;
const rasterDataUrl = /^data:image\/(?:png|jpeg|webp|gif);base64,/i;

export function defaultAgentAvatar(seed: string): AgentAvatarConfig {
  let hash = 2166136261;
  for (const letter of seed) hash = Math.imul(hash ^ letter.codePointAt(0)!, 16777619);

  const unsigned = hash >>> 0;
  return {
    color: avatarPalette[(unsigned >>> 12) % avatarPalette.length][1],
    symbol: characterSymbol(agentCharacters[unsigned % agentCharacters.length]),
    image: null,
  };
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1
    ? [Array.from(words[0])[0], Array.from(words.at(-1)!)[0]]
    : Array.from(words[0] ?? "Bot").slice(0, 2);
  return letters.join("").toLocaleUpperCase();
}

function foregroundFor(color: string): string {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722 > 0.179 ? "#121212" : "#fff";
}

export function AgentAvatar({ agent, className }: {
  agent: Pick<Agent, "id" | "name" | "avatar">;
  className?: string;
}) {
  const fallback = defaultAgentAvatar(agent.id);
  const avatar = agent.avatar ?? fallback;
  const color = validColor.test(avatar.color) ? avatar.color : fallback.color;
  const character = findCharacter(avatar.symbol);
  const hasImage = avatar.image && rasterDataUrl.test(avatar.image);

  if (character && !hasImage) {
    return (
      <span aria-hidden="true" className={cn("inline-flex size-8 shrink-0", className)}>
        <AgentCharacter character={character} color={color} />
      </span>
    );
  }

  return (
    <Avatar aria-hidden="true" className={cn("rounded-lg after:rounded-[inherit]", className)}>
      {hasImage && (
        <AvatarImage src={avatar.image ?? undefined} alt="" className="rounded-[inherit]" />
      )}
      <AvatarFallback
        className="rounded-[inherit] font-semibold"
        style={{ backgroundColor: color, color: foregroundFor(color), fontSize: "inherit" }}
      >
        {character ? <AgentCharacter character={character} color={color} /> : avatar.symbol || initials(agent.name)}
      </AvatarFallback>
    </Avatar>
  );
}
