import React, { type ReactNode } from "react";
import { richTextSpans } from "../../core/richText";
import type { RichTextRun } from "../../core/model";

/**
 * Nested SVG tspans for one line of rich text. The parent text/tspan supplies
 * the baseline; script runs shift and then reset dy so following runs stay on
 * the line baseline.
 */
export function RichTextTspans({
  runs,
  baseFontSize,
}: {
  runs: readonly RichTextRun[];
  baseFontSize: number;
}): ReactNode {
  return (
    <>
      {richTextSpans(runs, baseFontSize).map((span, index) => (
        <tspan
          key={index}
          data-rich-role={span.role}
          fontWeight={span.fontWeight}
          fontStyle={span.fontStyle}
          fontSize={span.fontSize}
          dx={span.dx || undefined}
          dy={span.dy || undefined}
          fill={span.color}
        >
          {span.text}
        </tspan>
      ))}
    </>
  );
}
