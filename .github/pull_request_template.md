## Outcome

<!-- Describe the observable result. Explain why this change belongs in Wisp now. -->

## Authority and linked work

Closes #

<!-- Cite requirement IDs, docs/domain-spec.md sections, and ADRs. Link parent/sub-issues and dependencies where relevant. -->

- Product authority:
- Architecture authority:
- Accepted ADRs:
- Parent/dependencies:

## Scope

### Included

-

### Deliberately excluded

-

## Implementation

<!-- Summarize important design choices. Do not reproduce the diff. -->

- Godot responsibilities:
- Python responsibilities:
- API/contract changes:
- Persistence/artifact changes:
- Compatibility and packaging changes:

## Verification evidence

<!-- Include exact commands and summarized results. Link CI, fixtures, screenshots, benchmarks, migration tests, packaged smoke runs, or recovery evidence. Never paste private/copyrighted content or secrets. -->

| Check | Command or evidence | Result |
|---|---|---|
| Automated tests | | |
| Contract/golden fixtures | | |
| Migration/recovery | | |
| Godot/manual accessibility | | |
| Packaged application | | |

## Data and provenance safety

<!-- Explain effects on original text, immutable runs, activation pointers, lineage, checksums, migrations, backup/restore, interruption, and rollback. Write “No impact” only with a reason. -->

- Canonical data impact:
- Provenance and historical inspectability:
- Migration and rollback:
- Failure/cancellation behavior:

## Security, privacy, identity, and rights

<!-- Consider loopback authentication, filesystem boundaries, logs/diagnostics, remote transfer, user content, author metadata, source rights, asset licenses, and zine redistribution. -->

- Security boundary:
- Private-content handling and logging:
- Identity-metadata safeguards:
- Licenses, attribution, and redistribution:

## Documentation and decisions

<!-- List changed canonical documents, ADRs, contracts, and notices. If none, explain why implementation and planned behavior are unchanged. -->

- [ ] Product documentation updated if product meaning changed.
- [ ] Technical architecture updated if its contract or decision register changed.
- [ ] ADR added or superseded if a baseline changed.
- [ ] Contracts, migration notes, packaging instructions, and notices updated where affected.

## Reviewer notes

<!-- Call out the highest-risk code, unresolved questions, or the most useful review order. -->

## Completion checklist

- [ ] The linked issue was Ready before implementation, or the pull request documents why emergency work was necessary.
- [ ] The change stays within the issue's scope and preserves the approved Godot/Python ownership boundary.
- [ ] Acceptance criteria are satisfied and evidence is linked.
- [ ] Exact poem structure, Unicode, original recovery, and source provenance are preserved where affected.
- [ ] Long-running work remains off Godot's main thread and durable where affected.
- [ ] API, schema, artifact, and package compatibility is tested where affected.
- [ ] No user data, copyrighted corpus text, private poem, embedding, database, model, secret, runtime state, or generated export is committed.
- [ ] New assets and fixtures have documented source, license, attribution, and redistribution permission.
- [ ] New follow-up work is represented by linked issues rather than hidden TODOs.
- [ ] This branch is ready for squash merge after required checks and review.
