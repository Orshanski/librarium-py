import { useState, useRef, useEffect, useId } from "react";
import { colors, fonts } from "../../theme";
import type { ReaderToolbarProps } from "../../types/reader-toolbar";
import { flattenToc } from "../../utils/reader-toc";
import ReaderGeneralSettings, { readerLabelStyle, type ReaderSettingsLayout } from "../reader-general-settings";

const SETTINGS_LAYOUT: ReaderSettingsLayout = {
  choiceSize: { padding: "12px 16px", fontSize: 14 },
  groupGap: 20,
  fontColumns: "1fr 1fr",
  fontGap: 6,
  fontSizeLimits: { min: 14, max: 32 },
};

export default function MobileReaderToolbar({
  bookTitle,
  fraction,
  tocItems,
  currentTocHref,
  settings,
  onSettingsChange,
  onTocSelect,
  onClose,
  maxTocDepth,
}: Readonly<ReaderToolbarProps>) {
  const panelId = useId();
  const [panel, setPanel] = useState<null | "toc" | "settings">(null);
  const tocListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (panel === "toc" && tocListRef.current) {
      const active = tocListRef.current.querySelector('[data-active="true"]') as HTMLElement | null;
      if (active) active.scrollIntoView({ block: "center" });
    }
  }, [panel]);

  const progressPct = Math.round(fraction * 100);

  const btnStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    padding: "12px 16px",
    fontSize: 21,
    fontFamily: "inherit",
    color: colors.textSecondary,
    cursor: "pointer",
    flexShrink: 0,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    lineHeight: 1,
  };

  return (
    <>
      {/* Fixed top header bar */}
      <div
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          zIndex: 200,
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "0 12px 4px",
          paddingTop: "env(safe-area-inset-top)",
          minHeight: 44,
          background: colors.sidebar,
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <button onClick={onClose} style={btnStyle}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>

        {/* Title — tap to open TOC */}
        <button
          type="button"
          aria-expanded={panel === "toc"}
          aria-controls={panelId}
          onClick={() => setPanel(panel === "toc" ? null : "toc")}
          style={{
            flex: 1,
            fontSize: 20,
            fontFamily: fonts.display,
            color: colors.text,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            cursor: "pointer",
            background: "none",
            border: "none",
            padding: 0,
            textAlign: "left",
            minWidth: 0,
          }}
        >
          {bookTitle}
        </button>

        <span style={{ fontSize: 17, color: colors.textDim, whiteSpace: "nowrap" }}>
          {progressPct}%
        </span>

        <button
          aria-expanded={panel === "settings"}
          aria-controls={panelId}
          onClick={() => setPanel(panel === "settings" ? null : "settings")}
          style={btnStyle}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
        </button>
      </div>

      {/* Bottom sheet overlay */}
      {panel !== null && (
        <button
          type="button"
          aria-label="Закрыть"
          onClick={() => setPanel(null)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.4)",
            zIndex: 300,
            border: "none",
            padding: 0,
            cursor: "pointer",
          }}
        />
      )}

      {/* Bottom sheet panel — sibling of backdrop, click events don't bubble to it */}
      {panel !== null && (
        <div
          id={panelId}
          style={{
            position: "fixed",
            bottom: 0,
            left: 0,
            right: 0,
            background: colors.sidebar,
            borderRadius: "12px 12px 0 0",
            maxHeight: "70vh",
            overflowY: "auto",
            zIndex: 301,
            padding: "16px",
            borderTop: `1px solid ${colors.border}`,
          }}
        >
          {/* Drag handle */}
          <div
            style={{
              width: 40,
              height: 4,
              borderRadius: 2,
              background: colors.border,
              margin: "0 auto 16px",
            }}
          />

          {panel === "toc" && (
            <div ref={tocListRef}>
              <span style={{ ...readerLabelStyle, marginBottom: 12 }}>Содержание</span>
              {tocItems.length === 0 && (
                <span style={{ color: colors.textDim, fontSize: 14 }}>Нет содержания</span>
              )}
              {flattenToc(tocItems, 0, maxTocDepth).map((item, i) => {
                const isActive = item.href === currentTocHref;
                return (
                  <button
                    key={`${item.href}-${i}`}
                    type="button"
                    data-active={isActive || undefined}
                    aria-current={isActive || undefined}
                    onClick={() => { onTocSelect(item.href); setPanel(null); }}
                    style={{
                      display: "block",
                      width: "100%",
                      background: "none",
                      border: "none",
                      fontFamily: "inherit",
                      textAlign: "left",
                      padding: "12px 4px",
                      fontSize: 14,
                      color: isActive ? colors.accent : colors.textSecondary,
                      fontWeight: isActive ? 600 : 400,
                      cursor: "pointer",
                      borderBottom: `1px solid ${colors.border}`,
                      paddingLeft: (item.depth ?? 0) * 16 + 4,
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}

          {panel === "settings" && (
            <div style={{ paddingBottom: 8 }}>
              <ReaderGeneralSettings settings={settings} onChange={onSettingsChange} layout={SETTINGS_LAYOUT} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
