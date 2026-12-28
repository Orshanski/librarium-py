import { useState } from "react";
import { colors } from "../theme";
import type { ReaderSettings, TapAction } from "../types/reader-settings";
import { DEFAULT_SETTINGS } from "../constants/reader-defaults";
import ReaderGeneralSettings, { type ReaderSettingsLayout } from "./reader-general-settings";
import ReaderChoiceButton from "./reader-choice-button";
import { DesktopTapZoneEditor } from "./tap-zone-editor";

const SETTINGS_LAYOUT: ReaderSettingsLayout = {
  groupGap: 16,
  fontColumns: "1fr",
  fontGap: 4,
  fontSizeLimits: { min: 12, max: 28 },
};

interface ReaderSettingsPanelProps {
  settings: ReaderSettings;
  onChange: (s: ReaderSettings) => void;
  hideStyles?: boolean;
  tapZonesKey?: "desktopTapZones" | "pdfTapZones";
  availableActions?: TapAction[];
}

export default function ReaderSettingsPanel({ settings, onChange, hideStyles = false, tapZonesKey = "desktopTapZones", availableActions }: Readonly<ReaderSettingsPanelProps>) {
  const [userTab, setUserTab] = useState<"general" | "zones">("general");
  const tab = hideStyles ? "zones" : userTab;
  const setTab = setUserTab;

  return (
    <>
      {/* Tab switcher — скрывается, если одна доступная вкладка */}
      {!hideStyles && (
        <div style={{ display: "flex", gap: 4, marginBottom: 16, borderBottom: `1px solid ${colors.border}`, paddingBottom: 8 }}>
          <ReaderChoiceButton active={tab === "general"} onClick={() => setTab("general")} style={{ flex: 1 }}>
            Общие
          </ReaderChoiceButton>
          <ReaderChoiceButton active={tab === "zones"} onClick={() => setTab("zones")} style={{ flex: 1 }}>
            Зоны тапа
          </ReaderChoiceButton>
        </div>
      )}

      {!hideStyles && tab === "general" && (
        <ReaderGeneralSettings settings={settings} onChange={onChange} layout={SETTINGS_LAYOUT} />
      )}

      {(hideStyles || tab === "zones") && (
        <DesktopTapZoneEditor
          zones={settings[tapZonesKey]}
          onChange={(newZones) => onChange({ ...settings, [tapZonesKey]: newZones })}
          availableActions={availableActions}
          defaultZones={DEFAULT_SETTINGS[tapZonesKey]}
        />
      )}
    </>
  );
}
