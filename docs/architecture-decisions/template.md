# ADR-NNNN: Decision title

- **Status:** Proposed
- **Date:** YYYY-MM-DD
- **Decision owners:** @owner
- **Decision class:** Reversible implementation / New baseline / Baseline replacement / Approved-boundary change / Product-facing
- **Decision issue:** #NNN
- **Research spike:** #NNN or Not required
- **Supersedes:** ADR-NNNN or None
- **Superseded by:** ADR-NNNN or None

## Decision summary

State the rule in one or two sentences. A reader should understand what Wisp will do without reading the alternatives first.

## Authority

Identify every higher-authority constraint and required approval.

- Owner decision or approval:
- Product requirement IDs or sections:
- Engine contract sections and register entries:
- Related accepted ADRs:
- Related issues and contracts:

## Context

Describe the concrete problem, observed facts, forces, constraints, and timing. Separate evidence from preference. Explain why the decision cannot remain local to one implementation issue.

## Decision drivers

- Correctness and lossless preservation
- Provenance and reproducibility
- Godot/Python ownership boundary
- Compatibility and migration
- Responsiveness and durability
- Security and privacy
- Accessibility and user experience
- Packaging and platform support
- Maintenance and reversibility
- Rights and redistribution

Remove irrelevant drivers and add decision-specific ones.

## Alternatives considered

### Option A: Current baseline or status quo

Describe the option, evidence, benefits, costs, risks, and what would make it viable or unacceptable.

### Option B: Alternative

Describe the option, evidence, benefits, costs, risks, and what would make it viable or unacceptable.

### Option C: Alternative

Describe the option, evidence, benefits, costs, risks, and what would make it viable or unacceptable.

## Evidence

Link reproducible spike results, benchmarks, failure traces, compatibility tests, package smoke runs, and authoritative documentation.

Record:

- Environment and versions
- Synthetic or redistributable fixtures
- Procedure and repetitions
- Raw or summarized results
- Limitations and unresolved uncertainty

## Decision

State exactly what is adopted, in which slice/platform/component, when it becomes active, and what remains outside its scope.

## Consequences

### Positive

-

### Negative

-

### Risks and mitigations

-

### Deferred consequences

-

## Godot/Python and contract impact

Identify process ownership and any OpenAPI, DTO, event, protocol-version, authentication, lifecycle, pagination, idempotency, or golden-fixture changes.

## Data, artifact, and provenance impact

Identify schema and artifact format changes, immutability rules, activation pointers, lineage, historical inspectability, and backup/restore behavior.

## Migration, compatibility, and rollback

Define:

- Supported old and new versions
- Upgrade order and compatibility window
- Data/artifact migration and validation
- Failed-migration recovery
- Packaged application rollout
- Rollback procedure and irreversibility

## Security and privacy impact

Address local API exposure, authentication material, filesystem boundaries, imported content, routine logs, diagnostics, remote transfer, and secrets.

## Accessibility and creative-integrity impact

Address keyboard access, readable state, reduced motion/audio behavior, exact poem text, lineation, Unicode, non-destructive transformation, and user agency as relevant.

## Rights, licensing, and redistribution impact

Address books, poems, fixtures, fonts, images, audio, templates, model licenses, notices, backups, and exported zines as relevant.

## Validation and acceptance

- [ ] Required unit, contract, integration, migration, and recovery tests pass.
- [ ] Required Godot and accessibility checks pass.
- [ ] Required frozen-worker and packaged-application smoke tests pass.
- [ ] Security, privacy, provenance, and rights checks pass.
- [ ] Canonical documents, contracts, schemas, runbooks, and notices are updated.
- [ ] Implementation and migration issues are linked.

Replace this generic checklist with decision-specific acceptance evidence.

## Implementation plan

List the linked issues and sequencing. Acceptance of this ADR does not mark these issues Done.

1. #NNN — ...
2. #NNN — ...

## References

-

## Decision history

| Date | Status | Change | Evidence or approval |
|---|---|---|---|
| YYYY-MM-DD | Proposed | Initial proposal | #NNN |
