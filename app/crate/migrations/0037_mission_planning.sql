-- Durable, explicitly requested local mission planning.
ALTER TABLE missions ADD COLUMN plan_status TEXT NOT NULL DEFAULT 'idle'
  CHECK (plan_status IN ('idle', 'queued', 'running', 'ready', 'blocked'));
ALTER TABLE missions ADD COLUMN plan_token TEXT;
ALTER TABLE missions ADD COLUMN plan_queued_at INTEGER;
ALTER TABLE missions ADD COLUMN plan_started_at INTEGER;
ALTER TABLE missions ADD COLUMN plan_invalidated INTEGER NOT NULL DEFAULT 0
  CHECK (plan_invalidated IN (0, 1));
ALTER TABLE missions ADD COLUMN plan_result TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN plan_model TEXT NOT NULL DEFAULT '';
ALTER TABLE missions ADD COLUMN auto_plan INTEGER NOT NULL DEFAULT 0
  CHECK (auto_plan IN (0, 1));
CREATE INDEX idx_missions_plan_queue ON missions(plan_status, plan_queued_at)
  WHERE plan_status IN ('queued', 'running');
