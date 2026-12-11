import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AtlassianClient } from "../client.js";
import { findSprintBoards, getSprints, type Sprint } from "../sprint-boards.js";

const inputSchema = z.object({
  projectKey: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]+$/)
    .optional()
    .describe("Jira project key, e.g. PROJ. Pass this or boardId, not both"),
  boardId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Sprint board ID; needed when the project has several sprint boards"),
  state: z
    .string()
    .regex(/^(active|future|closed)(,(active|future|closed))*$/)
    .optional()
    .describe('Comma-separated sprint states (active, future, closed). Default "active,future"'),
});

type Input = z.infer<typeof inputSchema>;

const lean = (sprints: Sprint[], boardId: number) =>
  sprints.map(({ id, name, state, startDate, endDate }) => ({ id, name, state, startDate, endDate, boardId }));

export async function handleListSprints(client: AtlassianClient, params: Input): Promise<string> {
  const { projectKey, boardId } = params;
  if ((projectKey === undefined) === (boardId === undefined)) {
    throw new Error("Pass exactly one of projectKey or boardId.");
  }
  const state = params.state ?? "active,future";
  const skipped = JSON.stringify({ ok: true, skipped: "no-scrum-board" });

  if (boardId !== undefined) {
    const sprints = await getSprints(client, boardId, state);
    return sprints === null ? skipped : JSON.stringify(lean(sprints, boardId));
  }

  const boards = await findSprintBoards(client, projectKey!, state);
  if (boards.length === 0) return skipped;
  if (boards.length > 1) {
    return JSON.stringify({
      ok: false,
      reason: "multiple-scrum-boards",
      candidates: boards.map(({ id, name }) => ({ id, name })),
    });
  }
  return JSON.stringify(lean(boards[0].sprints, boards[0].id));
}

export function register(server: McpServer, client: AtlassianClient): void {
  server.registerTool(
    "jcm_listSprints",
    {
      title: "List Sprints",
      description:
        'List sprints of a project\'s sprint board (scrum or team-managed with sprints; kanban boards are ignored) or of an explicit boardId. Pass exactly one of projectKey or boardId. state defaults to "active,future". Returns [{id, name, state, startDate?, endDate?, boardId}]; {ok:true, skipped:"no-scrum-board"} when there is no sprint board; {ok:false, reason:"multiple-scrum-boards", candidates:[{id,name}]} when the project has several (retry with boardId). Use the id with jcm_moveToSprint.',
      inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params: Input) => ({
      content: [{ type: "text" as const, text: await handleListSprints(client, params) }],
    })
  );
}
