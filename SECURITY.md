# Security Policy

Wisp is a pre-release, local-first desktop application that will process private poems and user-supplied books. Security reports are welcome, especially when a flaw could expose content, corrupt provenance, cross the Godot/Python trust boundary, or execute unintended code.

## Supported versions

Wisp has not published a supported release. Security work currently targets the default development branch and the most recent packaged test build, when one exists. Prototype behavior should not be interpreted as a security guarantee.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability or include sensitive proof material in an ordinary issue, pull request, log, or screenshot.

Use the repository's **Security → Report a vulnerability** private advisory flow once it is enabled. If private vulnerability reporting is unavailable, contact the repository owner privately through their GitHub profile and disclose only enough information to establish a secure reporting channel.

Include, when possible:

- The affected commit, build, platform, and component.
- A concise description of the impact and required attacker position.
- Minimal reproduction steps using invented or synthetic content.
- Whether confidentiality, integrity, availability, provenance, package integrity, or user consent is affected.
- A proposed mitigation, if known.

Do not send real copyrighted books, private poems, embeddings, databases, tokens, credentials, or complete diagnostic bundles. Redact local usernames and paths unless the path itself is essential to the vulnerability.

The maintainers will assess the report privately, coordinate validation and remediation, and publish an advisory when warranted. No fixed response or remediation time is promised while the project is pre-release.

## High-priority security areas

Reports are particularly valuable for:

- Loopback API authentication bypass, permissive CORS, origin/host confusion, token exposure, or unintended non-loopback binding.
- Arbitrary command execution, unsafe shell invocation, path traversal, unsafe archive extraction, or access outside an explicit import/export workflow.
- Godot opening or mutating Python-owned storage, or another process bypassing the single-writer/data-root lock.
- Database migration, retry, cancellation, or crash behavior that destroys or silently rewrites poems, sources, artifacts, or provenance.
- Malicious book, metadata, project, template, font, image, or zine input that escapes validation.
- Secrets or private content appearing in routine logs, telemetry, crash reports, URLs, handshake files, or exported diagnostics.
- Distribution-manifest, component-hash, worker-path, update, installer, signing, or package-integrity bypasses.
- A future remote-service feature sending poem or book content without explicit informed consent and verified transport security.

Ordinary usability problems, visual defects, and non-sensitive crashes can use the public bug form unless they reveal private content or enable one of the impacts above.

## Security and privacy invariants

Implementations must preserve these established constraints:

- The local API binds only to `127.0.0.1` on an operating-system-selected port.
- Each launch uses a fresh high-entropy token required by every endpoint, including shutdown.
- Tokens are not stored in settings, URLs, or routine logs.
- Godot launches the exact manifest-resolved worker without a shell and owns its lifecycle.
- Python is the sole canonical data writer; Godot does not open SQLite, vectors, or managed artifacts.
- Routine logs exclude source text, poem text, probe text, vectors, credentials, and authentication material.
- Import/export paths are explicit and canonicalized; no general filesystem-read or command endpoint is exposed.
- Remote Ollama is outside the baseline. Any future remote content transfer requires explicit consent, TLS verification, and designed credential storage.
- Imported content and derived artifacts are local by default and are never presumed redistributable.

See the [engine contract](docs/domain-spec.md) and the [ADRs](docs/architecture-decisions/), particularly their security, lifecycle, persistence, and packaging sections, for the technical contract.

## Safe research expectations

Test only repositories, builds, and data you are authorized to assess. Use synthetic content, minimize data access, stop once impact is demonstrated, and do not retain or redistribute user content. Avoid denial-of-service testing against systems you do not own and do not use a finding to access another person's projects or machine.
