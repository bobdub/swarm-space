# Test Mode (retired)

> **Status**: archived 26 December 2026. It is not in the app. Kept here for developers and troubleshooting.

Test Mode was the first stable peer-to-peer connection script, and the Swarm Mesh and Builder Mode were built from it. Auto-connect, manual connections and invites now work in the Swarm Mesh, so the app no longer needs a second connection engine.

## Reading the code

The last version is in the git history:

```
git show c6184fd:src/lib/p2p/testMode.standalone.ts
git show c6184fd:src/components/p2p/dashboard/TestModePanel.tsx
git show c6184fd:src/components/settings/TestConnectPanel.tsx
```

## Using it to troubleshoot

It answers one question: can two devices reach each other at all, without the mesh's discovery, relays or room logic? Bring the files back on a local branch, never on `main`, and show `TestConnectPanel` on a page. It shares the mesh's peer id, so the mesh must be stopped first; the panel does that and compares which peers each one reached.

Before it could go back into the app it would have to:

- follow the current rules for saving and sharing content, using the same shared helpers as the Swarm Mesh;
- use the configured signalling server (`signalingEndpoints.ts`) instead of always PeerJS Cloud.

## What outlived it

- **The node id.** Browsers that ran the app before this change hold their id under `test-mode-node-id`, and other people's invite links and libraries point to it. `src/lib/p2p/nodeIdentity.ts` still reads that key first. Never remove it.
- The heartbeat (8 s, stale after 30 s), the inventory, request and push messages, and the reconnect steps (15 s, 30 s, 60 s) carry on in the other modes.

## How it worked

```
┌─────────────────────────────────────────────────────────┐
│                     Browser Tab                         │
│                                                         │
│  ┌──────────┐    ┌──────────────┐    ┌──────────────┐  │
│  │ main.tsx  │───▶│ getTestMode()│───▶│ autoStart()  │  │
│  │ (boot)    │    │  (singleton) │    │ (if enabled) │  │
│  └──────────┘    └──────────────┘    └──────┬───────┘  │
│                                             │           │
│  ┌──────────────────────────────────────────▼────────┐  │
│  │          StandaloneTestMode Instance              │  │
│  │                                                    │  │
│  │  Identity: peer-{nodeId}  (never rotates)         │  │
│  │  Flags: localStorage (test-mode-flags)            │  │
│  │  Library: localStorage (test-mode-connection-lib) │  │
│  │  Blocked: localStorage (test-mode-blocked-peers)  │  │
│  │                                                    │  │
│  │  ┌────────────┐  ┌──────────────┐  ┌───────────┐ │  │
│  │  │ PeerJS     │  │ Content      │  │ Connection│ │  │
│  │  │ WebRTC     │  │ Store (Map)  │  │ Library   │ │  │
│  │  │ Data Ch.   │  │              │  │ (persist) │ │  │
│  │  └─────┬──────┘  └──────┬───────┘  └─────┬─────┘ │  │
│  │        │                │                 │       │  │
│  └────────┼────────────────┼─────────────────┼───────┘  │
│           │                │                 │           │
│  ┌────────▼────────┐ ┌────▼──────┐  ┌───────▼────────┐ │
│  │ Peer Connections│ │ IndexedDB │  │ Auto-Reconnect │ │
│  │ (heartbeat 8s)  │ │ imagination│  │ Loop (30s)     │ │
│  │ (stale 30s)     │ │ -db/posts │  │                │ │
│  └─────────────────┘ └────┬──────┘  └────────────────┘ │
│                           │                             │
│  ┌────────────────────────▼─────────────────────────┐   │
│  │         Application UI Layer                     │   │
│  │                                                   │   │
│  │  Home/Explore ◄── window 'p2p-posts-updated'     │   │
│  │  PostComposer ──▶ tm.broadcastNewPost()          │   │
│  │  WiFi Icon    ◄── tm.onPhaseChange()             │   │
│  │  Dashboard    ◄── tm.onPeersChange/Library/etc   │   │
│  └───────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────┘
```
