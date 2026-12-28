import type { CSSProperties } from "react";
import { colors } from "../theme";
import type { ReaderSettings } from "../types/reader-settings";
import { FONT_OPTIONS } from "../constants/reader-defaults";
import ReaderChoiceButton from "./reader-choice-button";
import ReaderRange from "./reader-range";

export const readerLabelStyle: CSSProperties = {
  fontSize: 11,
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  marginBottom: 8,
  display: "block",
};

/** Чем отличаются окна, в которых стоят настройки. */
export interface ReaderSettingsLayout {
  choiceSize?: Pick<CSSProperties, "padding" | "fontSize">;
  groupGap: number;
  fontColumns: string;
  fontGap: number;
  fontSizeLimits: { min: number; max: number };
}

interface ReaderGeneralSettingsProps {
  settings: ReaderSettings;
  onChange: (s: ReaderSettings) => void;
  layout: ReaderSettingsLayout;
}

const THEMES = [["dark", "Тёмная"], ["warm", "Тёплая"], ["light", "Светлая"]] as const;
const FLOWS = [["paginated", "Страницы"], ["scrolled", "Скролл"]] as const;

export default function ReaderGeneralSettings({ settings, onChange, layout }: Readonly<ReaderGeneralSettingsProps>) {
  const { choiceSize, groupGap, fontColumns, fontGap, fontSizeLimits } = layout;
  const rowChoice: CSSProperties = { ...choiceSize, flex: 1 };

  function update(patch: Partial<ReaderSettings>) {
    onChange({ ...settings, ...patch });
  }

  return (
    <>
      {/* Theme */}
      <span style={readerLabelStyle}>Тема</span>
      <div style={{ display: "flex", gap: 6, marginBottom: groupGap }}>
        {THEMES.map(([theme, label]) => (
          <ReaderChoiceButton
            key={theme}
            active={settings.theme === theme}
            onClick={() => update({ theme })}
            style={rowChoice}
          >
            {label}
          </ReaderChoiceButton>
        ))}
      </div>

      {/* Font */}
      <span style={readerLabelStyle}>Шрифт</span>
      <div style={{ display: "grid", gridTemplateColumns: fontColumns, gap: fontGap, marginBottom: groupGap }}>
        {FONT_OPTIONS.map((f) => (
          <ReaderChoiceButton
            key={f.value}
            active={settings.fontFamily === f.value}
            onClick={() => update({ fontFamily: f.value })}
            style={{ ...choiceSize, fontFamily: f.value, textAlign: "left" }}
          >
            {f.label}
          </ReaderChoiceButton>
        ))}
      </div>

      <ReaderRange
        label={(shown) => `Размер шрифта: ${shown}px`}
        labelStyle={readerLabelStyle}
        value={settings.fontSize}
        onCommit={(v) => update({ fontSize: v })}
        {...fontSizeLimits}
        step={1}
        marginBottom={groupGap}
      />

      <ReaderRange
        label={(shown) => `Межстрочный интервал: ${shown.toFixed(1)}`}
        labelStyle={readerLabelStyle}
        value={settings.lineSpacing}
        onCommit={(v) => update({ lineSpacing: v })}
        min={1}
        max={2.5}
        step={0.1}
        marginBottom={groupGap}
      />

      {/* Flow mode */}
      <span style={readerLabelStyle}>Режим</span>
      <div style={{ display: "flex", gap: 6, marginBottom: groupGap }}>
        {FLOWS.map(([flow, label]) => (
          <ReaderChoiceButton
            key={flow}
            active={settings.flow === flow}
            onClick={() => update({ flow })}
            style={rowChoice}
          >
            {label}
          </ReaderChoiceButton>
        ))}
      </div>

      {/* Toggles */}
      <div style={{ display: "flex", gap: 6 }}>
        <ReaderChoiceButton
          active={settings.hyphenate}
          onClick={() => update({ hyphenate: !settings.hyphenate })}
          style={rowChoice}
        >
          Переносы
        </ReaderChoiceButton>
        <ReaderChoiceButton
          active={settings.justify}
          onClick={() => update({ justify: !settings.justify })}
          style={rowChoice}
        >
          По ширине
        </ReaderChoiceButton>
      </div>
    </>
  );
}
