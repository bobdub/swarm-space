# Bringing The Raven's standalone changes into Swarm Space

The standalone app owns the portable voyage rules, its own ship log, shared character UI and art. Swarm Space owns the physical ship and the log on her bridge (`ship/ShipLogPanel.tsx`), flight and physics, native identity, rooms and integration. These are distinct layers: the ship does not get replaced when the standalone app changes.

The explicit file manifest at `scripts/raven-sync.manifest.json` records the last imported **full upstream SHA**. No glob can silently import a newly added file. The script compares each reviewed file against that exact baseline, confirms the proposed target descends from it, and stops before writing anything on divergence, unclassified upstream or host paths, deletions, unsupported file modes, new imports outside the portable boundary, or changed upstream dependency declarations. It reapplies the two small edits Swarm's compiler settings need (`SaveError.cause`, and a type in `CompanyPanel.tsx`) and requires a fresh review if either stops matching. The ship directories, RavenLayer, feature flag and local licence cannot be added to the shared manifest.

## Local review

Clone both public repositories and fetch the latest upstream main. Use an isolated clean Swarm branch, and replace TARGET with the full upstream commit:

```sh
git -C ../the-raven fetch origin main
git switch -c review/raven-sync
node scripts/raven-sync.mjs --upstream ../the-raven --target TARGET
# Review and explicitly classify newly introduced portable or standalone-only
# paths in the manifest; commit that manifest review to this isolated branch.
node scripts/raven-sync.mjs --upstream ../the-raven --target TARGET --apply
git diff --stat
git status --short
```

Default is dry-run; `--apply` changes only the isolated branch's working files and manifest pin. It refuses main/master, detached HEAD and dirty worktrees, and never commits, pushes, merges or deploys. A deletion or host divergence is an integration decision, not an instruction to overwrite or remove the host file. Do not advance the pin to hide a failed check. Resolve dependency and compatibility changes consciously in a reviewed integration PR.

A new upstream stand-in transport is **not** a real Swarm counterpart. Voyage 3 company should remain hidden unless the Swarm-native host supplies its own opt-in CompanyControls and a reviewed, validated CompanyLink. The simulated local adapter may be copied with the portable code for its unit tests, but the live Swarm RavenLayer must not instantiate it. Goals remain private and rewards simulated.

Before a draft graduates to review, run `node --test scripts/__tests__/raven-sync.test.mjs`, the configured typechecks, build and both-timezone test suites from PR checks. Smoke-test boarding, flight and the private ship log without replacing or resetting an existing player's save; exercise a fictional test member only. New shared code does not authorize enabling features in the Swarm host, actual rewards, account migration or live deployment.

## One piece at a time

The target need not be the newest commit: any commit on upstream main after the pin will do, so a long gap can be crossed in pieces that each make sense alone. The pieces so far:

- **To `0d98ae4` (24 December 2026):** the end of the second voyage, the crew's trails, new pictures of the crew, and the check-ins, Sick Bay and written chat of the self-care app. Swarm shows the new ending and pictures. The app's pages come along as shared code but nothing in Swarm opens them.

Next upstream is the choice of paths (`4e0f176`), which brings the adults-only question, and then the practice wallet (`2889983`). Ask bobdub before taking either.

## Automatic proposals, not automatic releases

The **Raven sync proposal** workflow checks the current public upstream main each day or on manual dispatch. It reads a chosen immutable SHA, uses no upstream credential, runs only the sync safeguard tests (not code downloaded from upstream), and produces a reviewable binary patch artifact on clean changes. A new path or conflict copies nothing: the run passes with a warning and lists in its summary what needs maintainer review (the script exits with 3). Any other fault still fails the run. It never moves main.

After the workflow has been reviewed and merged through normal review, a repository owner may opt into automatic **draft** PRs:

1. In Swarm Space's GitHub repository Settings → Secrets and variables → Actions → Variables, create `RAVEN_SYNC_DRAFT_PRS` with value `true`.
2. In Settings → Actions → General → Workflow permissions, enable **Allow GitHub Actions to create and approve pull requests** if permitted by organization policy. Keep default workflow token permissions read-only; only the optional draft job requests `contents: write` and `pull-requests: write`. No broad personal access token is necessary.
3. A manual dispatch still requires the Create draft input. Scheduled runs propose a draft when the opt-in variable is true. The draft job refuses stale base commits or existing branch names and never force-pushes. A new upstream pin gets a new review branch; maintainers close older proposals as appropriate.
4. A PR created by the default GitHub Actions token normally does not trigger another workflow. Manually dispatch the existing PR checks on its branch and verify all status checks before review. If automated CI triggering is desired later, prefer a narrowly scoped GitHub App approved by the maintainers; do not place secrets in the manifest.

Without this opt-in the default patch-only workflow needs no write permissions or secrets. Nothing here approves or merges a proposal, changes repository settings, or deploys Lovable.
