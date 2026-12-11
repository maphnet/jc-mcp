import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AtlassianClient } from "../client.js";
import { adfToMarkdown } from "../adf-to-markdown.js";
import type { LeanIssue, LeanComment, LeanSprint } from "../types.js";
import { toLeanParent } from "../lean-parent.js";

const ISSUE_FIELDS = [
  "summary",
  "description",
  "status",
  "issuetype",
  "parent",
  "priority",
  "assignee",
  "reporter",
  "labels",
  "created",
  "updated",
  "comment",
  "attachment",
].join(",");

/** The issue's active sprint, else a future one, else the most recently completed (id as tiebreak), else null. */
function toLeanSprint(value: unknown): LeanSprint | null {
  // Ignore non-object entries so a malformed value can never fail the read.
  const sprints = Array.isArray(value) ? value.filter((s: any) => s && typeof s === "object" && typeof s.id === "number") : [];
  if (sprints.length === 0) return null;
  const latest = (list: any[]) => {
    const time = (s: any) => {
      const t = Date.parse(s.completeDate ?? s.endDate ?? "");
      return Number.isNaN(t) ? -Infinity : t;
    };
    return list.reduce((a, b) => (time(b) > time(a) || (time(b) === time(a) && b.id > a.id) ? b : a));
  };
  const future = sprints.filter((s: any) => s.state === "future");
  const pick =
    sprints.find((s: any) => s.state === "active") ??
    (future.length ? latest(future) : latest(sprints));
  return { id: pick.id, name: pick.name ?? "", state: pick.state ?? "" };
}

const inputSchema = z.object({
  issueKey: z.string().regex(/^[A-Z][A-Z0-9_]+-\d+$/).describe("Jira issue key, e.g. PROJ-123"),
});

type Input = z.infer<typeof inputSchema>;

export async function handleGetIssue(
  client: AtlassianClient,
  params: Input
): Promise<string> {
  let sprintField: string | null = null;
  try {
    sprintField = await client.getSprintFieldId();
  } catch {
    // A failed Sprint field lookup must never fail the read; it is retried on the next call.
  }

  const raw = await client.jiraGet<Record<string, any>>(
    `/rest/api/3/issue/${params.issueKey}`,
    { fields: sprintField ? `${ISSUE_FIELDS},${sprintField}` : ISSUE_FIELDS }
  );

  const fields = raw.fields ?? {};

  const comments: LeanComment[] = (
    fields.comment?.comments ?? []
  ).map((c: any) => ({
    id: c.id,
    author: c.author?.displayName ?? "Unknown",
    authorAccountId: c.author?.accountId ?? null,
    body: c.body ? adfToMarkdown(c.body) : "",
    created: c.created ?? "",
    updated: c.updated ?? "",
  }));

  const updated: string = fields.updated ?? "";

  const lean: LeanIssue = {
    key: raw.key,
    url: `${client.getSiteUrl()}/browse/${raw.key}`,
    summary: fields.summary ?? "",
    description: fields.description
      ? adfToMarkdown(fields.description)
      : null,
    status: fields.status?.name ?? "",
    type: fields.issuetype?.name ?? "",
    parent: toLeanParent(fields.parent),
    sprint: sprintField ? toLeanSprint(fields[sprintField]) : null,
    priority: fields.priority?.name ?? "",
    assignee: fields.assignee?.displayName ?? null,
    reporter: fields.reporter
      ? { displayName: fields.reporter.displayName ?? "", accountId: fields.reporter.accountId ?? "" }
      : null,
    labels: fields.labels ?? [],
    created: fields.created ?? "",
    updated,
    updatedJql: await client.toJqlDate(updated),
    comments,
    attachments: (fields.attachment ?? []).map((attachment: any) => ({
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      size: attachment.size,
      content: attachment.content,
    })),
  };

  return JSON.stringify(lean);
}

export function register(server: McpServer, client: AtlassianClient): void {
  server.registerTool(
    "jcm_getIssue",
    {
      title: "Get Jira Issue",
      description:
        "Fetch a Jira issue by key. Returns lean fields: key, url (browse link), summary, description (markdown), status, type, parent ({key, summary, type} or null), sprint ({id, name, state}: the active sprint, else the latest; null if none or unavailable), priority, assignee, reporter ({displayName, accountId} or null), labels, created (ISO), updated (ISO), updatedJql (updated floored to the minute in your Jira timezone, for JQL `updated > \"...\"` polling; at-least-once, dedupe; null if unavailable), comments (id, author, authorAccountId, body, created, updated), attachments (id, filename, mimeType, size, content URL). Attachment content URLs require Jira authentication.",
      inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (params: Input) => ({
      content: [{ type: "text" as const, text: await handleGetIssue(client, params) }],
    })
  );
}
