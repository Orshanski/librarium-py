export const colors = {
  bg: "#2d3040",
  sidebar: "#16162a",
  card: "#2a2a4a",
  cardHover: "#33335a",
  accent: "#f9be03",
  accentBg: "rgba(249, 190, 3, 0.1)",
  accentGlow: "rgba(249, 190, 3, 0.25)",
  text: "#ffffff",
  textSecondary: "#cccccc",
  textDim: "#888888",
  danger: "#ef4444",
  success: "#4ade80",
  border: "rgba(255, 255, 255, 0.08)",
  rowHighlight: "rgba(255, 255, 255, 0.06)",
};

/** Фон, рамка и тень всплывающего окна; скругление и размер задаёт само окно. */
export const popupSurface = {
  backgroundColor: colors.sidebar,
  border: `1px solid ${colors.border}`,
  boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
};

export const fonts = {
  display: "'Cormorant Garamond', Georgia, serif",
  body: "'IBM Plex Sans', -apple-system, sans-serif",
};

export const layout = {
  desktopSidebarWidth: 220,
  mobileBreakpoint: 820,
  mobileHeaderMinHeight: 64,
  mobileBottomBarHeight: 72,
  desktopContentPaddingX: 32,
  mobileContentPaddingX: 16,
};
