import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../../src/client.js";
import type { Config } from "../../src/config.js";
import { handleListSprints } from "../../src/tools/list-sprints.js";

const testConfig: Config = {
  siteUrl: "https://test.atlassian.net",
  email: "user@test.com",
  apiToken: "test-token",
  cloudId: "test-cloud-id",
};

const json = (body: unknown) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(body),
  json: async () => body,
});

const noSprints = () => ({
  ok: false,
  status: 400,
  text: async () => JSON.stringify({ errorMessages: ["The board does not support sprints"], errors: {} }),
});

const active = {
  id: 1353,
  name: "LC Sprint 1",
  state: "active",
  startDate: "2026-12-01T09:00:00.000Z",
  endDate: "2026-12-14T17:00:00.000Z",
  originBoardId: 8,
  goal: "ship",
  self: "https://test.atlassian.net/rest/agile/1.0/sprint/1353",
};
const future = { id: 1354, name: "LC Sprint 2", state: "future", originBoardId: 8 };

describe("jcm_listSprints", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let client: AtlassianClient;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    client = new AtlassianClient(testConfig);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists active and future sprints of the project's sprint board by default", async () => {
    fetchSpy
      .mockResolvedValueOnce(json({ values: [{ id: 8, name: "LC board", type: "simple" }, { id: 3, name: "K", type: "kanban" }] }))
      .mockResolvedValueOnce(json({ values: [active, future] }));

    const result = JSON.parse(await handleListSprints(client, { projectKey: "LC" }));

    expect(result).toEqual([
      { id: 1353, name: "LC Sprint 1", state: "active", startDate: active.startDate, endDate: active.endDate, boardId: 8 },
      { id: 1354, name: "LC Sprint 2", state: "future", boardId: 8 },
    ]);
    const probe = new URL(fetchSpy.mock.calls[1][0]);
    expect(probe.pathname).toBe("/rest/agile/1.0/board/8/sprint");
    expect(probe.searchParams.get("state")).toBe("active,future");
  });

  it("uses an explicit boardId and state without listing boards", async () => {
    fetchSpy.mockResolvedValueOnce(json({ values: [future] }));

    const result = JSON.parse(await handleListSprints(client, { boardId: 9, state: "future" }));

    expect(result).toEqual([{ id: 1354, name: "LC Sprint 2", state: "future", boardId: 9 }]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const url = new URL(fetchSpy.mock.calls[0][0]);
    expect(url.pathname).toBe("/rest/agile/1.0/board/9/sprint");
    expect(url.searchParams.get("state")).toBe("future");
  });

  it("returns candidates when the project has several sprint boards", async () => {
    fetchSpy
      .mockResolvedValueOnce(json({ values: [{ id: 1, name: "A", type: "scrum" }, { id: 2, name: "B", type: "simple" }] }))
      .mockResolvedValueOnce(json({ values: [] }))
      .mockResolvedValueOnce(json({ values: [future] }));

    const result = JSON.parse(await handleListSprints(client, { projectKey: "LC" }));

    expect(result).toEqual({
      ok: false,
      reason: "multiple-scrum-boards",
      candidates: [{ id: 1, name: "A" }, { id: 2, name: "B" }],
    });
  });

  it("skips when the project has no sprint board", async () => {
    fetchSpy
      .mockResolvedValueOnce(json({ values: [{ id: 4, name: "DS", type: "simple" }] }))
      .mockResolvedValueOnce(noSprints());

    expect(JSON.parse(await handleListSprints(client, { projectKey: "DS" }))).toEqual({
      ok: true,
      skipped: "no-scrum-board",
    });
  });

  it("skips when the explicit board does not support sprints", async () => {
    fetchSpy.mockResolvedValueOnce(noSprints());

    expect(JSON.parse(await handleListSprints(client, { boardId: 4 }))).toEqual({
      ok: true,
      skipped: "no-scrum-board",
    });
  });

  it.each([
    ["neither", {}],
    ["both", { projectKey: "LC", boardId: 8 }],
  ])("rejects %s projectKey and boardId", async (_name, params) => {
    await expect(handleListSprints(client, params)).rejects.toThrow("exactly one of projectKey or boardId");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
