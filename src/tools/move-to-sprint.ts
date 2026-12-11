import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestId } from "@modelcontextprotocol/sdk/types.js";
import { AtlassianClient } from "../client.js";
import { confirmWrite } from "../elicitation.js";

const inputSchema = z.object({
  issueKeys: z
    .array(z.string().regex(/^[A-Z][A-Z0-9_]+-\d+$/))
    .min(1)
    .max(50)
    .describe("Jira issue keys to move (1-50), e.g. [\"PROJ-1\", \"PROJ-2\"]"),
  sprintId: z
    .union([z.number().int().positive(), z.literal("backlog")])
    .describe('Target sprint ID (from jcm_listSprints), or "backlog" to remove the issues from their sprint'),
});

type Input = z.infer<typeof inputSchema>;

export async function handleMoveToSprint(
  client: AtlassianClient,
  params: Input,
  server?: McpServer,
  requestId?: RequestId
): Promise<string> {
  const { issueKeys, sprintId } = params;

  if (server) {
    const target = sprintId === "backlog" ? "the backlog" : `sprint ${sprintId}`;
    const summary = `Move ${issueKeys.join(", ")} to ${target}`;
    const { confirmed } = await confirmWrite(server, "Move Issues to Sprint", summary, requestId);
    if (!confirmed) {
      return JSON.stringify({ ok: false, keys: issueKeys, message: "Issues not moved — write declined by user." });
    }
  }

  const path = sprintId === "backlog" ? "/rest/agile/1.0/backlog/issue" : `/rest/agile/1.0/sprint/${sprintId}/issue`;
  await client.jiraPostNoContent(path, { issues: issueKeys });

  return JSON.stringify({ ok: true, keys: issueKeys, sprintId });
}

export function register(server: McpServer, client: AtlassianClient): void {
  server.registerTool(
    "jcm_moveToSprint",
    {
      title: "Move Issues to Sprint",
      description:
        'Move one or more Jira issues (max 50) to a sprint by ID (get IDs from jcm_listSprints), or to the backlog with sprintId "backlog". Jira rejects closed sprints and sub-tasks. Returns {ok, keys, sprintId}.',
      inputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params: Input, extra) => ({
      content: [
        {
          type: "text" as const,
          text: await handleMoveToSprint(client, params, server, extra.requestId),
        },
      ],
    })
  );
}
