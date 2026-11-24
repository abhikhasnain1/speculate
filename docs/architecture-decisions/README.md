# Wisp Architecture Decision Records

Architecture Decision Records (ADRs) preserve why Wisp adopted, rejected, or replaced consequential technical choices. They complement—not replace—the [engine contract](../domain-spec.md).

## When an ADR is required

Create an ADR when a change:

- Establishes a consequential baseline not already recorded.
- Replaces an accepted **BASELINE** technology, protocol, storage, packaging, processing, or lifecycle decision.
- Changes a cross-process contract, schema compatibility policy, artifact format, migration strategy, or security boundary.
- Resolves an open or deferred technical choice whose consequences will be difficult to infer later.
- Rejects a plausible option after evidence that future contributors would otherwise have to reproduce.

A local implementation detail that is easily reversible and confined to one issue usually does not need an ADR.

## Authority boundaries

- My latest direct decision as the project's author has the highest authority.
- An ADR cannot remove or reinterpret a confirmed product requirement.
- An ADR cannot change an **APPROVED** technical decision without my explicit approval.
- Replacing a **BASELINE** requires measured evidence or a concrete blocker, alternatives, migration and rollback planning, and updated verification.
- When an accepted decision changes the product specification or technical contract, update the affected canonical document in the same pull request.

The original architecture register recorded the initial ADR-001 through ADR-017 and linked [ADR-0018](0018-four-space-slice-persistence-and-print.md) and [ADR-0019](0019-recoverable-catalog-deletion.md), accepted for the development slice only. The initial entries remain canonical history even though they predate individual files in this directory. New records should use the next unused number; do not renumber or overwrite the register.

The interactive research extension I requested is recorded in
[ADR-0020](0020-bounded-research-experiments.md), proposed for development-slice
review under issues #79–84. It preserves the approved process ownership boundary.

[ADR-0021](0021-focused-editable-windows-candidate.md) records the focused private
Windows candidate. [ADR-0022](0022-browse-first-source-exploration.md) records the
authorized Speculate extension, including TXT/PDF sources, full passage maps,
arithmetic, saved shortlists and research export, under issues #94–97. Both
remain proposed for review; implementation does not imply acceptance.

## File naming

Copy [`template.md`](template.md) to:

```text
NNNN-short-kebab-case-title.md
```

For example:

```text
0020-example-next-decision.md
```

Use four digits so lexical and historical order remain aligned. The ID is permanent even when the decision is rejected or superseded.

## Lifecycle

1. Open a GitHub architecture-decision issue with the decision context, authority, alternatives, and required evidence.
2. Run a bounded research spike first when the evidence does not yet exist.
3. Add the ADR as **Proposed** in a pull request linked to the decision issue.
4. Obtain my approval when the decision class requires it and code-owner review for the governing files.
5. Mark the record **Accepted**, **Rejected**, or **Withdrawn** with the decision date and evidence.
6. Create separately scoped implementation and migration issues; an accepted ADR is not evidence that implementation is finished.
7. When a later decision replaces it, leave the old file intact, mark it **Superseded**, and link both records in both directions.

Allowed statuses are:

- **Proposed** — under evaluation; not authoritative.
- **Accepted** — adopted and authoritative within its stated scope.
- **Rejected** — evaluated and deliberately not adopted.
- **Withdrawn** — removed from consideration before a decision.
- **Superseded** — replaced by a later accepted ADR; retained as history.

Do not edit an accepted ADR to make history appear cleaner. Small factual corrections may be made transparently. Any material change receives a new record.

## Evidence expectations

Evidence should be proportional to the consequence and reproducible from repository-safe fixtures. Depending on the decision, include:

- Benchmarks with environment, inputs, repeated results, and limitations.
- Compatibility matrices for Godot, Python, libraries, model formats, and platforms.
- Failure injection, migration, rollback, interruption, and recovery results.
- Packaged clean-machine or installed-build smoke evidence.
- Security, privacy, accessibility, provenance, and rights analysis.
- Links to authoritative documentation and the exact spike or issue that produced the result.

Never commit a private poem, copyrighted corpus excerpt, embedding, user database, secret, model file, or unredacted diagnostic bundle as ADR evidence.

## Review checklist

An ADR is ready to accept only when:

- Its scope and decision class are explicit.
- Higher-authority requirements and approvals are cited.
- The current baseline is included among realistic alternatives.
- Evidence supports the choice and its limitations are visible.
- Positive and negative consequences are recorded.
- API, data, provenance, migration, packaging, security, privacy, accessibility, and rights impacts are addressed.
- Rollback or irreversibility is explicit.
- Required canonical documents, contracts, tests, and implementation issues are identified.
