import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestId } from "@modelcontextprotocol/sdk/types.js";
import { AtlassianClient } from "../client.js";
import { confirmWrite } from "../elicitation.js";
import { findSprintBoards, getActiveSprints, type Named } from "../sprint-boards.js";

const inputSchema = z.object({
  issueKey: z.string().regex(/^[A-Z][A-Z0-9_]+-\d+$/).describe("Jira issue key, e.g. PROJ-123"),
  boardId: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("Sprint board ID (scrum or team-managed); only needed when the project has several sprint boards"),
});

type Input = z.infer<typeof inputSchema>;

const candidates = (list: Named[]) => list.map(({ id, name }) => ({ id, name }));

export async function handleAddToActiveSprint(
  client: AtlassianClient,
  params: Input,
  server?: McpServer,
  requestId?: RequestId
): Promise<string> {
  const { issueKey } = params;

  const issue = await client.jiraGet<{ fields: { sprint?: (Named & { state?: string }) | null } }>(
    `/rest/agile/1.0/issue/${issueKey}`,
    { fields: "sprint" }
  );
  const current = issue.fields.sprint;
  if (current?.state === "active") {
    return JSON.stringify({
      ok: true,
      skipped: "already-in-sprint",
      sprint: { id: current.id, name: current.name },
    });
  }

  let boardId = params.boardId;
  let sprints: Named[];
  if (boardId === undefined) {
    const boards = await findSprintBoards(client, issueKey.split("-")[0]);
    if (boards.length === 0) {
      return JSON.stringify({ ok: true, skipped: "no-scrum-board" });
    }
    if (boards.length > 1) {
      return JSON.stringify({
        ok: false,
        reason: "multiple-scrum-boards",
        candidates: candidates(boards),
      });
    }
    boardId = boards[0].id;
    sprints = boards[0].activeSprints;
  } else {
    const active = await getActiveSprints(client, boardId);
    if (active === null) {
      return JSON.stringify({ ok: true, skipped: "no-scrum-board" });
    }
    sprints = active;
  }

  if (sprints.length !== 1) {
    return JSON.stringify({
      ok: false,
      reason: sprints.length === 0 ? "no-active-sprint" : "multiple-active-sprints",
      candidates: candidates(sprints),
    });
  }
  const sprint = sprints[0];

  if (server) {
    const summary = `Add ${issueKey} to active sprint "${sprint.name}" (ID ${sprint.id})`;
    const { confirmed } = await confirmWrite(server, "Add Issue to Active Sprint", summary, requestId);
    if (!confirmed) {
      return JSON.stringify({ ok: false, key: issueKey, message: "Issue not added to sprint — write declined by user." });
    }
  }

  await client.jiraPostNoContent(`/rest/agile/1.0/sprint/${sprint.id}/issue`, { issues: [issueKey] });

  return JSON.stringify({
    ok: true,
    key: issueKey,
    sprintId: sprint.id,
    sprintName: sprint.name,
    boardId,
  });
}

export function register(server: McpServer, client: AtlassianClient): void {
  server.registerTool(
    "jcm_addToActiveSprint",
    {
      title: "Add Issue to Active Sprint",
      description:
        "Add a Jira issue to its project's active sprint (scrum boards and team-managed boards with sprints enabled; kanban boards are ignored). No-op if the issue is already in an active sprint or the project has no sprint board (skipped: no-scrum-board). If the board or sprint is ambiguous, returns {ok:false, reason, candidates:[{id,name}]}: for reason multiple-scrum-boards retry with boardId; no-active-sprint and multiple-active-sprints need manual handling in Jira. Returns {ok, key, sprintId, sprintName, boardId} or {ok, skipped}.",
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
          text: await handleAddToActiveSprint(client, params, server, extra.requestId),
        },
      ],
    })
  );
}
