import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AtlassianClient } from "./client.js";
import { register as registerGetIssue } from "./tools/get-issue.js";
import { register as registerGetIssues } from "./tools/get-issues.js";
import { register as registerGetIssueChangelog } from "./tools/get-issue-changelog.js";
import { register as registerGetAttachmentDownloadLink } from "./tools/get-attachment-download-link.js";
import { register as registerGetTransitions } from "./tools/get-transitions.js";
import { register as registerEditIssue } from "./tools/edit-issue.js";
import { register as registerAddToActiveSprint } from "./tools/add-to-active-sprint.js";
import { register as registerListSprints } from "./tools/list-sprints.js";
import { register as registerMoveToSprint } from "./tools/move-to-sprint.js";
import { register as registerMoveToBoard } from "./tools/move-to-board.js";
import { register as registerTransitionIssue } from "./tools/transition-issue.js";
import { register as registerConvertIssueType } from "./tools/convert-issue-type.js";
import { register as registerCreateIssue } from "./tools/create-issue.js";
import { register as registerAddComment } from "./tools/add-comment.js";
import { register as registerSearchIssues } from "./tools/search-issues.js";
import { register as registerGetArticle } from "./tools/get-article.js";
import { register as registerLookupSpace } from "./tools/lookup-space.js";
import { register as registerCreateArticle } from "./tools/create-article.js";
import { register as registerUpdateArticle } from "./tools/update-article.js";
import { register as registerSearchArticles } from "./tools/search-articles.js";
import { register as registerCreateVersion } from "./tools/create-version.js";
import { register as registerListVersions } from "./tools/list-versions.js";
import { register as registerReleaseVersion } from "./tools/release-version.js";
import { register as registerGetCurrentUser } from "./tools/get-current-user.js";
import { register as registerLookupUser } from "./tools/lookup-user.js";
import { register as registerAddIssueLink } from "./tools/add-issue-link.js";
import { register as registerRemoveIssueLink } from "./tools/remove-issue-link.js";
import { register as registerGetIssueLinks } from "./tools/get-issue-links.js";

// Resolves to the repo-root package.json from both src/ and dist/.
const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

/**
 * Builds a fresh McpServer with every jc-mcp tool bound to `client`.
 * stdio calls this once; HTTP mode calls it once per client session so
 * each session gets its own McpServer (and therefore its own elicitation
 * channel) while sharing one AtlassianClient (credentials, cached profile timezone and Sprint field id).
 */
export function createServer(client: AtlassianClient): McpServer {
  const server = new McpServer({
    name: "jc-mcp",
    version,
  });

  // Priority 1 tools
  registerGetIssue(server, client);
  registerGetIssues(server, client);
  registerGetIssueChangelog(server, client);
  registerGetAttachmentDownloadLink(server, client);
  registerGetTransitions(server, client);
  registerEditIssue(server, client);
  registerTransitionIssue(server, client);
  registerConvertIssueType(server, client);

  // Sprint tools
  registerAddToActiveSprint(server, client);
  registerListSprints(server, client);
  registerMoveToSprint(server, client);
  registerMoveToBoard(server, client);

  // User tools
  registerGetCurrentUser(server, client);
  registerLookupUser(server, client);

  // Priority 2 tools
  registerCreateIssue(server, client);
  registerAddComment(server, client);
  registerSearchIssues(server, client);

  // Version management tools
  registerCreateVersion(server, client);
  registerListVersions(server, client);
  registerReleaseVersion(server, client);

  // Issue link tools
  registerAddIssueLink(server, client);
  registerRemoveIssueLink(server, client);
  registerGetIssueLinks(server, client);

  // Priority 3 tools (Confluence)
  registerGetArticle(server, client);
  registerLookupSpace(server, client);
  registerCreateArticle(server, client);
  registerUpdateArticle(server, client);
  registerSearchArticles(server, client);

  return server;
}
