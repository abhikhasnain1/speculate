"""Read-only recognition of supported stores before any migration writes.

Optional feature tables may be absent in an older workspace. If present, their
complete column and primary-key shapes must be recognized by this engine.
"""
from __future__ import annotations


def _table(columns, primary):
    return columns.split(), primary.split()


TRASH = _table("kind entity_id name entity_revision trash_revision state trashed_at files_json error", "kind entity_id")
TABLES = {
    "workspace": {
        "workspace_meta": _table("key value", "key"),
        "projects": _table("id name created_at", "id"),
        "sessions": _table("id project_id name current_revision created_at", "id"),
        "session_snapshots": _table("session_id revision payload_json payload_sha256 created_at", "session_id revision"),
        "poems": _table("id session_id current_revision created_at", "id"),
        "poem_snapshots": _table("poem_id revision name original_text transformed_text occurrences_json provenance_json session_payload_json original_sha256 transformed_sha256 snapshot_sha256 created_at", "poem_id revision"),
        "poem_catalog_snapshots": _table("poem_id revision payload_json payload_sha256", "poem_id revision"),
        "trash_items": TRASH,
        "zine_definitions": _table("id definition_json definition_sha256 created_at", "id"),
        "zine_exports": _table("zine_id manifest_json manifest_sha256", "zine_id"),
        "zine_previews": _table("zine_id manifest_json manifest_sha256", "zine_id"),
        "publishing_revisions": _table("kind id revision payload sha256", "kind id revision"),
        "publishing_current": _table("kind id revision", "kind id"),
        "publishing_requests": _table("scope key request_sha256 payload sha256", "scope key"),
        "project_workflow_revisions": _table("project_id revision payload sha256", "project_id revision"),
        "project_workflow_current": _table("project_id revision archived", "project_id"),
        "project_workflow_requests": _table("key request_sha256 response sha256", "key"),
        "exploration_revisions": _table("project_id revision payload sha256", "project_id revision"),
        "exploration_current": _table("project_id revision", "project_id"),
        "exploration_requests": _table("key request_sha256 payload sha256", "key"),
        "inquiry_revisions": _table("project_id revision payload sha256", "project_id revision"),
        "inquiry_current": _table("project_id revision", "project_id"),
        "inquiry_requests": _table("key request_sha256 payload sha256", "key"),
        "inquiry_job_requests": _table("key project_id request_sha256 payload sha256", "key"),
    },
    "library": {
        "library_documents": _table("kind id revision payload sha256", "kind id"),
        "library_revisions": _table("kind id revision payload sha256", "kind id revision"),
        "trash_items": TRASH,
    },
    "retrievals": {"retrievals": _table("id payload sha256", "id")},
    "candidate": {
        "workflow_revisions": _table("kind id revision payload sha256", "kind id revision"),
        "workflow_current": _table("kind id revision state summary updated_at", "kind id"),
        "workflow_requests": _table("scope key request_sha256 response response_sha256", "scope key"),
        "workflow_job_events": _table("sequence job_id attempt event_type created_at payload sha256", "sequence"),
        "workflow_transform_events": _table("event_id stream_id revision created_at payload sha256", "event_id"),
        "workflow_transform_summaries": _table("event_id payload sha256", "event_id"),
        "workflow_transform_links": _table("stream_id kind entity_id", "stream_id kind entity_id"),
    },
}
REQUIRED = {
    "workspace": {"workspace_meta", "projects", "sessions", "session_snapshots", "poems", "poem_snapshots"},
    "library": {"library_documents", "library_revisions"},
    "retrievals": {"retrievals"},
    "candidate": {"workflow_revisions", "workflow_current", "workflow_requests"},
}
OPTIONAL_GROUPS = {
    "workspace": [{"zine_definitions", "zine_exports"},
                  {"publishing_revisions", "publishing_current", "publishing_requests", "zine_previews"},
                  {"project_workflow_revisions", "project_workflow_current", "project_workflow_requests"},
                  {"exploration_revisions", "exploration_current", "exploration_requests"},
                  {"inquiry_revisions", "inquiry_current", "inquiry_requests", "inquiry_job_requests"}],
    "candidate": [{"workflow_transform_events", "workflow_transform_summaries", "workflow_transform_links"}],
}


def validate_table_shapes(connection, name, version, tables):
    if not tables:
        if version != 0:
            raise ValueError("A versioned store is missing its tables")
        return
    known = TABLES[name]
    if tables - known.keys() or not REQUIRED[name] <= tables:
        raise ValueError("Unrecognized or incomplete store")
    if version == 0 and name != "workspace":
        raise ValueError("An unversioned store contains unsupported tables")
    for table in tables:
        # Names come only from the fixed table allowlist above.
        columns = list(connection.execute(f'PRAGMA table_info("{table}")'))
        expected_columns, expected_primary = known[table]
        primary = [row[1] for row in sorted(columns, key=lambda row: row[5]) if row[5]]
        if {row[1] for row in columns} != set(expected_columns) or primary != expected_primary:
            raise ValueError("A saved table has an unsupported shape")
    for group in OPTIONAL_GROUPS.get(name, []):
        if tables & group and not group <= tables:
            raise ValueError("A feature store is incomplete")
    if name == "workspace":
        row = connection.execute("SELECT value FROM workspace_meta WHERE key='schema_version'").fetchone()
        if not row or row[0] not in ("1", "2", "3"):
            raise ValueError("Unsupported workspace metadata version")
        semantic_version = int(row[0])
        if version not in (0, semantic_version):
            raise ValueError("Workspace version markers disagree")
        if semantic_version >= 2 and "poem_catalog_snapshots" not in tables:
            raise ValueError("The poem catalog is missing")
        if semantic_version >= 3 and "trash_items" not in tables:
            raise ValueError("The workspace Trash is missing")
    if name == "library" and version >= 2 and "trash_items" not in tables:
        raise ValueError("The library Trash is missing")
