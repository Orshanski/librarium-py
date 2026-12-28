import { colors } from "../theme";
import type { ReaderSettings } from "../types/reader-settings";
import { FONT_OPTIONS } from "../constants/reader-defaults";
import ReaderChoiceButton from "./reader-choice-button";
import ReaderRange from "./reader-range";

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: "0.08em",
  marginBottom: 8,
  display: "block",
};

interface ReaderGeneralSettingsProps {
  settings: ReaderSettings;
  onChange: (s: ReaderSettings) => void;
}

const THEME_LABELS: Record<string, string> = { dark: "Тёмная", warm: "Тёплая", light: "Светлая" };
const FLOW_LABELS: Record<string, string> = { paginated: "Страницы", scrolled: "Скролл" };

export default function ReaderGeneralSettings({ settings, onChange }: Readonly<ReaderGeneralSettingsProps>) {
  function update(patch: Partial<ReaderSettings>) {
    onChange({ ...settings, ...patch });
  }

  return (
    <>
      {/* Theme */}
      <span style={labelStyle}>Тема</span>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        {(["dark", "warm", "light"] as const).map((t) => (
          <ReaderChoiceButton
            key={t}
            active={settings.theme === t}
            onClick={() => update({ theme: t })}
            style={{ flex: 1 }}
          >
            {THEME_LABELS[t]}
          </ReaderChoiceButton>
        ))}
      </div>

      {/* Font */}
      <span style={labelStyle}>Шрифт</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, marginBottom: 16 }}>
        {FONT_OPTIONS.map((f) => (
          <ReaderChoiceButton
            key={f.value}
            active={settings.fontFamily === f.value}
            onClick={() => update({ fontFamily: f.value })}
            style={{ fontFamily: f.value, textAlign: "left" }}
          >
            {f.label}
          </ReaderChoiceButton>
        ))}
      </div>

      <ReaderRange
        label={() => `Размер шрифта: ${settings.fontSize}px`}
        labelStyle={labelStyle}
        value={settings.fontSize}
        onCommit={(v) => update({ fontSize: v })}
        min={12}
        max={28}
        step={1}
        marginBottom={16}
      />

      <ReaderRange
        label={() => `Межстрочный интервал: ${settings.lineSpacing.toFixed(1)}`}
        labelStyle={labelStyle}
        value={settings.lineSpacing}
        onCommit={(v) => update({ lineSpacing: v })}
        min={1}
        max={2.5}
        step={0.1}
        marginBottom={16}
      />

      {/* Flow mode */}
      <span style={labelStyle}>Режим</span>
      <div style={{ display: "flex", gap: 6, marginBottom: 16 }}>
        {(["paginated", "scrolled"] as const).map((mode) => (
          <ReaderChoiceButton
            key={mode}
            active={settings.flow === mode}
            onClick={() => update({ flow: mode })}
            style={{ flex: 1 }}
          >
            {FLOW_LABELS[mode]}
          </ReaderChoiceButton>
        ))}
      </div>

      {/* Toggles */}
      <div style={{ display: "flex", gap: 6 }}>
        <ReaderChoiceButton
          active={settings.hyphenate}
          onClick={() => update({ hyphenate: !settings.hyphenate })}
          style={{ flex: 1 }}
        >
          Переносы
        </ReaderChoiceButton>
        <ReaderChoiceButton
          active={settings.justify}
          onClick={() => update({ justify: !settings.justify })}
          style={{ flex: 1 }}
        >
          По ширине
        </ReaderChoiceButton>
      </div>
    </>
  );
}
