import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../src/client.js";
import type { Config } from "../src/config.js";
import { findSprintBoards, getActiveSprints } from "../src/sprint-boards.js";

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

  describe("findSprintBoards", () => {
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
        { id: 1, name: "Scrum", activeSprints: [] },
        { id: 8, name: "LC board", activeSprints: [{ id: 1353, name: "LC Sprint" }] },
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
