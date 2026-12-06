import { beforeEach, describe, expect, it, vi } from "vitest";

const stored: Record<string, Record<string, unknown>[]> = { comments: [], posts: [], projects: [] };
const putMock = vi.fn(async (store: string, value: Record<string, unknown>) => { stored[store].push(value); });

vi.mock("../../store", () => ({
  getAll: vi.fn(async (store: string) => stored[store] ?? []),
  getAllByIndex: vi.fn(async () => []),
  get: vi.fn(async () => undefined),
  put: (store: string, value: Record<string, unknown>) => putMock(store, value),
}));

import { CommentSync } from "../commentSync";
import { isPrivateProjectContent, privateProjectOf } from "../privateProjectContent";

describe("private-project content stays off the public sync paths", () => {
  beforeEach(() => {
    stored.comments = [];
    putMock.mockClear();
  });

  it("recognises the stamp", () => {
    expect(privateProjectOf({ _privateProject: "p1" })).toBe("p1");
    expect(isPrivateProjectContent({ _privateProject: "" })).toBe(false);
    expect(isPrivateProjectContent(null)).toBe(false);
  });

  it("CommentSync never broadcasts, sends or stores private-project comments", async () => {
    const sent: Array<{ peer: string; msg: { type: string; comments?: unknown[]; comment?: unknown } }> = [];
    const sync = new CommentSync(
      (peer: string, msg: never) => { sent.push({ peer, msg }); return true; },
      () => ["peer-1"],
    );
    const secret = { id: "c1", postId: "p", author: "a", text: "secret", createdAt: "", _privateProject: "proj" };
    const open = { id: "c2", postId: "q", author: "a", text: "hello", createdAt: "" };

    sync.broadcastComment(secret as never);
    expect(sent).toHaveLength(0);

    stored.comments = [secret, open];
    await sync.handleMessage("peer-1", { type: "comments_request" } as never);
    expect(sent[0].msg.comments).toEqual([open]);

    await sync.handleMessage("peer-1", { type: "comment_created", comment: secret } as never);
    expect(putMock).not.toHaveBeenCalled();
  });
});
