export interface LeanParent {
  key: string;
  summary: string;
  type: string;
}

export interface LeanSprint {
  id: number;
  name: string;
  state: string;
}

export interface LeanIssue {
  key: string;
  url: string;
  summary: string;
  description: string | null;
  status: string;
  type: string;
  parent: LeanParent | null;
  sprint: LeanSprint | null;
  priority: string;
  assignee: string | null;
  reporter: { displayName: string; accountId: string } | null;
  labels: string[];
  created: string;
  updated: string;
  updatedJql: string | null;
  comments: LeanComment[];
  attachments: LeanAttachment[];
}

export interface LeanAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  content: string;
}

export interface AttachmentDownloadLink {
  attachmentId: string;
  filename: string;
  url: string;
  temporary: true;
}

export interface LeanComment {
  id: string;
  author: string;
  authorAccountId: string | null;
  body: string;
  created: string;
  updated: string;
}

export interface LeanChangelogEntry {
  id: string;
  authorAccountId: string | null;
  author: string;
  created: string;
  items: { field: string; from: string | null; to: string | null }[];
}

export interface LeanTransition {
  id: string;
  name: string;
}

export interface LeanSearchResult {
  key: string;
  summary: string;
  status: string;
  type: string;
  parent: LeanParent | null;
  assignee: string | null;
  created: string;
  updated: string;
  updatedJql: string | null;
}

export interface LeanArticle {
  id: string;
  title: string;
  body: string;
  status: string;
  version: number;
  spaceId: string;
  parentId?: string;
}

export interface LeanArticleSearchResult {
  id: string;
  title: string;
  space: string;
  spaceKey: string;
  lastModified: string;
}

export interface LeanUser {
  accountId: string;
  displayName: string;
  email: string;
  active: boolean;
}

export interface ToolSuccess {
  ok: true;
  [key: string]: unknown;
}
