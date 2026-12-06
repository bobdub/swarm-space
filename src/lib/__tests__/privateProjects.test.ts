import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Post, Project } from "@/types";

const db = new Map<string, Project>();
const posts = new Map<string, Record<string, unknown>>();
const comments = new Map<string, Record<string, unknown>>();
const manifests = new Map<string, Record<string, unknown>>();
const stores: Record<string, Map<string, unknown>> = { projects: db as Map<string, unknown>, posts, comments, manifests };
let currentUser: { id: string } | null = { id: "owner" };
const sendPrivateProject = vi.fn();
const broadcastProject = vi.fn();
const forgetPublicContent = vi.fn();

vi.mock("../store", () => ({
  put: vi.fn(async (store: string, value: { id?: string; fileId?: string }) => {
    stores[store].set((value.id ?? value.fileId) as string, structuredClone(value));
  }),
  get: vi.fn(async (store: string, id: string) => stores[store].get(id)),
  getAll: vi.fn(async (store: string) => Array.from(stores[store].values())),
  remove: vi.fn(async (store: string, id: string) => { stores[store].delete(id); }),
}));
vi.mock("../auth", () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
vi.mock("../achievements", () => ({ evaluateAchievementEvent: vi.fn(async () => {}) }));
vi.mock("../p2p/swarmMesh.standalone", () => ({
  getSwarmMeshStandalone: () => ({ sendPrivateProject, broadcastProject, forgetPublicContent }),
}));

import {
  addProjectMember,
  canViewProject,
  createProject,
  filterPostsByProjectMembership,
  filterProjectsForViewer,
  stampPrivateProjectContent,
  updateProject,
  getBrowsableProjects,
  inviteProjectGuest,
  removeProjectMember,
  searchPublicProjects,
} from "../projects";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("private projects", () => {
  beforeEach(() => {
    for (const store of Object.values(stores)) store.clear();
    currentUser = { id: "owner" };
    sendPrivateProject.mockClear();
    broadcastProject.mockClear();
  });

  it("shows a new private project to its owner on Explore, and to nobody else", async () => {
    const project = await createProject("My Awesome Project", "", { visibility: "private", allowJoinRequests: false });

    const mine = await searchPublicProjects({}, { loadProjects: () => getBrowsableProjects("owner") });
    expect(mine.items.map((p) => p.id)).toEqual([project.id]);

    const theirs = await searchPublicProjects({}, { loadProjects: () => getBrowsableProjects("stranger") });
    expect(theirs.items).toHaveLength(0);
    const signedOut = await getBrowsableProjects(null);
    expect(signedOut).toHaveLength(0);
  });

  it("never gossips a private project to the public mesh", async () => {
    await createProject("Secret", "", { visibility: "private", allowJoinRequests: false });
    await flush();
    expect(broadcastProject).not.toHaveBeenCalled();
    expect(sendPrivateProject).toHaveBeenCalledTimes(1);
  });

  it("lets only the owner invite guests, and guests can then view it", async () => {
    const project = await createProject("Secret", "", { visibility: "private", allowJoinRequests: false });

    expect(await canViewProject(project, "guest")).toBe(false);

    currentUser = { id: "guest" };
    await expect(addProjectMember(project.id, "guest")).rejects.toThrow(/private/);
    await expect(inviteProjectGuest(project.id, "guest")).rejects.toThrow(/owner/);

    currentUser = { id: "owner" };
    sendPrivateProject.mockClear();
    const updated = await inviteProjectGuest(project.id, "guest");
    expect(updated?.members).toContain("guest");
    await flush();
    // The new guest is named so their device also gets the existing posts.
    expect(sendPrivateProject).toHaveBeenCalledWith(expect.objectContaining({ id: project.id }), [], ["guest"]);
    expect(await canViewProject(updated!, "guest")).toBe(true);
    expect(await filterProjectsForViewer([updated!], "guest")).toHaveLength(1);
    expect(await filterProjectsForViewer([updated!], "someone-else")).toHaveLength(0);
  });

  it("sends the removed guest the final copy so their device drops it", async () => {
    const project = await createProject("Secret", "", { visibility: "private", allowJoinRequests: false });
    await inviteProjectGuest(project.id, "guest");
    await flush();
    sendPrivateProject.mockClear();

    const after = await removeProjectMember(project.id, "guest");
    await flush();
    expect(after?.members).not.toContain("guest");
    expect(sendPrivateProject).toHaveBeenCalledWith(expect.objectContaining({ id: project.id }), ["guest"], []);
  });

  it("still lets anyone join a public project", async () => {
    const project = await createProject("Open", "", { visibility: "public", allowJoinRequests: true });
    currentUser = { id: "visitor" };
    const joined = await addProjectMember(project.id, "visitor");
    expect(joined?.members).toContain("visitor");
  });

  it("keeps private-project posts out of every feed, even for members", async () => {
    const project = await createProject("Secret", "", { visibility: "private", allowJoinRequests: false });
    const open = await createProject("Open", "", { visibility: "public", allowJoinRequests: true });
    const feed = [
      { id: "a", author: "owner", projectId: project.id, _privateProject: project.id },
      { id: "b", author: "owner", projectId: project.id },
      { id: "c", author: "owner", projectId: open.id },
      { id: "d", author: "owner" },
    ] as unknown as Post[];
    const visible = await filterPostsByProjectMembership(feed, "owner");
    expect(visible.map((p) => p.id)).toEqual(["c", "d"]);
  });

  it("pulls existing posts, comments and files in when a project goes private", async () => {
    const project = await createProject("Was open", "", { visibility: "public", allowJoinRequests: true });
    db.set(project.id, { ...db.get(project.id)!, feedIndex: ["p1"] });
    posts.set("p1", { id: "p1", author: "owner", projectId: project.id, manifestIds: ["m1"] });
    posts.set("p2", { id: "p2", author: "owner" });
    comments.set("c1", { id: "c1", postId: "p1", author: "x" });
    comments.set("c2", { id: "c2", postId: "p2", author: "x" });
    manifests.set("m1", { fileId: "m1", fileKey: "k" });

    await updateProject(project.id, { settings: { visibility: "private", allowJoinRequests: false } });

    expect(posts.get("p1")?._privateProject).toBe(project.id);
    expect(posts.get("p2")?._privateProject).toBeUndefined();
    expect(comments.get("c1")?._privateProject).toBe(project.id);
    expect(comments.get("c2")?._privateProject).toBeUndefined();
    expect(manifests.get("m1")?._privateProject).toBe(project.id);
    expect(forgetPublicContent).toHaveBeenCalledWith(["p1", "c1"]);
    expect(typeof stampPrivateProjectContent).toBe("function");
  });
});
