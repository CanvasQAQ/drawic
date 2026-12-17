import React, { type SVGProps } from "react";
import { componentLabelStyle } from "../../core/labels";
import { componentLabelRuns } from "../../core/richText";
import { RichTextTspans } from "./RichTextTspans";
import type {
  DocumentTypography,
  LabelTextAnchor,
  NodeLabelKind,
  NodeLabelLayout,
  Point,
} from "../../core/model";

interface ComponentTextLabelProps
  extends Omit<SVGProps<SVGTextElement>, "textAnchor" | "x" | "y"> {
  kind: NodeLabelKind;
  text: string;
  point: Point;
  anchor: LabelTextAnchor;
  layout?: NodeLabelLayout | undefined;
  typography?: DocumentTypography | undefined;
}

export function ComponentTextLabel({
  kind,
  text,
  point,
  anchor,
  layout,
  typography,
  ...props
}: ComponentTextLabelProps) {
  const { fontFamily, fontSize, color } = componentLabelStyle(kind, layout, typography);

  return (
    <text
      {...props}
      className={`${kind === "reference" ? "component-reference" : "component-value"}${props.className ? ` ${props.className}` : ""}`}
      x={point.x}
      y={point.y}
      textAnchor={anchor}
      fontFamily={fontFamily}
      fontSize={fontSize}
      style={{ fontSynthesis: "style weight", ...props.style }}
      fill={color}
      data-label-kind={kind}
      data-label-placement={layout?.placement ?? "legacy"}
    >
      <RichTextTspans runs={componentLabelRuns(kind, text, layout)} baseFontSize={fontSize} />
    </text>
  );
}
