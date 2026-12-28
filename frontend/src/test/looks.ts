/** Согласованный вид кнопок и пилюль. Записан значениями: взятый из theme.ts сошёлся бы с любой ошибкой в ней. */
const GOLD = "rgb(249, 190, 3)";
const DIM_GOLD_BORDER = "1px solid rgba(249, 190, 3, 0.3)";
const GRAY_BORDER = "1px solid rgba(255, 255, 255, 0.08)";
const GRAY_TEXT = "rgb(204, 204, 204)";
const NO_BACKGROUND = "rgba(0, 0, 0, 0)";

export const LOOKS = {
  selectedButton: { background: GOLD, border: `1px solid ${GOLD}`, color: "rgb(22, 22, 42)" },
  unselectedButton: { background: NO_BACKGROUND, border: GRAY_BORDER, color: GRAY_TEXT },
  brightGoldButton: { background: NO_BACKGROUND, border: `1px solid ${GOLD}`, color: GOLD },
  dimGoldButton: { background: NO_BACKGROUND, border: DIM_GOLD_BORDER, color: GOLD },
  dimGoldButton08: { background: "rgba(249, 190, 3, 0.08)", border: DIM_GOLD_BORDER, color: GOLD },
  dimGoldButton10: { background: "rgba(249, 190, 3, 0.1)", border: DIM_GOLD_BORDER, color: GOLD },
  dimGoldButton12: { background: "rgba(249, 190, 3, 0.12)", border: DIM_GOLD_BORDER, color: GOLD },
  selectedPill: { background: "rgba(249, 190, 3, 0.12)", border: DIM_GOLD_BORDER, color: GOLD },
  unselectedPill: { background: "rgba(255, 255, 255, 0.06)", border: GRAY_BORDER, color: GRAY_TEXT },
  unselectedSource: { background: NO_BACKGROUND, border: GRAY_BORDER, color: "rgb(136, 136, 136)" },
};

export function lookOf(element: Element) {
  const { backgroundColor, border, color } = getComputedStyle(element);
  return { background: backgroundColor, border, color };
}
