import { useState } from "react";
import { colors } from "../theme";
import { useListHighlight } from "../hooks/useListHighlight";
import { matchesTyped } from "../utils/matches-typed";
import { optVal, type FilterOption } from "./filter-options";

/** Подходящие к набранному, выбранные впереди. */
function visibleOptions(options: FilterOption[], selected: string[], search: string): FilterOption[] {
  return options.filter((o) => matchesTyped(o.name, search)).sort((a, b) => {
    const aSelected = selected.includes(optVal(a)) ? 0 : 1;
    const bSelected = selected.includes(optVal(b)) ? 0 : 1;
    if (aSelected !== bSelected) return aSelected - bSelected;
    return 0;
  });
}

/** Содержимое открытого списка фильтра: поле «Поиск...» и строки с флажками. */
export default function FilterOptionList({
  options,
  selected,
  onToggle,
  onClose,
}: Readonly<{
  options: FilterOption[];
  selected: string[];
  onToggle: (value: string) => void;
  onClose: () => void;
}>) {
  const [search, setSearch] = useState("");
  const shown = visibleOptions(options, selected, search);
  const { highlighted, setHighlighted, listRef, moveByArrow } = useListHighlight(shown.length);

  return (
    <>
      <div style={{ padding: 8 }}>
        <input
          type="text"
          placeholder="Поиск..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setHighlighted(-1);
          }}
          onKeyDown={(e) => {
            if (moveByArrow(e)) return;
            if (e.key === "Enter" && highlighted >= 0 && highlighted < shown.length) {
              e.preventDefault();
              onToggle(optVal(shown[highlighted]));
              setHighlighted(-1);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
          autoFocus
          style={{
            width: "100%",
            backgroundColor: colors.card,
            border: "none",
            borderRadius: 4,
            padding: "6px 10px",
            fontSize: 13,
            color: colors.text,
            outline: "none",
            boxSizing: "border-box",
            fontFamily: "inherit",
          }}
        />
      </div>

      <div ref={listRef} style={{ overflow: "auto", flex: 1, padding: "0 4px 8px" }}>
        {shown.map((opt, idx) => {
          const val = optVal(opt);
          const isChecked = selected.includes(val);
          return (
            <label
              key={val}
              onMouseEnter={() => setHighlighted(idx)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "5px 8px",
                borderRadius: 4,
                cursor: "pointer",
                fontSize: 13,
                color: isChecked ? colors.text : colors.textSecondary,
                backgroundColor: idx === highlighted ? colors.rowHighlight : "transparent",
              }}
            >
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => onToggle(val)}
                style={{ accentColor: colors.accent }}
              />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {opt.name}
              </span>
            </label>
          );
        })}
      </div>
    </>
  );
}
