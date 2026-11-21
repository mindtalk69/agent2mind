# P-L5 — Skills in the Tooling catalog

## Recommendation

Keep `skills` in `TOOL_CATALOG` as the single enablement and override surface.
Use a project default with an agent override through `resolveEffective`, and add
a bounded attachment helper for individual `SKILL.md` packages in follow-up work.
A skill is a catalog-managed plugin package in this product sense; it does not
need to implement a CLI's native plugin protocol or change `kind: 'skills'`.

This memo is a repository architecture study against task base `e287065`. It
defines a proposed attachment and verification contract, not a shipped installer
or evidence that any particular agent has loaded a skill.

## Existing behavior and comparison

The seeded entry in [src/tool-catalog.mjs](../src/tool-catalog.mjs) already has
this shape (`install` and `verify` are instruction strings, not callbacks):

```js
{
  id: 'skills', label: 'Skills', icon: 'book', kind: 'skills',
  scopeDefault: 'agent', defaultOn: false,
  install: 'Install the selected SKILL.md package in the target agent supported skills directory using that agent installation instructions.',
  verify: 'Inspect the target session available-skills list for the installed package and confirm the session can read its SKILL.md.'
}
```

| Concern | Skills as a `TOOL_CATALOG` entry | Separate skills subsystem |
|---|---|---|
| Enablement | Reuse `resolveEffective('skills', ...)`: native exclusion, agent override, project default, then catalog default. | Must duplicate the precedence rules or call the same resolver, which still leaves the catalog as the policy owner. |
| Persistence | Reuse `tools.json` project defaults and agent overrides. | A second override store can disagree with `tools.json`; synchronization becomes another responsibility. |
| Operator UI | Reuse the Tooling gallery and shared `public/catalog.js` card/detail primitives. Package details can sit under Skills. | Tooling and a second skills view split status, controls and troubleshooting. A richer package browser is possible but does not require a second enablement system. |
| API | Existing `/api/tools/override` supplies `on / off / inherit`. | A second API must reproduce validation, inheritance, backup and write behavior. |
| Native agents | Reuse the resolver's `native: true` exclusion. | Easy to permit attachment to app-managed agents despite Tooling reporting exclusion. |
| Attachment | A focused helper owns package paths, symlink/copy operations and rollback. The catalog continues to own state resolution only. | Can isolate package mechanics, but that benefit also fits a helper behind the catalog. |
| Verification | Add package evidence alongside the existing install/verify instructions and installation evidence. | Separate probes and status reporting can produce contradictory readiness claims. |

In [src/server.mjs](../src/server.mjs), `toolsFile` is `STATE_DIR/tools.json`.
Settings are keyed by project name, with `projectDefaults[toolId]` and
`agentOverrides[agentId][toolId]`. The override route accepts `true`, `false`,
or `null`; `null` deletes the agent override so resolution inherits. Existing
writes back up the file and replace it through a mode-`0600` temporary file.
The route currently writes agent overrides, not project defaults.

In [public/app.js](../public/app.js), `renderToolsGallery` uses the shared
[public/catalog.js](../public/catalog.js) cards, displays effective state
separately from installation evidence, and exposes the tri-state selector.
Skills installation evidence is currently `{ installed: null }`; selecting On
does not install, attach or verify a package.

`scopeDefault: 'agent'` describes the entry's default installation scope. It does
not override project policy inheritance. Physical package scope is independently
`'project' | 'agent'`; project defaults remain the shared policy baseline.

### What breaks if skills remain separate

1. **Duplicate override storage:** an independent skills toggle outside
   `tools.json` can disagree with Tooling, including explicit Off versus Inherit.
2. **Split UI:** a second skills view can say Attached or Enabled while Tooling
   says Off or Unknown. Operators must reconcile two control surfaces.
3. **Inconsistent native-agent exclusion:** `resolveEffective` already forces
   `{ enabled: false, source: 'native', reason: 'app-managed' }` when given
   `native: true`, even with explicit On. A separate subsystem can bypass it.
4. **Separate verification plumbing:** independent permission, discovery and
   status checks can mistake a service-readable file for an agent-readable skill.

These are avoidable integration failures, not a claim that separate modules are
inherently wrong. Package mechanics should be separate code; policy should have
one owner. There is also an existing integration gap: `listState` and the current
`toolsPayload` caller do not propagate native status. The resolver invariant is
tested in [test/tool-catalog.test.mjs](../test/tool-catalog.test.mjs), but end-to-end
native exclusion must be wired before attachment is enabled. This memo changes
none of those paths.

## Proposed package descriptor and attachment contract

Use this minimum per-skill descriptor in a follow-up helper:

```ts
{
  id: string,
  name: string,
  sourcePath: string,
  scope: 'project' | 'agent',
  targetPaths: { [agentId: string]: string },
  enabled: boolean,
  verifiedAt: string | null
}
```

`id` is a stable package identifier; `name` matches frontmatter. `sourcePath`
identifies a local package directory containing `SKILL.md` and its supporting
files. `targetPaths` records concrete destination package directories for agents
whose discovery paths have been established. Do not guess paths for unsupported
agents. Interpret the record within an explicit project and target account;
agent IDs alone cannot distinguish different users or machines.

`enabled` selects that individual package for attachment. It is not another
tri-state override for the Skills tool: managed attachment requires both package
selection and effective Skills enablement. `verifiedAt` is an ISO timestamp or
`null`, set only after the complete verification contract succeeds for all
recorded destinations. A partial result must retain per-destination findings
and leave the aggregate timestamp unset. Changing source content, destinations,
permissions, discovery configuration or effective policy invalidates the claim.
The descriptor's persistence location is left to the follow-up; it must not
introduce another tool-level override store.

- **Attach:** plan the source and destination, validate the whole package, then
  symlink or copy its folder into the target agent's supported skills directory.
  For project scope, use project `.claude/skills/<id>` or `.agents/skills/<id>`
  only where the target agent actually discovers that location. For agent scope,
  resolve the supported skills directory from that target's home/configuration,
  never the dashboard account's implicit HOME. Preserve supporting files.
- **Ownership:** follow P3's [src/provider-apply.mjs](../src/provider-apply.mjs)
  boundary: the target account applies its own plan, and `appliesItself: false`
  prevents service-side writes. A different account receives a pending plan and
  performs its own attachment and checks. Unknown ownership is not permission.
- **Safe replacement:** make repeated attachment idempotent, refuse unmanaged
  collisions or drift, and back up existing files with `0600` permissions using
  [src/backup.mjs](../src/backup.mjs). That helper backs up regular files; it does
  not provide directory or symlink rollback. The attachment helper must preserve
  directory contents and link identity explicitly before replacement. Keep
  directories traversable; `0600` is the backup-file rule, not a directory mode.
- **Detach:** remove only the managed destination link or managed copied package;
  never delete the source or recursively follow its symlink. Refuse changed or
  unmanaged destinations, preserve rollback evidence, and clear verification.
  Detaching a package does not disable every other skill or reset tool policy.
- **Policy changes:** On/Off/Inherit remain settings changes, not implicit
  filesystem deletion. The follow-up must reconcile managed attachments before
  claiming an Off setting is enforced. A shared project directory, or an
  agent-wide directory used across projects, may be discovered by sessions with
  different effective settings. Without supported discovery filtering or an
  isolated scope, report that conflict and refuse the attachment; a resolver
  result alone cannot stop an agent reading an already visible package.

## Verification contract: readable by the target agent

Verification is read-only and runs under the target account in its actual agent
environment. A dashboard process checking its own permissions cannot prove
another account can read a file. Every destination must satisfy all stages:

1. **Static filesystem and package checks.** Resolve the destination package
   and `SKILL.md`; require an existing regular file and run
   `fs.accessSync(file, fs.constants.R_OK)` as the target account. Then read it
   under that identity. Check directory traversal permissions and supporting
   file readability. Inspect links throughout the package: reject dangling
   links, unresolvable link chains or loops, including a broken destination
   link. A deliberate top-level link to the approved source is allowed; reject
   unexpected escapes from the approved package roots. Parse valid YAML
   frontmatter bounded by `---`, requiring nonempty string `name` and
   `description`. Finding those words with a regex is not YAML validation.
2. **Discovery/configuration and policy checks.** Establish from the installed
   agent's configuration or discovery evidence that its supported skills search
   path includes this directory at the intended scope and project. Resolve
   `resolveEffective('skills', { agentOverride, projectDefault, native })` with
   the real target context and require `enabled: true`. Native exclusion,
   unsupported discovery, conflicting shared-scope settings or unknown target
   permissions prevent a verified result.
3. **Target-session proof.** Start or refresh the intended agent session if
   discovery is cached. Confirm its available-skills list identifies this
   package, and have that session read the attached `SKILL.md`. Record the
   destination and a matching content digest or a harmless expected excerpt.
   Do not execute bundled scripts merely to prove readability. If no session
   evidence is available, report static/config checks separately and leave
   `verifiedAt: null`; installation instructions alone are not runtime proof.

Return evidence identifying package, project, target account, agent/version,
scope, resolved paths, effective setting/source, check time and each stage's
outcome. Distinguish failed from unavailable checks; never turn missing evidence
into success. This proves discovery and read access at that time, not that the
model will invoke the skill correctly or that its instructions are trustworthy.

## Follow-up boundaries and undecided choices

The next slice should implement attachment/detachment and the checks above
behind the existing Skills card, including native-context propagation. No
catalog, API, installer or UI behavior is implemented by P-L5.

This memo does not select a per-agent discovery-path matrix, symlink versus copy
policy, package persistence schema beyond the minimum descriptor, YAML parsing
implementation compatible with zero runtime dependencies, version/update or
dependency handling, conflict reconciliation UI, or discovery isolation strategy
for agents that cannot filter shared directories. Those require bounded
implementation work and target-agent evidence.

Whether to fetch third-party skill registries remotely is also undecided.
Recommend local directories and explicitly supplied local git checkouts only for
the initial helper; no remote skill auto-install, marketplace synchronization or
automatic execution of package scripts. Catalog enablement is not consent to
fetch or run arbitrary third-party content.
