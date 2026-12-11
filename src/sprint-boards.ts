import type { AtlassianClient } from "./client.js";

export interface Named {
  id: number;
  name: string;
}

export interface SprintBoard extends Named {
  activeSprints: Named[];
}

// The 400 text is not in Atlassian docs; it was observed live on sprintless team-managed boards.
// If Atlassian rewords it, the probe rethrows (fails loudly) instead of silently skipping.
const NO_SPRINTS = /^Jira API error 400:.*does not support sprints/is;

/** Active sprints of a board, or null when the board does not support sprints. Other errors propagate. */
export async function getActiveSprints(client: AtlassianClient, boardId: number): Promise<Named[] | null> {
  try {
    const res = await client.jiraGet<{ values: Named[] }>(`/rest/agile/1.0/board/${boardId}/sprint`, {
      state: "active",
    });
    return res.values;
  } catch (err) {
    if (err instanceof Error && NO_SPRINTS.test(err.message)) return null;
    throw err;
  }
}

/** Non-kanban boards of the project that support sprints (scrum, or team-managed "simple" with sprints enabled). */
export async function findSprintBoards(client: AtlassianClient, projectKey: string): Promise<SprintBoard[]> {
  const boards = await client.jiraGet<{ values: (Named & { type?: string })[] }>("/rest/agile/1.0/board", {
    projectKeyOrId: projectKey,
  });
  const result: SprintBoard[] = [];
  for (const { id, name, type } of boards.values) {
    if (type === "kanban") continue;
    const activeSprints = await getActiveSprints(client, id);
    if (activeSprints) result.push({ id, name, activeSprints });
  }
  return result;
}
