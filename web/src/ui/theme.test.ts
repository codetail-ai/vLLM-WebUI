import { describe, expect, it } from "vitest";
import { colors } from "./theme";

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

type Token = keyof typeof colors;

const lightSurfaces: Token[] = ["bgMain", "bgSidebar", "card", "cardAlt"];

const pairs: [Token, Token][] = [
  ...lightSurfaces.map((surface): [Token, Token] => ["textSecondary", surface]),
  ...lightSurfaces.map((surface): [Token, Token] => ["success", surface]),
  ["textOnDark", "accent"],
  ["success", "successBg"],
  ["danger", "dangerBg"],
  ["warning", "warningBg"],
  ["textOnDeep", "bgDeep"],
  ["textOnDeepMuted", "bgDeep"],
  ["accentSignal", "bgDeep"],
  ["warn", "bgDeep"],
];

describe("theme", () => {
  it.each(pairs)("text and background pairs all meet WCAG AA 4.5:1: %s on %s", (foreground, background) => {
    expect(contrast(colors[foreground], colors[background])).toBeGreaterThanOrEqual(4.5);
  });
});
