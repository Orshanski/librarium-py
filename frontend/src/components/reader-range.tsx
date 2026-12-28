import { useEffect, useRef, useState } from "react";
import { colors } from "../theme";

const COMMIT_DELAY_MS = 150;

interface ReaderRangeProps {
  /** `shown` — где ползунок стоит сейчас; `value` догоняет его через COMMIT_DELAY_MS. */
  label: (shown: number) => string;
  labelStyle: React.CSSProperties;
  value: number;
  onCommit: (value: number) => void;
  min: number;
  max: number;
  step: number;
  marginBottom: number;
}

export default function ReaderRange({
  label, labelStyle, value, onCommit, min, max, step, marginBottom,
}: Readonly<ReaderRangeProps>) {
  const [shown, setShown] = useState(value);
  const pendingRef = useRef<{ value: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const onCommitRef = useRef(onCommit);

  useEffect(() => { setShown(value); }, [value]);
  useEffect(() => { onCommitRef.current = onCommit; }, [onCommit]);
  useEffect(() => () => commitPending(), []);

  function commitPending() {
    const pending = pendingRef.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingRef.current = null;
    onCommitRef.current(pending.value);
  }

  function move(next: number) {
    setShown(next);
    clearTimeout(pendingRef.current?.timer);
    pendingRef.current = { value: next, timer: setTimeout(commitPending, COMMIT_DELAY_MS) };
  }

  return (
    <>
      <span style={labelStyle}>{label(shown)}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={shown}
        onChange={(e) => move(Number(e.target.value))}
        style={{ width: "100%", marginBottom, accentColor: colors.accent }}
      />
    </>
  );
}
