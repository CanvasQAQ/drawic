import React, { useMemo, useRef, useState } from "react";
import { effectiveNameFontSize, NAME_BASE_FONT_SIZE } from "../../core/labels";
import {
  componentLabelRuns,
  referenceFromRichTextRuns,
} from "../../core/richText";
import type {
  DocumentTypography,
  NodeLabelLayout,
  RichTextRun,
} from "../../core/model";
import { ComponentTextLabel } from "./ComponentTextLabel";
import { RichTextEditor } from "./RichTextEditor";

interface RichLabelEditorProps {
  reference: string;
  layout?: NodeLabelLayout | undefined;
  typography?: DocumentTypography | undefined;
  /** Applies each keystroke so the canvas tracks the Name while typing. */
  onChange?: ((reference: string, runs: RichTextRun[]) => void) | undefined;
  onCommit: (reference: string, runs: RichTextRun[]) => void;
  onPreviewStart?: (() => void) | undefined;
  onPreviewEnd?: (() => void) | undefined;
}

export function RichLabelEditor({
  reference,
  layout,
  typography,
  onChange,
  onCommit,
  onPreviewStart,
  onPreviewEnd,
}: RichLabelEditorProps) {
  const initialRuns = useMemo(
    () => componentLabelRuns("reference", reference, layout),
    [reference, layout],
  );
  // A live preview echoes our own edits through props. Keep Lexical mounted
  // during that round trip, but reseed it after an external rename or undo.
  const [edit, setEdit] = useState<{ seed: RichTextRun[]; draft: RichTextRun[] } | null>(null);
  const seed = edit?.seed ?? initialRuns;
  const draftRuns = edit?.draft ?? initialRuns;
  const previewing = useRef(false);
  const previewText = referenceFromRichTextRuns(draftRuns);
  // Expand the viewBox for large labels without overriding the document style.
  const previewScale = Math.max(
    1,
    effectiveNameFontSize(layout, typography) / NAME_BASE_FONT_SIZE,
  );

  const applyRuns = (runs: RichTextRun[]): void => {
    setEdit({ seed, draft: runs });
    if (!previewing.current) {
      previewing.current = true;
      onPreviewStart?.();
    }
    const composed = referenceFromRichTextRuns(runs);
    if (composed) {
      onChange?.(composed, runs);
    }
  };

  const finishPreview = (): void => {
    if (!previewing.current) {
      return;
    }
    previewing.current = false;
    onPreviewEnd?.();
  };

  return (
    <div className="rich-label-editor">
      <RichTextEditor
        key={JSON.stringify(seed)}
        initialRuns={seed}
        ariaLabel="Editable component Name"
        multiline={false}
        onChange={applyRuns}
        onFinish={(runs) => {
          setEdit(null);
          finishPreview();
          if (!runs) {
            return;
          }
          const composed = referenceFromRichTextRuns(runs);
          if (!composed) {
            return;
          }
          onCommit(composed, runs);
        }}
      />
      <svg
        className="reference-parts-preview"
        viewBox={`0 0 ${220 * previewScale} ${48 * previewScale}`}
        aria-label={`Name preview ${previewText || "empty"}`}
      >
        {draftRuns.length > 0 ? (
          <ComponentTextLabel
            kind="reference"
            text={previewText}
            point={{ x: 12 * previewScale, y: 31 * previewScale }}
            anchor="start"
            layout={{
              offset: { x: 0, y: 0 },
              hidden: false,
              ...layout,
              richText: draftRuns,
            }}
            typography={typography}
          />
        ) : null}
      </svg>
    </div>
  );
}
