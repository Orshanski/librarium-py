import { useState, useCallback } from "react";
import type { ReaderSettings } from "../types/reader-settings";
import { DEFAULT_SETTINGS } from "../constants/reader-defaults";
import {
  LocalSettings,
  saveSettings as saveLocalSettings, markSettingsSynced,
} from "../utils/offline-storage";
import { pushSettingsToServer } from "../utils/reader-sync";
import { getSettings } from "../api/endpoints/reader";

interface UseReaderSettingsOptions {
  deviceName: string;
}

export interface UseReaderSettingsResult {
  settings: ReaderSettings;
  handleSettingsChange: (newSettings: ReaderSettings) => void;
  /** Load local settings on mount — called by useBookLoader during initial load */
  applyLocalSettings: (localSettings: LocalSettings | null) => void;
  /** Sync with server during initial load — called by useBookLoader */
  syncSettingsWithServer: (localSettings: LocalSettings | null) => Promise<void>;
}

// Шрифт по умолчанию раньше записывался так; в списке шрифтов такого значения нет, руками его не выбирали.
const FORMER_DEFAULT_FONT = "Georgia, serif";

function settingsFromRecord(record: Record<string, unknown>): ReaderSettings {
  const settings = { ...DEFAULT_SETTINGS, ...record } as ReaderSettings;
  if (settings.fontFamily === FORMER_DEFAULT_FONT) settings.fontFamily = DEFAULT_SETTINGS.fontFamily;
  return settings;
}

export function useReaderSettings({ deviceName }: UseReaderSettingsOptions): UseReaderSettingsResult {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);

  const applyLocalSettings = useCallback((localSettings: LocalSettings | null) => {
    if (localSettings?.settings && Object.keys(localSettings.settings).length > 0) {
      setSettings(settingsFromRecord(localSettings.settings));
    }
  }, []);

  const syncSettingsWithServer = useCallback(async (localSettings: LocalSettings | null) => {
    if (localSettings?.settings && Object.keys(localSettings.settings).length > 0) {
      if (!localSettings.synced) await pushSettingsToServer(deviceName);
      return;
    }

    const serverSettings = await getSettings().catch(() => null);
    if (serverSettings?.settings && Object.keys(serverSettings.settings).length > 0) {
      // No local settings — seed from server
      setSettings(settingsFromRecord(serverSettings.settings));
      await saveLocalSettings(deviceName, serverSettings.settings);
      await markSettingsSynced(deviceName, serverSettings.settings);
    }
  }, [deviceName]);

  const handleSettingsChange = useCallback((newSettings: ReaderSettings) => {
    setSettings(newSettings);
    saveLocalSettings(deviceName, { ...newSettings })
      .then(() => { if (navigator.onLine) void pushSettingsToServer(deviceName); })
      .catch((err) => console.warn("Failed to save local settings:", err));
  }, [deviceName]);

  return { settings, handleSettingsChange, applyLocalSettings, syncSettingsWithServer };
}
