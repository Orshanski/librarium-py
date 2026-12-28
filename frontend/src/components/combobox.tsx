import { useState, useRef, useEffect, useId } from "react";
import { colors, popupSurface } from "../theme";
import { useListHighlight } from "../hooks/useListHighlight";
import { matchesTyped } from "../utils/matches-typed";

export interface ComboboxOption {
  value: string;
  hint?: string;
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  backgroundColor: "rgba(255, 255, 255, 0.06)",
  border: `1px solid ${colors.border}`,
  borderRadius: 6,
  padding: "8px 12px",
  fontSize: 14,
  color: colors.text,
  outline: "none",
  boxSizing: "border-box",
  fontFamily: "inherit",
};

export default function Combobox({
  id,
  value,
  onChange,
  onSelect,
  options,
  placeholder,
}: Readonly<{
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onSelect?: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
}>) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listboxId = useId();

  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  const filtered = options.filter((o) => matchesTyped(o.value, value));

  const { highlighted, setHighlighted, listRef, moveByArrow } = useListHighlight(filtered.length);

  useEffect(() => {
    setHighlighted(-1);
  }, [value, open, setHighlighted]);

  function doSelect(val: string) {
    if (onSelect) {
      onSelect(val);
    } else {
      onChange(val);
    }
    setOpen(false);
    inputRef.current?.blur();
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (!open && e.key === "ArrowDown") {
      setOpen(true);
      return;
    }

    if (!open || moveByArrow(e)) return;

    if (e.key === "Enter") {
      e.preventDefault();
      if (highlighted >= 0 && highlighted < filtered.length) {
        doSelect(filtered[highlighted].value);
      } else if (value.trim()) {
        doSelect(value.trim());
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div style={{ position: "relative" }}>
      <input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={highlighted >= 0 && open ? `${listboxId}-${highlighted}` : undefined}
        style={inputStyle}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = setTimeout(() => setOpen(false), 150);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
      />
      {open && filtered.length > 0 && (
        <div
          id={listboxId}
          ref={listRef}
          role="listbox"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            zIndex: 50,
            ...popupSurface,
            borderRadius: 6,
            maxHeight: 200,
            overflow: "auto",
          }}
        >
          {filtered.map((o, i) => (
            <div
              key={o.value}
              id={`${listboxId}-${i}`}
              role="option"
              aria-selected={i === highlighted}
              onMouseDown={() => doSelect(o.value)}
              onMouseEnter={() => setHighlighted(i)}
              style={{
                padding: "8px 12px",
                fontSize: 13,
                color: i === highlighted ? colors.text : colors.textSecondary,
                backgroundColor: i === highlighted ? colors.rowHighlight : "transparent",
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
              }}
            >
              <span>{o.value}</span>
              {o.hint && <span style={{ fontSize: 11, color: colors.textDim }}>{o.hint}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
