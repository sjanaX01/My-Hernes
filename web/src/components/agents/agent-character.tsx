import { useId } from "react";

export const avatarPalette = [
  ["Ocean", "#3997ed"], ["Coral", "#ee5148"], ["Tangerine", "#f79528"],
  ["Honey", "#f2b92d"], ["Lime", "#94ce38"], ["Mint", "#45ce88"],
  ["Jade", "#32bfa1"], ["Sky", "#39bef5"], ["Azure", "#427ee8"],
  ["Indigo", "#414ea4"], ["Iris", "#6063ee"], ["Violet", "#9760f0"],
  ["Orchid", "#dc55a4"], ["Rose", "#ed82a5"], ["Berry", "#ac3558"],
  ["Cocoa", "#916644"], ["Sand", "#d8bd8e"], ["Pebble", "#a6a6a6"],
] as const;

// Each silhouette uses the same coordinate system so its face scales down to a chat avatar.
export const agentCharacters = [
  { id: "orbit", name: "Orbit", color: "#9760f0", path: "M50 10C73 9 90 27 89 51S71 90 49 90 10 75 10 51 28 11 50 10Z", tilt: -8 },
  { id: "cube", name: "Cube", color: "#ee5148", path: "M27 15Q50 9 74 16Q84 18 86 30Q91 53 84 75Q81 85 68 86Q44 91 25 84Q15 81 14 70L12 37Q12 19 27 15Z", tilt: -10 },
  { id: "peak", name: "Peak", color: "#39bef5", path: "M40 14Q49 2 59 14L90 69Q98 85 81 88Q51 92 19 87Q6 85 13 70Z", tilt: 6 },
  { id: "bloom", name: "Bloom", color: "#dc55a4", path: "M48 10Q65 6 73 22Q90 28 88 43Q99 59 88 71Q85 86 71 86Q59 99 47 90Q30 96 22 83Q5 82 8 64Q0 50 10 39Q10 23 26 22Q34 7 48 10Z", tilt: 4 },
  { id: "brick", name: "Brick", color: "#9760f0", path: "M24 15Q49 11 76 16Q87 18 87 32L87 72Q86 85 73 86L26 86Q13 85 13 71L13 31Q13 17 24 15Z", tilt: -2 },
  { id: "bean", name: "Bean", color: "#ee5148", path: "M28 22Q48 5 68 12Q89 19 88 43Q84 70 60 82Q36 96 20 80Q3 63 12 41Q17 29 28 22Z", tilt: -19 },
  { id: "gem", name: "Gem", color: "#3997ed", path: "M40 10Q49 4 59 11L87 34Q95 41 92 53L82 81Q79 91 68 92L31 92Q20 91 17 81L8 53Q5 42 13 35Z", tilt: -13 },
  { id: "pill", name: "Pill", color: "#9760f0", path: "M32 23Q48 18 69 21Q89 24 92 42Q96 61 83 74Q74 83 54 82L32 81Q11 80 8 62Q3 44 14 31Q22 23 32 23Z", tilt: -7 },
  { id: "kite", name: "Kite", color: "#ee5148", path: "M40 8Q49 0 58 8L91 38Q102 49 92 61L60 92Q51 101 41 92L8 62Q-1 52 8 42Z", tilt: -16 },
  { id: "cloud", name: "Cloud", color: "#ed82a5", path: "M20 30Q23 13 40 12Q55 10 63 22Q81 17 87 35Q103 45 93 64Q88 79 73 78Q59 91 44 80Q28 89 19 75Q2 72 6 54Q4 39 20 30Z", tilt: 4 },
  { id: "drop", name: "Drop", color: "#39bef5", path: "M38 13Q57 5 69 19Q88 44 85 66Q84 85 65 89Q41 97 23 83Q7 70 14 53Q18 30 38 13Z", tilt: 12 },
  { id: "pebble", name: "Pebble", color: "#ee5148", path: "M22 23Q46 8 66 17Q91 28 91 50Q93 73 75 83Q54 95 30 85Q10 77 9 59Q4 38 22 23Z", tilt: -8 },
] as const;

type Character = typeof agentCharacters[number];

export const characterSymbol = (character: Character) => `shape:${character.id}`;
export const findCharacter = (symbol: string) => agentCharacters.find(character => characterSymbol(character) === symbol);

export function AgentCharacter({ character, color }: { character: Character; color: string }) {
  const id = useId().replaceAll(":", "");
  return (
    <svg viewBox="0 0 100 100" className="block size-full overflow-visible" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={`${id}-body`} cx="33%" cy="19%" r="87%">
          <stop stopColor={`color-mix(in srgb, ${color} 60%, white)`} />
          <stop offset=".38" stopColor={color} />
          <stop offset=".83" stopColor={`color-mix(in srgb, ${color} 82%, #202546)`} />
          <stop offset="1" stopColor={`color-mix(in srgb, ${color} 64%, #151b35)`} />
        </radialGradient>
        <pattern id={`${id}-nap`} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(16)">
          <path d="m1 2 1.4-1.2m2.3 5.8L6 4.9m1.4 4 1.1-1.6" stroke="#fff" strokeOpacity=".12" strokeWidth=".85" strokeLinecap="round" />
          <path d="m2.6 7.2.7-.9M7.2 2.9l.8-1.1" stroke="#111827" strokeOpacity=".09" strokeWidth=".9" />
        </pattern>
      </defs>
      <path d={character.path} fill={`url(#${id}-body)`} />
      <path d={character.path} fill={`url(#${id}-nap)`} stroke={color} strokeWidth=".75" />
      <g transform={`rotate(${character.tilt} 51 44)`}>
        <g fill="#152039" opacity=".22" transform="translate(.5 1.5)">
          <rect x="42" y="35" width="7" height="16" rx="3.5" />
          <rect x="57" y="34" width="6" height="14" rx="3" />
        </g>
        <rect x="42" y="35" width="7" height="15" rx="3.5" fill="#fff4db" />
        <rect x="57" y="34" width="6" height="13" rx="3" fill="#ffe8bc" />
      </g>
    </svg>
  );
}
