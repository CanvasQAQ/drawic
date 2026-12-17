import React from "react";
import { Button, IconButton } from "../ui";
import type { Diagnostic } from "../../core/model";
import { Icon } from "./Icons";

interface ErcPanelProps {
  diagnostics: Diagnostic[];
  onClose: () => void;
  onSelectItem: (diagnostic: Diagnostic) => void;
}

export function ErcPanel({ diagnostics, onClose, onSelectItem }: ErcPanelProps) {
  const errors = diagnostics.filter((item) => item.severity === "error").length;
  const warnings = diagnostics.length - errors;
  return (
    <section className="erc-panel" aria-label="Electrical rules check results">
      <header>
        <div>
          <h2>{diagnostics.length === 0 ? "No issues found" : `${errors} errors · ${warnings} warnings`}</h2>
        </div>
        <IconButton variant="ghost" className="icon-button" type="button" onClick={onClose} aria-label="Close ERC results">
          <Icon name="close" />
        </IconButton>
      </header>
      {diagnostics.length > 0 && (
        <ul>
          {diagnostics.map((diagnostic, index) => (
            <li key={`${diagnostic.code}_${diagnostic.itemId}_${index}`}>
              <Button
                type="button" variant="ghost"
                onClick={() => onSelectItem(diagnostic)}
                disabled={!diagnostic.itemId}
              >
                <span className={`severity severity-${diagnostic.severity}`}>
                  {diagnostic.severity === "error" ? "ERROR" : "WARN"}
                </span>
                <span>{diagnostic.message}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
