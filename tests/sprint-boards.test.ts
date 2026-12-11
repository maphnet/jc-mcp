import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../src/client.js";
import type { Config } from "../src/config.js";
import { findSprintBoards, getActiveSprints, getSprints } from "../src/sprint-boards.js";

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

const fail = (status: number, message: string) => ({
  ok: false,
  status,
  text: async () => JSON.stringify({ errorMessages: [message], errors: {} }),
});

const noSprints = () => fail(400, "The board does not support sprints");

describe("sprint-boards", () => {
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

  describe("getActiveSprints", () => {
    it("returns the active sprints of the board", async () => {
      fetchSpy.mockResolvedValueOnce(json({ values: [{ id: 42, name: "Sprint 42" }] }));

      expect(await getActiveSprints(client, 8)).toEqual([{ id: 42, name: "Sprint 42" }]);
      expect(fetchSpy.mock.calls[0][0]).toContain("/rest/agile/1.0/board/8/sprint");
      expect(fetchSpy.mock.calls[0][0]).toContain("state=active");
    });

    it("returns null when the board does not support sprints", async () => {
      fetchSpy.mockResolvedValueOnce(noSprints());

      expect(await getActiveSprints(client, 4)).toBeNull();
    });

    it("matches the message case-insensitively", async () => {
      fetchSpy.mockResolvedValueOnce(fail(400, "THE BOARD DOES NOT SUPPORT SPRINTS"));

      expect(await getActiveSprints(client, 4)).toBeNull();
    });

    it("rethrows other 400 errors", async () => {
      fetchSpy.mockResolvedValueOnce(fail(400, "Invalid state value"));

      await expect(getActiveSprints(client, 4)).rejects.toThrow("Jira API error 400");
    });

    it("rethrows non-400 errors even with the same message", async () => {
      fetchSpy.mockResolvedValueOnce(fail(500, "The board does not support sprints"));

      await expect(getActiveSprints(client, 4)).rejects.toThrow("Jira API error 500");
    });

    it("rethrows auth errors", async () => {
      fetchSpy.mockResolvedValueOnce(fail(401, "Unauthorized"));

      await expect(getActiveSprints(client, 4)).rejects.toThrow("Jira API error 401");
    });
  });

  describe("getSprints", () => {
    it("queries the given state and returns sprints with dates", async () => {
      const sprint = { id: 1353, name: "S1", state: "active", startDate: "2026-12-01T00:00:00.000Z", endDate: "2026-12-14T00:00:00.000Z" };
      fetchSpy.mockResolvedValueOnce(json({ values: [sprint] }));

      expect(await getSprints(client, 8, "active,future")).toEqual([sprint]);
      const url = new URL(fetchSpy.mock.calls[0][0]);
      expect(url.pathname).toBe("/rest/agile/1.0/board/8/sprint");
      expect(url.searchParams.get("state")).toBe("active,future");
    });

    it("follows isLast across pages using startAt", async () => {
      const a = { id: 1, name: "A" };
      const b = { id: 2, name: "B" };
      fetchSpy
        .mockResolvedValueOnce(json({ values: [a], isLast: false }))
        .mockResolvedValueOnce(json({ values: [b], isLast: true }));

      expect(await getSprints(client, 8, "future")).toEqual([a, b]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(new URL(fetchSpy.mock.calls[0][0]).searchParams.get("startAt")).toBe("0");
      expect(new URL(fetchSpy.mock.calls[1][0]).searchParams.get("startAt")).toBe("1");
    });

    it("returns null when the board does not support sprints", async () => {
      fetchSpy.mockResolvedValueOnce(noSprints());

      expect(await getSprints(client, 4, "future")).toBeNull();
    });
  });

  describe("findSprintBoards", () => {
    it("passes the requested state to the sprint probe", async () => {
      fetchSpy
        .mockResolvedValueOnce(json({ values: [{ id: 8, name: "LC board", type: "simple" }] }))
        .mockResolvedValueOnce(json({ values: [{ id: 1354, name: "Next", state: "future" }] }));

      const boards = await findSprintBoards(client, "LC", "active,future");

      expect(boards).toEqual([{ id: 8, name: "LC board", sprints: [{ id: 1354, name: "Next", state: "future" }] }]);
      expect(new URL(fetchSpy.mock.calls[1][0]).searchParams.get("state")).toBe("active,future");
    });

    it("lists boards without a type filter and keeps scrum and sprint-capable simple boards", async () => {
      fetchSpy
        .mockResolvedValueOnce(
          json({
            values: [
              { id: 1, name: "Scrum", type: "scrum" },
              { id: 8, name: "LC board", type: "simple" },
              { id: 4, name: "DS board", type: "simple" },
            ],
          })
        )
        .mockResolvedValueOnce(json({ values: [] }))
        .mockResolvedValueOnce(json({ values: [{ id: 1353, name: "LC Sprint" }] }))
        .mockResolvedValueOnce(noSprints());

      const boards = await findSprintBoards(client, "LC");

      expect(boards).toEqual([
        { id: 1, name: "Scrum", sprints: [] },
        { id: 8, name: "LC board", sprints: [{ id: 1353, name: "LC Sprint" }] },
      ]);
      const listUrl = fetchSpy.mock.calls[0][0];
      expect(listUrl).toContain("/rest/agile/1.0/board");
      expect(listUrl).toContain("projectKeyOrId=LC");
      expect(listUrl).not.toContain("type=");
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    });

    it("excludes kanban boards without probing them", async () => {
      fetchSpy.mockResolvedValueOnce(json({ values: [{ id: 3, name: "Kanban", type: "kanban" }] }));

      expect(await findSprintBoards(client, "KB")).toEqual([]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("propagates probe errors other than 'does not support sprints'", async () => {
      fetchSpy
        .mockResolvedValueOnce(json({ values: [{ id: 8, name: "LC board", type: "simple" }] }))
        .mockResolvedValueOnce(fail(503, "Service Unavailable"));

      await expect(findSprintBoards(client, "LC")).rejects.toThrow("Jira API error 503");
    });
  });
});
