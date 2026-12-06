import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/types";

const db = new Map<string, Project>();
let currentUser: { id: string } | null = { id: "owner" };
const sendPrivateProject = vi.fn();
const broadcastProject = vi.fn();

vi.mock("../store", () => ({
  put: vi.fn(async (_store: string, value: Project) => { db.set(value.id, structuredClone(value)); }),
  get: vi.fn(async (_store: string, id: string) => db.get(id)),
  getAll: vi.fn(async () => Array.from(db.values())),
  remove: vi.fn(async (_store: string, id: string) => { db.delete(id); }),
}));
vi.mock("../auth", () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
vi.mock("../achievements", () => ({ evaluateAchievementEvent: vi.fn(async () => {}) }));
vi.mock("../p2p/swarmMesh.standalone", () => ({
  getSwarmMeshStandalone: () => ({ sendPrivateProject, broadcastProject }),
}));

import {
  addProjectMember,
  canViewProject,
  createProject,
  filterProjectsForViewer,
  getBrowsableProjects,
  inviteProjectGuest,
  removeProjectMember,
  searchPublicProjects,
} from "../projects";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("private projects", () => {
  beforeEach(() => {
    db.clear();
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
    const updated = await inviteProjectGuest(project.id, "guest");
    expect(updated?.members).toContain("guest");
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
    expect(sendPrivateProject).toHaveBeenCalledWith(expect.objectContaining({ id: project.id }), ["guest"]);
  });

  it("still lets anyone join a public project", async () => {
    const project = await createProject("Open", "", { visibility: "public", allowJoinRequests: true });
    currentUser = { id: "visitor" };
    const joined = await addProjectMember(project.id, "visitor");
    expect(joined?.members).toContain("visitor");
  });
});
