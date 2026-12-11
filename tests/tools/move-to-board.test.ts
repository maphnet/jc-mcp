import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../../src/client.js";
import type { Config } from "../../src/config.js";
import { handleMoveToBoard, parseFailures } from "../../src/tools/move-to-board.js";

const testConfig: Config = {
  siteUrl: "https://test.atlassian.net",
  email: "user@test.com",
  apiToken: "test-token",
  cloudId: "test-cloud-id",
};

const res = (status: number, body?: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (body === undefined ? "" : JSON.stringify(body)),
  json: async () => body,
});

const features = (backlog: string, sprints: string) =>
  res(200, {
    features: [
      { feature: "jsw.agility.backlog", state: backlog },
      { feature: "jsw.agility.sprints", state: sprints },
    ],
  });

const notAgility = (id: number) =>
  res(400, { errorMessages: [`Board with id ${id} is not an agility (Team-managed project) board.`] });

const noBacklog = () => res(400, { errorMessages: ["Backlogs are not supported on this board"], errors: {} });

describe("jcm_moveToBoard", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let client: AtlassianClient;

  // Answers each request by URL path; unexpected paths fail the test.
  const route = (table: Record<string, ReturnType<typeof res>>) =>
    fetchSpy.mockImplementation(async (url: string) => {
      const hit = table[new URL(url).pathname];
      if (!hit) throw new Error(`unexpected fetch ${url}`);
      return hit;
    });
  const posts = () => fetchSpy.mock.calls.filter(([, opts]) => opts.method === "POST");

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    client = new AtlassianClient(testConfig);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("moves issues onto the board with one POST", async () => {
    fetchSpy.mockResolvedValueOnce(res(204));

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1", "JC-2"], boardId: 7, to: "board" }));

    expect(result).toEqual({ ok: true, keys: ["JC-1", "JC-2"], boardId: 7, to: "board" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://test.atlassian.net/rest/agile/1.0/board/7/issue");
    expect(opts.method).toBe("POST");
    expect(JSON.parse(opts.body)).toEqual({ issues: ["JC-1", "JC-2"] });
  });

  it("moves issues to the backlog", async () => {
    fetchSpy.mockResolvedValueOnce(res(204));

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1"], boardId: 7, to: "backlog" }));

    expect(result).toEqual({ ok: true, keys: ["JC-1"], boardId: 7, to: "backlog" });
    expect(fetchSpy.mock.calls[0][0]).toBe("https://test.atlassian.net/rest/agile/1.0/backlog/7/issue");
  });

  it("returns the failed keys from a 207 PartialSuccessBean", async () => {
    fetchSpy.mockResolvedValueOnce(
      res(207, {
        entries: [
          { issueId: 10001, issueKey: "JC-1", status: 204, errors: [] },
          { issueId: 10002, issueKey: "JC-2", status: 400, errors: ["Issue JC-2 is a sub-task", "second"] },
          { issueId: 10003, issueKey: "JC-3", status: 403 },
        ],
      })
    );

    const result = JSON.parse(
      await handleMoveToBoard(client, { issueKeys: ["JC-1", "JC-2", "JC-3"], boardId: 7, to: "board" })
    );

    expect(result).toEqual({
      ok: false,
      boardId: 7,
      failed: [
        { key: "JC-2", error: "Issue JC-2 is a sub-task; second" },
        { key: "JC-3", error: "HTTP 403" },
      ],
    });
  });

  it("marks every key failed when a 207 has no per-issue details", () => {
    const fallback = "partial move: Jira returned 207 without per-issue details";
    for (const body of [null, "x", {}, { entries: [] }, { entries: [{ issueKey: "JC-1", status: 204 }] }]) {
      expect(parseFailures(body, ["JC-1", "JC-2"])).toEqual([
        { key: "JC-1", error: fallback },
        { key: "JC-2", error: fallback },
      ]);
    }
  });

  it("returns skipped no-backlog when the write answers 400 Backlogs are not supported", async () => {
    fetchSpy.mockResolvedValueOnce(noBacklog());

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1"], boardId: 7, to: "backlog" }));

    expect(result).toEqual({ ok: true, skipped: "no-backlog" });
  });

  it("rethrows other 400s", async () => {
    fetchSpy.mockResolvedValueOnce(res(400, { errorMessages: ["Issue does not exist"] }));

    await expect(handleMoveToBoard(client, { issueKeys: ["JC-1"], boardId: 7, to: "board" })).rejects.toThrow(
      "Jira API error 400"
    );
  });

  it("requires exactly one of boardId or projectKey", async () => {
    await expect(handleMoveToBoard(client, { issueKeys: ["JC-1"], to: "board" })).rejects.toThrow(
      "exactly one of boardId or projectKey"
    );
    await expect(
      handleMoveToBoard(client, { issueKeys: ["JC-1"], boardId: 7, projectKey: "JC", to: "board" })
    ).rejects.toThrow("exactly one of boardId or projectKey");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("asks for confirmation with the requestId and does not POST when declined", async () => {
    vi.stubEnv("JCM_CONFIRM_WRITES", "true");
    const server = { server: { elicitInput: vi.fn().mockResolvedValue({ action: "decline" }) } };

    const result = JSON.parse(
      await handleMoveToBoard(client, { issueKeys: ["JC-1"], boardId: 7, to: "board" }, server as never, 7)
    );

    expect(result).toMatchObject({ ok: false, keys: ["JC-1"] });
    expect(server.server.elicitInput.mock.calls[0][1]).toEqual({ relatedRequestId: 7 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("finds the single team-managed board with backlog on and sprints off", async () => {
    route({
      "/rest/agile/1.0/board": res(200, { values: [{ id: 212, name: "JC board", type: "simple" }] }),
      "/rest/agile/1.0/board/212/features": features("ENABLED", "DISABLED"),
      "/rest/agile/1.0/board/212/issue": res(204),
    });

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1"], projectKey: "JC", to: "board" }));

    expect(result).toEqual({ ok: true, keys: ["JC-1"], boardId: 212, to: "board" });
    expect(posts()).toHaveLength(1);
  });

  it("returns candidates and does not write when several boards qualify", async () => {
    route({
      "/rest/agile/1.0/board": res(200, {
        values: [
          { id: 212, name: "Team", type: "simple" },
          { id: 104, name: "Kanban", type: "kanban" },
        ],
      }),
      "/rest/agile/1.0/board/212/features": features("ENABLED", "DISABLED"),
      "/rest/agile/1.0/board/104/features": notAgility(104),
      "/rest/software/1.0/board/104/backlog/approximate-count": res(200, { count: 3 }),
    });

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1"], projectKey: "JC", to: "board" }));

    expect(result).toEqual({
      ok: false,
      reason: "multiple-boards",
      candidates: [
        { id: 212, name: "Team" },
        { id: 104, name: "Kanban" },
      ],
    });
    expect(posts()).toHaveLength(0);
  });

  it("returns skipped no-backlog when no board qualifies, without probing scrum boards", async () => {
    route({
      "/rest/agile/1.0/board": res(200, {
        values: [
          { id: 1, name: "Sprints on", type: "simple" },
          { id: 2, name: "Backlog off", type: "simple" },
          { id: 3, name: "Scrum", type: "scrum" },
          { id: 4, name: "Company kanban", type: "kanban" },
        ],
      }),
      "/rest/agile/1.0/board/1/features": features("ENABLED", "ENABLED"),
      "/rest/agile/1.0/board/2/features": features("DISABLED", "DISABLED"),
      "/rest/agile/1.0/board/4/features": notAgility(4),
      "/rest/software/1.0/board/4/backlog/approximate-count": noBacklog(),
    });

    const result = JSON.parse(await handleMoveToBoard(client, { issueKeys: ["JC-1"], projectKey: "JC", to: "board" }));

    expect(result).toEqual({ ok: true, skipped: "no-backlog" });
    expect(posts()).toHaveLength(0);
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes("/board/3/"))).toBe(false);
  });
});
