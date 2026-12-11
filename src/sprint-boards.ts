import type { AtlassianClient } from "./client.js";

export interface Named {
  id: number;
  name: string;
}

export interface Sprint extends Named {
  state?: string;
  startDate?: string;
  endDate?: string;
}

export interface SprintBoard extends Named {
  sprints: Sprint[];
}

// The 400 text is not in Atlassian docs; it was observed live on sprintless team-managed boards.
// If Atlassian rewords it, the probe rethrows (fails loudly) instead of silently skipping.
const NO_SPRINTS = /^Jira API error 400:.*does not support sprints/is;

/**
 * Sprints of a board in the given state(s) (comma-separated, e.g. "active,future"),
 * or null when the board does not support sprints. Other errors propagate.
 */
export async function getSprints(client: AtlassianClient, boardId: number, state: string): Promise<Sprint[] | null> {
  try {
    const sprints: Sprint[] = [];
    for (;;) {
      const res = await client.jiraGet<{ values: Sprint[]; isLast?: boolean }>(`/rest/agile/1.0/board/${boardId}/sprint`, {
        state,
        startAt: String(sprints.length),
      });
      sprints.push(...res.values);
      // Missing isLast is treated as the last page.
      if (res.isLast !== false || res.values.length === 0) return sprints;
    }
  } catch (err) {
    if (err instanceof Error && NO_SPRINTS.test(err.message)) return null;
    throw err;
  }
}

/** Active sprints of a board, or null when the board does not support sprints. */
export function getActiveSprints(client: AtlassianClient, boardId: number): Promise<Sprint[] | null> {
  return getSprints(client, boardId, "active");
}

/** Boards of the project (first page, as returned by the Agile board list). */
export async function listProjectBoards(
  client: AtlassianClient,
  projectKey: string
): Promise<(Named & { type?: string })[]> {
  const boards = await client.jiraGet<{ values: (Named & { type?: string })[] }>("/rest/agile/1.0/board", {
    projectKeyOrId: projectKey,
  });
  return boards.values;
}

/**
 * Non-kanban boards of the project that support sprints (scrum, or team-managed "simple" with sprints enabled),
 * each with its sprints in `state` (default "active").
 */
export async function findSprintBoards(
  client: AtlassianClient,
  projectKey: string,
  state = "active"
): Promise<SprintBoard[]> {
  const result: SprintBoard[] = [];
  for (const { id, name, type } of await listProjectBoards(client, projectKey)) {
    if (type === "kanban") continue;
    const sprints = await getSprints(client, id, state);
    if (sprints) result.push({ id, name, sprints });
  }
  return result;
}
