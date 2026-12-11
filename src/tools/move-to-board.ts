import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestId } from "@modelcontextprotocol/sdk/types.js";
import { AtlassianClient } from "../client.js";
import { confirmWrite } from "../elicitation.js";
import { listProjectBoards, type Named } from "../sprint-boards.js";

const inputSchema = z.object({
  issueKeys: z
    .array(z.string().regex(/^[A-Z][A-Z0-9_]+-\d+$/))
    .min(1)
    .max(50)
    .describe("Jira issue keys to move (1-50), e.g. [\"PROJ-1\", \"PROJ-2\"]"),
  boardId: z.number().int().positive().optional().describe("Board ID; give this or projectKey"),
  projectKey: z
    .string()
    .regex(/^[A-Z][A-Z0-9_]+$/)
    .optional()
    .describe("Project key; the project's single board with a kanban backlog is used"),
  to: z.enum(["board", "backlog"]).describe('"board" moves backlog issues onto the board; "backlog" moves them back'),
});

type Input = z.infer<typeof inputSchema>;

// Live reads answer "Backlogs are not supported on this board"; a third party reports
// "... board without backlog" for the writes. Other 400s rethrow (fail loudly).
const NO_BACKLOG = /^Jira API error 400:(?=.*backlog)(?=.*(?:not supported|without backlog))/is;
// Company-managed boards answer /features with this 400 (observed live).
const NOT_AGILITY = /^Jira API error 400:.*not an agility/is;
const PARTIAL_FALLBACK = "partial move: Jira returned 207 without per-issue details";

const errText = (e: unknown) =>
  typeof e === "string" ? e : e && typeof e === "object" ? Object.values(e).join(", ") : String(e);

/** Failed keys from a 207 PartialSuccessBean ({entries:[{issueId, issueKey, status, errors}]}); never throws. */
export function parseFailures(body: unknown, issueKeys: string[]): { key: string; error: string }[] {
  const entries = (body as { entries?: unknown } | null)?.entries;
  const failed: { key: string; error: string }[] = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e.issueKey !== "string") continue;
    const errors: string[] = Array.isArray(e.errors) ? e.errors.map(errText) : [];
    if (errors.length === 0 && !(typeof e.status === "number" && e.status >= 400)) continue;
    failed.push({ key: e.issueKey, error: errors.length > 0 ? errors.join("; ") : `HTTP ${e.status}` });
  }
  return failed.length > 0 ? failed : issueKeys.map((key) => ({ key, error: PARTIAL_FALLBACK }));
}

async function hasBacklog(client: AtlassianClient, id: number, type?: string): Promise<boolean> {
  let features: { feature?: string; state?: string }[] = [];
  try {
    features =
      (await client.jiraGet<{ features?: typeof features }>(`/rest/agile/1.0/board/${id}/features`)).features ?? [];
  } catch (err) {
    if (!(err instanceof Error && NOT_AGILITY.test(err.message))) throw err;
  }
  const state = (key: string) => features.find((f) => f.feature === key)?.state;
  const backlog = state("jsw.agility.backlog");
  // Team-managed: backlog on and sprints off.
  if (backlog !== undefined) return backlog === "ENABLED" && state("jsw.agility.sprints") !== "ENABLED";
  // Company-managed kanban: backlog read succeeds.
  if (type !== "kanban") return false;
  try {
    await client.jiraGet(`/rest/software/1.0/board/${id}/backlog/approximate-count`);
    return true;
  } catch (err) {
    if (err instanceof Error && NO_BACKLOG.test(err.message)) return false;
    throw err;
  }
}

/** Non-scrum boards of the project with a kanban backlog. */
async function findBacklogBoards(client: AtlassianClient, projectKey: string): Promise<Named[]> {
  const result: Named[] = [];
  for (const { id, name, type } of await listProjectBoards(client, projectKey)) {
    if (type === "scrum") continue;
    if (await hasBacklog(client, id, type)) result.push({ id, name });
  }
  return result;
}

export async function handleMoveToBoard(
  client: AtlassianClient,
  params: Input,
  server?: McpServer,
  requestId?: RequestId
): Promise<string> {
  const { issueKeys, projectKey, to } = params;
  if ((params.boardId === undefined) === (projectKey === undefined)) {
    throw new Error("Provide exactly one of boardId or projectKey");
  }

  let boardId = params.boardId;
  if (boardId === undefined) {
    const boards = await findBacklogBoards(client, projectKey!);
    if (boards.length === 0) return JSON.stringify({ ok: true, skipped: "no-backlog" });
    if (boards.length > 1) return JSON.stringify({ ok: false, reason: "multiple-boards", candidates: boards });
    boardId = boards[0].id;
  }

  if (server) {
    const summary = `Move ${issueKeys.join(", ")} to the ${to} of board ${boardId}`;
    const { confirmed } = await confirmWrite(server, "Move Issues Between Backlog and Board", summary, requestId);
    if (!confirmed) {
      return JSON.stringify({ ok: false, keys: issueKeys, message: "Issues not moved — write declined by user." });
    }
  }

  const path = to === "board" ? `/rest/agile/1.0/board/${boardId}/issue` : `/rest/agile/1.0/backlog/${boardId}/issue`;
  let res: { status: number; body: unknown };
  try {
    res = await client.jiraPostStatus(path, { issues: issueKeys });
  } catch (err) {
    if (err instanceof Error && NO_BACKLOG.test(err.message)) return JSON.stringify({ ok: true, skipped: "no-backlog" });
    throw err;
  }

  if (res.status === 207) {
    return JSON.stringify({ ok: false, boardId, failed: parseFailures(res.body, issueKeys) });
  }
  return JSON.stringify({ ok: true, keys: issueKeys, boardId, to });
}

export function register(server: McpServer, client: AtlassianClient): void {
  server.registerTool(
    "jcm_moveToBoard",
    {
      title: "Move Issues Between Backlog and Board",
      description:
        'Move 1-50 Jira issues between a kanban backlog and the board (to: "board" | "backlog"). Give boardId, or projectKey to find the board with a backlog (team-managed with backlog on and sprints off, or company-managed kanban with a backlog). Returns {ok, keys, boardId, to}; {ok: false, boardId, failed: [{key, error}]} on partial failure; {ok: true, skipped: "no-backlog"}; or {ok: false, reason: "multiple-boards", candidates} (pass boardId then).',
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
          text: await handleMoveToBoard(client, params, server, extra.requestId),
        },
      ],
    })
  );
}
