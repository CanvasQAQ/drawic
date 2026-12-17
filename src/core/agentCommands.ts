import { z } from "zod";
import { id, grid as point, pin as endpoint, rotation } from "./agentFields";
import { layoutOperations } from "./agentLayout";
import { deviceFields, objectOperations } from "./agentObjects";
import { readFields } from "./agentRead";
import { wiringOperations } from "./agentWiring";

export { readFields };

const writeFields = {
  sessionId: id,
  expectedRevision: z.number().int().nonnegative(),
  requestId: id,
  pageId: id,
};
export const undoFields = {
  ...writeFields,
  targetRequestId: id.describe("Original requestId of the latest committed edit_page."),
};
export const editFields = {
  ...writeFields,
  dryRun: z
    .boolean()
    .optional()
    .describe("Preview changes, newly open ends and ERC without changing history or revision."),
  operations: z
    .array(
      z.discriminatedUnion("type", [
        z
          .object({
            type: z.literal("place"),
            id,
            symbolId: id,
            x: point,
            y: point,
            ...deviceFields,
            rotation: rotation.optional(),
            mirrored: z.boolean().optional(),
            mirroredVertically: z.boolean().optional(),
          })
          .strict(),
        z
          .object({
            type: z.literal("transform"),
            id,
            x: point.optional(),
            y: point.optional(),
            rotation: rotation.optional(),
            mirrored: z.boolean().optional(),
            mirroredVertically: z.boolean().optional(),
          })
          .strict(),
        z.object({ type: z.literal("connect"), id, start: endpoint, end: endpoint }).strict(),
        ...objectOperations,
        ...wiringOperations,
        ...layoutOperations,
      ]),
    )
    .min(1)
    .max(32),
};
export const agentRequest = z.discriminatedUnion("tool", [
  z.object({ tool: z.literal("read_page"), ...readFields }).strict(),
  z.object({ tool: z.literal("edit_page"), ...editFields }).strict(),
  z.object({ tool: z.literal("undo_edit"), ...undoFields }).strict(),
]);
export type AgentRequest = z.infer<typeof agentRequest>;
