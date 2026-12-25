import { AuthorProofMark } from "@/components/AuthorProofMark";
import { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import { TopNavigationBar } from "@/components/TopNavigationBar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Users, Calendar, CheckSquare, Settings, Loader2, ArrowLeft, UserPlus, UserMinus, PenSquare, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Project, Post, User } from "@/types";
import { getProject, canManageProject, isProjectMember, addProjectMember, removeProjectMember, canViewProject, deleteProject } from "@/lib/projects";
import { getCurrentUser } from "@/lib/auth";
import { get, getAll, type Manifest as StoredManifest } from "@/lib/store";
import { PostCard } from "@/components/PostCard";
import { toast } from "@/hooks/use-toast";
import { Avatar } from "@/components/Avatar";
import { getBlockedUserIds } from "@/lib/connections";
import { useP2PContext } from "@/contexts/P2PContext";
import { decryptAndReassembleFile, importFileKey, type Manifest as EncryptedManifest } from "@/lib/fileEncryption";
import { PostComposer } from "@/components/PostComposer";
import { ProjectUniverseButton } from "@/components/virtualHub/ProjectUniverseButton";
import { InviteGuestPanel } from "@/components/projects/InviteGuestPanel";

const ProjectDetail = () => {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<Project | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const [canViewProjectDetails, setCanViewProjectDetails] = useState(true);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const { ensureManifest } = useP2PContext();

  const loadProject = useCallback(async ({ background = false }: { background?: boolean } = {}) => {
    if (!projectId) return;

    if (!background) {
      setIsLoading(true);
    }
    try {
      const projectData = await getProject(projectId);
      if (!projectData) {
        toast({
          title: "Project not found",
          variant: "destructive",
        });
        navigate("/explore");
        return;
      }

      const user = await getCurrentUser();
      const viewerId = user?.id ?? null;
      setCurrentUserId(viewerId);

      let blockedIds: string[] = [];
      if (viewerId) {
        try {
          blockedIds = await getBlockedUserIds(viewerId);
        } catch (error) {
          console.warn(`[ProjectDetail] Failed to load blocked users for ${viewerId}`, error);
        }
      }

      setProject(projectData);

      const canView = await canViewProject(projectData, viewerId);
      setCanViewProjectDetails(canView);

      if (!canView) {
        setPosts([]);
        return;
      }

      if (!viewerId || !isProjectMember(projectData, viewerId)) {
        setPosts([]);
        return;
      }

      const allPosts = (await getAll("posts")) as Post[];
      const projectPosts = allPosts.filter((p) => projectData.feedIndex.includes(p.id));
      const visiblePosts = blockedIds.length
        ? projectPosts.filter((post) => !blockedIds.includes(post.author))
        : projectPosts;
      // Newest posts first (most recent createdAt at the top).
      const sortedPosts = [...visiblePosts].sort((a, b) => {
        const aTime = new Date(a.createdAt).getTime();
        const bTime = new Date(b.createdAt).getTime();
        return bTime - aTime;
      });
      setPosts(sortedPosts);
    } catch (error) {
      console.error("Failed to load project:", error);
      toast({
        title: "Failed to load project",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  }, [navigate, projectId]);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  useEffect(() => {
    const handleSync = () => {
      void loadProject({ background: true });
    };

    window.addEventListener("p2p-posts-updated", handleSync);
    window.addEventListener("p2p-projects-updated", handleSync);
    return () => {
      window.removeEventListener("p2p-posts-updated", handleSync);
      window.removeEventListener("p2p-projects-updated", handleSync);
    };
  }, [loadProject]);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;

    const bannerRef = project?.profile?.bannerRef;
    if (!bannerRef) {
      setBannerUrl(null);
      return () => {
        cancelled = true;
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
      };
    }

    const loadBanner = async () => {
      try {
        let manifest = await get<StoredManifest>("manifests", bannerRef);
        const manifestIncomplete = !manifest?.fileKey || !manifest?.chunks?.length;
        if (!manifest || manifestIncomplete) {
          const ensured = await ensureManifest(bannerRef);
          if (ensured) {
            manifest = ensured;
          }
        }

        if (!manifest || !manifest.fileKey || !manifest.chunks?.length) {
          if (!cancelled) {
            setBannerUrl(null);
          }
          return;
        }

        const fileKey = await importFileKey(manifest);
        const manifestForDecryption: EncryptedManifest = {
          ...manifest,
          mime: manifest.mime ?? "image/png",
          size: manifest.size ?? 0,
          originalName: manifest.originalName ?? "banner",
        };
        const blob = await decryptAndReassembleFile(manifestForDecryption, fileKey);
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setBannerUrl(objectUrl);
        } else if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
      } catch (error) {
        console.warn(`[ProjectDetail] Failed to load banner ${bannerRef}`, error);
        if (!cancelled) {
          setBannerUrl(null);
        }
      }
    };

    void loadBanner();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [ensureManifest, project?.profile?.bannerRef]);

  const handleJoinLeave = async () => {
    if (!project || !currentUserId || !canViewProjectDetails) return;

    setIsJoining(true);
    try {
      const isMember = isProjectMember(project, currentUserId);
      
      if (isMember) {
        await removeProjectMember(project.id, currentUserId);
      } else {
        await addProjectMember(project.id, currentUserId);
      }

      await loadProject();
    } catch (error) {
      console.error("Failed to join/leave project:", error);
      toast({
        title: "Action failed",
        description: error instanceof Error ? error.message : "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsJoining(false);
    }
  };

  const handleDelete = async () => {
    if (!project) return;
    setIsDeleting(true);
    try {
      await deleteProject(project.id);
      toast({ title: "Project deleted", description: `"${project.name}" has been removed.` });
      navigate("/explore");
    } catch (error) {
      toast({
        title: "Delete failed",
        description: error instanceof Error ? error.message : "Please try again",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen">
        <TopNavigationBar />
        <main className="flex items-center justify-center h-[calc(100vh-4rem)]">
          <Loader2 className="h-8 w-8 animate-spin text-[hsl(326,71%,62%)]" />
        </main>
      </div>
    );
  }

  if (!project) return null;

  const isMember = currentUserId ? isProjectMember(project, currentUserId) : false;
  const canManage = currentUserId ? canManageProject(project, currentUserId) : false;
  const isOwner = currentUserId === project.owner;
  const projectBio = project.profile?.bio ?? project.description;
  const isPrivate = (project.settings?.visibility ?? "public") === "private";

  return (
    <div className="min-h-screen">
      <TopNavigationBar />
      <main className="max-w-5xl mx-auto px-3 md:px-6 pb-6 space-y-6">
          {/* Back button */}
          <Button
            variant="ghost"
            onClick={() => navigate("/explore")}
            className="gap-2 text-foreground/70 hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Explore
          </Button>

          {!canViewProjectDetails ? (
            <Card className="p-10 text-center border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.6)] backdrop-blur-xl space-y-4">
              <h1 className="text-3xl font-display font-semibold uppercase tracking-[0.22em] text-foreground">
                {project.name}
              </h1>
              <p className="text-foreground/65">
                This project is private. Only its owner and the guests they invite can open it. Ask the owner for an invite.
              </p>
              {!currentUserId && (
                <p className="text-sm text-foreground/50">
                  Sign in, then ask the project owner to invite you.
                </p>
              )}
            </Card>
          ) : (
            <>
              {/* Project Header */}
              <Card className="p-8 space-y-6 border-[hsla(174,59%,56%,0.25)] bg-[hsla(245,70%,8%,0.6)] backdrop-blur-xl">
                {project.profile?.bannerRef ? (
                  <div className="relative h-48 overflow-hidden rounded-3xl border border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,12%,0.35)]">
                    {bannerUrl ? (
                      <img src={bannerUrl} alt={`${project.name} banner`} className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-foreground/60">
                        Loading banner…
                      </div>
                    )}
                  </div>
                ) : null}

                <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
                  <div className="flex flex-1 flex-col gap-4 md:flex-row md:gap-6">
                    <Avatar
                      avatarRef={project.profile?.avatarRef}
                      displayName={project.name}
                      size="xl"
                      className="border-[hsla(174,59%,56%,0.35)]"
                    />
                    <div className="space-y-4">
                      <div>
                        <h1 className="text-4xl font-bold font-display uppercase tracking-wider text-foreground mb-2">
                          {project.name}
                        </h1>
                        <AuthorProofMark kind="project" item={project} className="mb-2" />
                        <p className="text-foreground/70 text-lg leading-relaxed">
                          {projectBio && projectBio.trim().length > 0 ? projectBio : "No description provided"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 text-sm text-foreground/60">
                        <div className="flex items-center gap-2">
                          <Users className="h-4 w-4" />
                          <span>{project.members.length} {project.members.length === 1 ? "member" : "members"}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <CheckSquare className="h-4 w-4" />
                          <span>
                            {project.feedIndex.length} {project.feedIndex.length === 1 ? "post" : "posts"}
                          </span>
                        </div>
                        <div className="px-3 py-1 rounded-full border border-[hsla(174,59%,56%,0.3)] bg-[hsla(245,70%,12%,0.4)] text-xs uppercase tracking-wider">
                          {project.settings?.visibility || "public"}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    {!isOwner && currentUserId && (!isPrivate || isMember) && (
                      <Button
                        onClick={handleJoinLeave}
                        disabled={isJoining}
                        variant={isMember ? "outline" : "default"}
                        className="gap-2"
                      >
                        {isJoining ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : isMember ? (
                          <>
                            <UserMinus className="h-4 w-4" />
                            Leave
                          </>
                        ) : (
                          <>
                            <UserPlus className="h-4 w-4" />
                            Join
                          </>
                        )}
                      </Button>
                    )}

                    {canManage && (
                      <Button
                        variant="outline"
                        onClick={() => navigate(`/projects/${project.id}/settings`)}
                        className="gap-2"
                      >
                        <Settings className="h-4 w-4" />
                        Settings
                      </Button>
                    )}

                    {isOwner && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="outline" className="gap-2 text-red-400 hover:text-red-300" disabled={isDeleting}>
                            {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            Delete
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete "{project.name}"?</AlertDialogTitle>
                            <AlertDialogDescription>
                              {isPrivate
                                ? "The project, its posts and its comments are removed from this device, and your guests' devices drop it too. This can't be undone."
                                : "The project is removed from this device. This can't be undone."}
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => void handleDelete()} className="bg-red-600 hover:bg-red-500">
                              Delete project
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
              </Card>

              {/* Project Tabs */}
              <Tabs defaultValue="feed" className="space-y-6">
                <TabsList className="grid w-full grid-cols-3 bg-[hsla(245,70%,8%,0.6)] border border-[hsla(174,59%,56%,0.2)]">
                  <TabsTrigger value="feed" className="gap-2">
                    <CheckSquare className="h-4 w-4" />
                    Feed
                  </TabsTrigger>
              <TabsTrigger value="members" className="gap-2">
                <Users className="h-4 w-4" />
                Members
              </TabsTrigger>
              <TabsTrigger value="planner" className="gap-2">
                <Calendar className="h-4 w-4" />
                Planner
              </TabsTrigger>
            </TabsList>

                {/* Feed Tab */}
                <TabsContent value="feed" className="space-y-6">
                  {!isMember ? (
                    <Card className="p-12 text-center border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.4)]">
                      <CheckSquare className="w-12 h-12 mx-auto mb-4 text-[hsl(174,59%,56%)] opacity-50" />
                      <p className="text-foreground/60">
                        Only project members can view the project feed.
                      </p>
                      <p className="mt-2 text-sm text-foreground/45">
                        Join the project to unlock updates from the team.
                      </p>
                    </Card>
                  ) : (
                    <>
                      <div className="flex flex-wrap justify-end gap-2">
                        <ProjectUniverseButton
                          projectId={project.id}
                          projectName={project.name}
                        />
                        <Button
                          type="button"
                          onClick={() => setShowComposer((v) => !v)}
                          className="gap-2 bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)] hover:opacity-90"
                        >
                          <PenSquare className="h-4 w-4" />
                          {showComposer ? "Close Composer" : "Create Post"}
                        </Button>
                      </div>
                      {showComposer && (
                        <PostComposer
                          defaultProjectId={project.id}
                          autoFocus
                          onCancel={() => setShowComposer(false)}
                          onPostCreated={() => {
                            setShowComposer(false);
                            void loadProject({ background: true });
                          }}
                        />
                      )}
                      {posts.length === 0 ? (
                        <Card className="p-12 text-center border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.4)]">
                          <CheckSquare className="w-12 h-12 mx-auto mb-4 text-[hsl(174,59%,56%)] opacity-50" />
                          <p className="text-foreground/60">No posts in this project yet</p>
                          <div className="mt-4 space-y-2">
                            <p className="text-sm text-foreground/40">
                              Create a post and add it to this project to get started
                            </p>
                            <Button
                              type="button"
                              onClick={() => setShowComposer(true)}
                              className="gap-2 bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)] hover:opacity-90"
                            >
                              <PenSquare className="h-4 w-4" />
                              Create Post
                            </Button>
                          </div>
                        </Card>
                      ) : (
                        posts.map((post) => <PostCard key={post.id} post={post} />)
                      )}
                    </>
                  )}
                </TabsContent>

            {/* Members Tab */}
            <TabsContent value="members" className="space-y-4">
              <Card className="p-6 border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.4)]">
                <h3 className="text-lg font-semibold uppercase tracking-wider mb-4">
                  {isPrivate ? "Owner and guests" : "Project Members"} ({project.members.length})
                </h3>
                {isOwner && currentUserId && (
                  <div className="mb-4">
                    <InviteGuestPanel
                      project={project}
                      ownerId={currentUserId}
                      onInvited={() => void loadProject({ background: true })}
                    />
                  </div>
                )}
                <div className="space-y-3">
                  {project.members.map((memberId) => (
                    <MemberRow
                      key={memberId}
                      memberId={memberId}
                      isOwner={memberId === project.owner}
                      canRemove={canManage && memberId !== project.owner}
                      onRemove={() => {
                        removeProjectMember(project.id, memberId).then(() => {
                          loadProject();
                        });
                      }}
                    />
                  ))}
                </div>
              </Card>
            </TabsContent>

            {/* Planner Tab */}
            <TabsContent value="planner">
              <Card className="p-12 text-center border-[hsla(174,59%,56%,0.2)] bg-[hsla(245,70%,8%,0.4)]">
                <Calendar className="w-12 h-12 mx-auto mb-4 text-[hsl(174,59%,56%)] opacity-50" />
                <p className="text-foreground/60">Project planner coming soon</p>
                <p className="text-sm text-foreground/40 mt-2">
                  Track milestones and deadlines for this project
                </p>
              </Card>
            </TabsContent>
              </Tabs>
            </>
          )}
      </main>
    </div>
  );
};

// Member row component
function MemberRow({
  memberId,
  isOwner,
  canRemove,
  onRemove,
}: {
  memberId: string;
  isOwner: boolean;
  canRemove: boolean;
  onRemove: () => void;
}) {
  const [user, setUser] = useState<User | null>(null);

  useEffect(() => {
    get<User>("users", memberId).then((member) => {
      setUser(member ?? null);
    });
  }, [memberId]);

  if (!user) return null;

  return (
    <div className="flex items-center justify-between p-3 rounded-lg border border-[hsla(174,59%,56%,0.15)] bg-[hsla(245,70%,10%,0.4)] hover:border-[hsla(326,71%,62%,0.25)] transition-colors">
      <div className="flex items-center gap-3">
        <Avatar
          avatarRef={user.profile?.avatarRef}
          username={user.username}
          displayName={user.displayName}
          size="md"
        />
        <div>
          <Link
            to={`/u/${user.username}`}
            className="font-semibold text-foreground hover:text-[hsl(326,71%,62%)] transition-colors"
          >
            {user.displayName || user.username}
          </Link>
          <p className="text-xs text-foreground/50 font-display uppercase tracking-wider">
            @{user.username}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {isOwner && (
          <span className="px-2 py-1 text-xs font-semibold uppercase tracking-wider rounded-full bg-gradient-to-r from-[hsl(326,71%,62%)] to-[hsl(174,59%,56%)] text-white">
            Owner
          </span>
        )}
        {canRemove && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onRemove}
            className="text-red-400 hover:text-red-300 hover:bg-red-950/20"
          >
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

export default ProjectDetail;
