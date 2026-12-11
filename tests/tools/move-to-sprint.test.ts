import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AtlassianClient } from "../../src/client.js";
import type { Config } from "../../src/config.js";
import { handleMoveToSprint } from "../../src/tools/move-to-sprint.js";

const testConfig: Config = {
  siteUrl: "https://test.atlassian.net",
  email: "user@test.com",
  apiToken: "test-token",
  cloudId: "test-cloud-id",
};

const noContent = () => ({ ok: true, status: 204, text: async () => "" });

describe("jcm_moveToSprint", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let client: AtlassianClient;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    client = new AtlassianClient(testConfig);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("moves issues to a sprint with one POST and no re-fetch", async () => {
    fetchSpy.mockResolvedValueOnce(noContent());

    const result = JSON.parse(await handleMoveToSprint(client, { issueKeys: ["LC-1", "LC-2"], sprintId: 1354 }));

    expect(result).toEqual({ ok: true, keys: ["LC-1", "LC-2"], sprintId: 1354 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://test.atlassian.net/rest/agile/1.0/sprint/1354/issue");
    expect(opts.method).toBe("POST");
    expect(JSON.parse(opts.body)).toEqual({ issues: ["LC-1", "LC-2"] });
  });

  it("moves issues to the backlog", async () => {
    fetchSpy.mockResolvedValueOnce(noContent());

    const result = JSON.parse(await handleMoveToSprint(client, { issueKeys: ["LC-1"], sprintId: "backlog" }));

    expect(result).toEqual({ ok: true, keys: ["LC-1"], sprintId: "backlog" });
    const [url, opts] = fetchSpy.mock.calls[0];
    expect(url).toBe("https://test.atlassian.net/rest/agile/1.0/backlog/issue");
    expect(JSON.parse(opts.body)).toEqual({ issues: ["LC-1"] });
  });

  it("propagates Jira errors (e.g. closed sprint)", async () => {
    fetchSpy.mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ errorMessages: ["Cannot move issues to a closed sprint"] }),
    });

    await expect(handleMoveToSprint(client, { issueKeys: ["LC-1"], sprintId: 7 })).rejects.toThrow(
      "Jira API error 400"
    );
  });

  it("asks for confirmation with the requestId and does not POST when declined", async () => {
    vi.stubEnv("JCM_CONFIRM_WRITES", "true");
    const server = { server: { elicitInput: vi.fn().mockResolvedValue({ action: "decline" }) } };

    const result = JSON.parse(
      await handleMoveToSprint(client, { issueKeys: ["LC-1"], sprintId: 1354 }, server as never, 7)
    );

    expect(result).toMatchObject({ ok: false, keys: ["LC-1"] });
    expect(server.server.elicitInput).toHaveBeenCalledTimes(1);
    expect(server.server.elicitInput.mock.calls[0][1]).toEqual({ relatedRequestId: 7 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("POSTs when the user accepts", async () => {
    vi.stubEnv("JCM_CONFIRM_WRITES", "true");
    const server = { server: { elicitInput: vi.fn().mockResolvedValue({ action: "accept", content: { confirm: true } }) } };
    fetchSpy.mockResolvedValueOnce(noContent());

    const result = JSON.parse(
      await handleMoveToSprint(client, { issueKeys: ["LC-1"], sprintId: "backlog" }, server as never, 7)
    );

    expect(result).toEqual({ ok: true, keys: ["LC-1"], sprintId: "backlog" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
