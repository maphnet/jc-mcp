import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../../src/client.js";
import type { Config } from "../../src/config.js";

const testConfig: Config = {
  siteUrl: "https://test.atlassian.net",
  email: "user@test.com",
  apiToken: "test-token",
  cloudId: "test-cloud-id",
};

describe("jcm_searchIssues", () => {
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

  it("searches with JQL and returns lean results", async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          issues: [
            {
              key: "TEST-1",
              fields: {
                summary: "First issue",
                status: { name: "Open" },
                assignee: { displayName: "Alice" },
              },
            },
            {
              key: "TEST-2",
              fields: {
                summary: "Second issue",
                status: { name: "Done" },
                assignee: null,
              },
            },
          ],
          total: 2,
          maxResults: 50,
        }),
    });

    const { handleSearchIssues } = await import(
      "../../src/tools/search-issues.js"
    );
    const result = await handleSearchIssues(client, {
      jql: 'project = TEST AND status = "Open"',
    });

    const parsed = JSON.parse(result);
    expect(parsed.total).toBe(2);
    expect(parsed.issues).toEqual([
      { key: "TEST-1", summary: "First issue", status: "Open", assignee: "Alice", type: "", parent: null, created: "", updated: "", updatedJql: null },
      { key: "TEST-2", summary: "Second issue", status: "Done", assignee: null, type: "", parent: null, created: "", updated: "", updatedJql: null },
    ]);

    // Verify it used the /search/jql endpoint with selective fields
    const [url] = fetchSpy.mock.calls[0];
    expect(url).toContain("/rest/api/3/search/jql");
    expect(url).toContain("fields=summary");
  });

  it("returns type and lean parent for Epic parent, no parent, sub-task of Task, and parent without fields", async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        total: 4,
        issues: [
          { key: "T-1", fields: { issuetype: { name: "Story" }, parent: { key: "T-100", fields: { summary: "Epic one", issuetype: { name: "Epic" }, status: { name: "Open" } } } } },
          { key: "T-2", fields: { issuetype: { name: "Task" } } },
          { key: "T-3", fields: { issuetype: { name: "Sub-task" }, parent: { key: "T-2", fields: { summary: "A task", issuetype: { name: "Task" } } } } },
          { key: "T-4", fields: { issuetype: { name: "Story" }, parent: { key: "T-9" } } },
        ],
      }),
    });
    const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
    const parsed = JSON.parse(await handleSearchIssues(client, { jql: "project = T" }));
    expect(parsed.issues.map((i: any) => [i.type, i.parent])).toEqual([
      ["Story", { key: "T-100", summary: "Epic one", type: "Epic" }],
      ["Task", null],
      ["Sub-task", { key: "T-2", summary: "A task", type: "Task" }],
      ["Story", { key: "T-9", summary: "", type: "" }],
    ]);
    const fields = new URL(fetchSpy.mock.calls[0][0]).searchParams.get("fields")?.split(",");
    expect(fields).toContain("issuetype");
    expect(fields).toContain("parent");
  });

  describe("zero-result validation", () => {
    const empty = { ok: true, json: async () => ({ issues: [], total: 0 }) };
    const parse = (errors: string[]) => ({
      ok: true,
      json: async () => ({ queries: [{ query: "q", errors }] }),
    });

    it.each([
      ["project = N1 AND issuetype = NoSuchTypeXyz", "The value 'NoSuchTypeXyz' does not exist for the field 'issuetype'."],
      ["parent = N1-999999", "Issue does not exist or you do not have permission to see it."],
    ])("rejects invalid JQL %s", async (jql, msg) => {
      fetchSpy.mockResolvedValueOnce(empty).mockResolvedValueOnce(parse([msg]));
      const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
      await expect(handleSearchIssues(client, { jql })).rejects.toThrow(msg);
    });

    it("returns empty result for a valid query with no matches", async () => {
      const jql = "project = TEST AND status = Done";
      fetchSpy.mockResolvedValueOnce(empty).mockResolvedValueOnce(parse([]));
      const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
      const result = await handleSearchIssues(client, { jql });

      expect(JSON.parse(result).issues).toEqual([]);
      const [url, init] = fetchSpy.mock.calls[1];
      expect(url).toContain("/rest/api/3/jql/parse");
      expect(init.method).toBe("POST");
      expect(JSON.parse(init.body)).toEqual({ queries: [jql] });
    });

    it("propagates a failing parse call", async () => {
      fetchSpy
        .mockResolvedValueOnce(empty)
        .mockResolvedValueOnce({ ok: false, status: 403, statusText: "Forbidden", text: async () => "" });
      const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
      await expect(handleSearchIssues(client, { jql: "project = TEST" })).rejects.toThrow();
    });

    it("makes no parse call when there are results", async () => {
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({ issues: [{ key: "T-1", fields: {} }], total: 1 }),
      });
      const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
      await handleSearchIssues(client, { jql: "key = T-1" });
      expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes("/jql/parse"))).toHaveLength(0);
    });
  });

  it("supports maxResults parameter", async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({ issues: [{ key: "TEST-1", fields: {} }], total: 1, maxResults: 10 }),
    });

    const { handleSearchIssues } = await import(
      "../../src/tools/search-issues.js"
    );
    await handleSearchIssues(client, {
      jql: "project = TEST",
      maxResults: 10,
    });

    const [url] = fetchSpy.mock.calls[0];
    expect(url).toContain("maxResults=10");
  });

  it("returns updated and updatedJql per issue with a single timezone lookup", async () => {
    fetchSpy.mockImplementation(async (url: string) =>
      url.includes("/rest/api/3/myself")
        ? { ok: true, json: async () => ({ timeZone: "Europe/Berlin" }) }
        : {
            ok: true,
            json: async () => ({
              total: 2,
              issues: [
                { key: "TEST-1", fields: { summary: "A", created: "2026-07-01T10:00:00.000+0000", updated: "2026-08-10T23:45:30.000+0000" } },
                { key: "TEST-2", fields: { summary: "B", updated: "2026-01-15T08:05:59.999+0000" } },
              ],
            }),
          }
    );

    const { handleSearchIssues } = await import("../../src/tools/search-issues.js");
    const parsed = JSON.parse(await handleSearchIssues(client, { jql: "key = TEST-1" }));

    expect(new URL(fetchSpy.mock.calls[0][0]).searchParams.get("fields")?.split(",")).toContain("updated");
    expect(new URL(fetchSpy.mock.calls[0][0]).searchParams.get("fields")?.split(",")).toContain("created");
    expect(parsed.issues.map((i: any) => i.created)).toEqual(["2026-07-01T10:00:00.000+0000", ""]);
    expect(parsed.issues.map((i: any) => [i.updated, i.updatedJql])).toEqual([
      ["2026-08-10T23:45:30.000+0000", "2026-08-11 01:45"],
      ["2026-01-15T08:05:59.999+0000", "2026-01-15 09:05"],
    ]);
    expect(
      fetchSpy.mock.calls.filter(([url]) => String(url).includes("/rest/api/3/myself"))
    ).toHaveLength(1);
  });
});
