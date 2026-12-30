export const colors = {
  bgMain: "#fbf8ff",
  bgSidebar: "#eeedf7",
  bgHover: "#1a1b220a",
  card: "#ffffff",
  cardAlt: "#f4f2fd",
  bgDeep: "#06152E",
  textOnDeep: "#f1effa",
  textOnDeepMuted: "#bfc7d4",
  textPrimary: "#1a1b22",
  textSecondary: "#3f4752",
  textSoft: "#bfc7d4",
  textOnDark: "#ffffff",
  border: "#e4e4e7",
  borderStrong: "#707883",
  accent: "#0062a2",
  accentSignal: "#30a2ff",
  success: "#006d3e",
  successBg: "#b7f0c8",
  danger: "#ba1a1a",
  dangerBg: "#ffdad6",
  warning: "#7e5700",
  warningBg: "#ffdeab",
  warn: "#fdb517",
} as const;

export const radius = { xs: 2, btn: 4, sm: 6, card: 8, lg: 12 } as const;

export const focusRing = {
  borderColor: "#30a2ff",
  boxShadow: "0 0 0 2px #30a2ff40",
} as const;

export const fieldIcon = {
  position: "absolute",
  left: 14,
  top: "50%",
  transform: "translateY(-50%)",
  display: "flex",
  color: colors.textSecondary,
  pointerEvents: "none",
} as const;

export const fieldIconInset = { paddingLeft: 40 } as const;

export const font = {
  title: 20,
  lg: 16,
  body: 14,
  caps: 12,
  display: 32,
} as const;

export const capsLabel = {
  fontSize: font.caps,
  fontWeight: 700,
  letterSpacing: "0.05em",
  textTransform: "uppercase",
} as const;

export const sans = "'Inter Variable', Inter, system-ui, sans-serif";
export const mono = "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace";
