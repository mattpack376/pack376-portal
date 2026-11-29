"use client";

import { useEffect, useRef } from "react";

/** A select-all box for a group: ticked when all are, half-ticked when some are. */
export default function GroupCheckbox({
  keys,
  selected,
  onChange,
  label,
  disabled,
}: {
  keys: string[];
  selected: Set<string>;
  onChange: (keys: string[], on: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const count = keys.filter((k) => selected.has(k)).length;
  const all = count === keys.length && keys.length > 0;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = count > 0 && !all;
  }, [count, all]);
  return (
    <label className="pa-group-check">
      <input
        ref={ref}
        type="checkbox"
        checked={all}
        disabled={disabled || keys.length === 0}
        onChange={(e) => onChange(keys, e.currentTarget.checked)}
      />
      <span>{label}</span>
    </label>
  );
}
