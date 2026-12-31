-- Bio-Research OS Phase 3 Production Indexes (PgBouncer transaction-mode safe)
-- Idempotent migration executed after 001_initial.sql.

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON audit_logs (timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_projects_owner_updated ON projects (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_demo_flag ON projects (is_demo_fixture, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_nodes_gin ON projects USING GIN ((payload -> 'nodes') jsonb_path_ops);
