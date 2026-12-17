import React, { createContext, useContext, useId, useLayoutEffect, useState, type ReactNode } from "react";
import { TextField } from "../ui";

// The native close guard must also cover a typed but uncommitted field.
export const DraftStatus = createContext<((dirty: boolean) => void) | null>(null);

export function CommitField({ label, value, onCommit, action }: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  action?: ReactNode;
}) {
  const inputId = useId();
  const [draft, setDraft] = useState(value);
  const reportDraft = useContext(DraftStatus);
  const changed = draft !== value;
  useLayoutEffect(() => setDraft(value), [value]);
  useLayoutEffect(() => {
    if (!changed || !reportDraft) return;
    reportDraft(true);
    return () => reportDraft(false);
  }, [changed, reportDraft]);

  return (
    <div className="property-field" data-commit-field="">
      <label htmlFor={inputId}>{label}</label>
      <div className={action ? "property-input-with-action" : undefined}>
        <TextField.Root
          id={inputId}
          value={draft}
          onChange={event => setDraft(event.target.value)}
          onBlur={() => {
            if (changed) {
              setDraft(value);
              onCommit(draft);
            }
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft(value);
              event.currentTarget.select();
            } else if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
        {action}
      </div>
    </div>
  );
}
