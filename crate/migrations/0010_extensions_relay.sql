-- ── EXTENSIONS ────────────────────────────
-- vesper extensions: pieces that run outside the app (browser, VS Code) and
-- need per-user config that survives a hard reload, a reinstall or a new
-- browser. Aurora kept them as loose JSON blobs ('extension:bold:state',
-- 'messageTiming', 'autoContinue', chrome.storage...) and lost some on reload.
-- The config shape is validated by vesper per extension; the DB checks JSON.

CREATE TABLE extensions (
  id             TEXT    PRIMARY KEY,
  host           TEXT    NOT NULL CHECK (host IN ('browser', 'vscode', 'pi')),
  name           TEXT    NOT NULL,
  description    TEXT    NOT NULL,
  default_config TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(default_config))
) WITHOUT ROWID;

INSERT INTO extensions (id, host, name, description, default_config) VALUES
  ('relay',   'browser', 'Cloud relay',   'Lets web chats (ChatGPT, Gemini, Claude...) call vesper tools',
   '{"tool_delay_ms":0,"auto_continue_delay_ms":0,"auto_continue_prompt":"Continue with the work.","tool_format":"default","steering_mode":"one-at-a-time"}'),
  ('bold',    'browser', 'Bold highlight', 'Highlights bold text on web pages with the vesper accent', '{"mode":"theme"}'),
  ('youtube', 'browser', 'YouTube',       'Transcript capture and ambient mode control',                '{"ambient_mode":false}'),
  ('suno',    'browser', 'Suno audio',    'Audio processing for suno.com tabs',                         '{}'),
  ('sidebar', 'browser', 'Side panel',    'vesper inside the browser side panel',                       '{}'),
  ('vscode',  'vscode',  'VS Code',       'Selection actions, Studio editing and theme sync',           '{}');

CREATE TABLE user_extensions (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id TEXT  NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  config     TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  session_id TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, extension_id)
) WITHOUT ROWID;

-- ── RELAY ENDPOINTS ───────────────────────
-- One conversational surface a web AI lives in: a tab, a side panel pane or
-- an embedded frame. This is how 5-6 ChatGPT tabs coexist without their tool
-- results colliding: every tool run is bound to exactly one endpoint.
-- id is the LOGICAL identity (Aurora: provider|pane, else conversation URL,
-- else tab:<id>); tab_id/window_id/frame_id are the current PHYSICAL
-- binding and change every browser session.
-- Liveness (heartbeats) stays in memory; only state changes are written.
-- On startup every endpoint is 'offline' until its tab checks in again.
-- Conversation content is NEVER stored: it lives on the provider's site.
CREATE TABLE endpoints (
  id                     TEXT    PRIMARY KEY,
  user_id                INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider               TEXT    NOT NULL,
  conversation_key       TEXT,
  pane_id                TEXT,
  surface                TEXT    NOT NULL DEFAULT 'tab' CHECK (surface IN ('tab', 'sidepanel', 'embedded')),
  label                  TEXT,
  page_title             TEXT,
  -- current physical binding
  session_id             TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  window_id              INTEGER,
  tab_id                 INTEGER,
  frame_id               INTEGER,
  status                 TEXT    NOT NULL DEFAULT 'offline'
                         CHECK (status IN ('idle', 'busy', 'discarded', 'offline')),
  -- per-endpoint overrides of the relay extension config (NULL = use global)
  tool_delay_ms          INTEGER CHECK (tool_delay_ms IS NULL OR tool_delay_ms BETWEEN -1 AND 60000),
  auto_continue          INTEGER NOT NULL DEFAULT 0 CHECK (auto_continue IN (0, 1)),
  auto_continue_delay_ms INTEGER CHECK (auto_continue_delay_ms IS NULL OR auto_continue_delay_ms BETWEEN -1 AND 60000),
  auto_continue_prompt   TEXT,
  -- current agent cycle: survives a reload of the tab or of vesper
  cycle_iteration        INTEGER NOT NULL DEFAULT 0,
  pending_attachment     TEXT,
  chat_id                TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  last_seen_at           INTEGER,
  created_at             INTEGER NOT NULL,
  updated_at             INTEGER NOT NULL
);
CREATE INDEX idx_endpoints_user     ON endpoints(user_id, status, provider);
CREATE INDEX idx_endpoints_physical ON endpoints(session_id, tab_id, frame_id) WHERE tab_id IS NOT NULL;

-- ── TOOL RUNS ─────────────────────────────
-- Every tool executed on behalf of an AI (web relay, Pi, MCP client, VS Code).
-- Two jobs, both small:
--   1. Idempotency: a relay that retries or a tab that reloads between run
--      and delivery gets the SAME result, the tool never runs twice.
--      request_id is the caller's key; pending_result keeps the full output
--      only until it is delivered, then it is cleared.
--   2. Recent history for the UI and stats: tool, status, timing, a preview.
-- The app prunes old rows per user; full outputs are never kept.
CREATE TABLE tool_runs (
  id             TEXT    PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source         TEXT    NOT NULL CHECK (source IN ('relay', 'pi', 'mcp', 'vscode')),
  endpoint_id    TEXT    REFERENCES endpoints(id) ON DELETE SET NULL,
  chat_id        TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  session_id     TEXT    REFERENCES sessions(id) ON DELETE SET NULL,
  request_id     TEXT,
  tool           TEXT    NOT NULL,
  input_hash     TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'running'
                 CHECK (status IN ('running', 'done', 'failed', 'denied', 'cancelled')),
  result_preview TEXT,
  result_bytes   INTEGER,
  pending_result TEXT,
  error          TEXT,
  duration_ms    INTEGER,
  created_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  delivered_at   INTEGER,
  CHECK (delivered_at IS NULL OR pending_result IS NULL)
);
CREATE UNIQUE INDEX idx_tool_runs_request ON tool_runs(user_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX idx_tool_runs_recent   ON tool_runs(user_id, created_at DESC);
CREATE INDEX idx_tool_runs_endpoint ON tool_runs(endpoint_id, created_at DESC) WHERE endpoint_id IS NOT NULL;

-- ── QUICK PROMPTS ─────────────────────────
-- Steering prompts shown in the relay HUD and ai-chat ('/plan', '/debug'...).
-- user_id NULL = built-in (English text; the UI localizes by id). Built-ins
-- are never edited in place: a user hides one by listing its id in the relay
-- extension config ("hidden_prompts") and adds their own rows instead.
CREATE TABLE quick_prompts (
  id         TEXT    PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
  label      TEXT    NOT NULL,
  prompt     TEXT    NOT NULL,
  tier       TEXT    NOT NULL DEFAULT 'simple' CHECK (tier IN ('simple', 'advanced')),
  position   REAL    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_quick_prompts_user ON quick_prompts(user_id, tier, position);

INSERT INTO quick_prompts (id, user_id, label, prompt, tier, position, created_at) VALUES
  ('implement',        NULL, 'Implement',    'Implement the complete solution with working code, imports and usage examples. Explain each file and how to test it.', 'simple', 1, 0),
  ('plan',             NULL, 'Plan',         'Make a step-by-step plan before touching code. Identify files, risks, decisions and acceptance criteria. Do not edit anything yet.', 'simple', 2, 0),
  ('debug',            NULL, 'Debug',        'Find the root cause of the current problem. Add diagnostics, reproduce the failure and propose the minimal fix. Do not break anything that already works.', 'simple', 3, 0),
  ('explain',          NULL, 'Explain',      'Explain the code or concept in plain language, with a mental model and examples. Avoid unnecessary jargon.', 'simple', 4, 0),
  ('refactor',         NULL, 'Refactor',     'Refactor without changing behavior. Improve readability, separation of concerns and tests. Show before/after.', 'simple', 5, 0),
  ('tests',            NULL, 'Tests',        'Add automated tests for the current case. Include happy paths, edge cases and errors. Run what you can.', 'simple', 6, 0),
  ('optimize',         NULL, 'Optimize',     'Optimize performance without sacrificing clarity. Measure before and after. Explain the trade-offs and why they are worth it.', 'simple', 7, 0),
  ('cycle_dry',        NULL, 'DRY cycle',    'Apply DRY safely:
1. Analysis: detect real duplication of logic, configuration and decisions.
2. Classification: tell real from apparent duplication and justify it.
3. Design: propose an abstraction without coupling modules or breaking contracts.
4. Incremental refactor: apply small, safe changes, with tests if they exist.
5. Verification: confirm external behavior did not change.
6. Documentation: explain what was unified, why and with which criteria.', 'advanced', 8, 0),
  ('cycle_refactor',   NULL, 'Refactor cycle', 'Refactor in phases:
1. Establish a behavior baseline.
2. Identify code smells and prioritize them.
3. Apply small, verifiable transformations.
4. Keep tests green at every step.
5. Compare before/after and document decisions.', 'advanced', 9, 0),
  ('cycle_study',      NULL, 'Code study',   'Study the code in depth:
1. Trace the main flow from input to output.
2. Identify modules, responsibilities and dependencies.
3. Point out fragile and highly coupled spots.
4. Explain the patterns used and alternatives.
5. Propose an improvement plan that breaks nothing.', 'advanced', 10, 0),
  ('cycle_clean_code', NULL, 'Clean Code zero to hero', 'Apply Clean Code principles:
1. Intention-revealing names.
2. Short, focused functions.
3. Comments that explain why, not what.
4. Consistent formatting.
5. Well-bounded objects and data structures.
6. Clear error handling.
Go through the code and show concrete improvements.', 'advanced', 11, 0),
  ('cycle_debug',      NULL, 'Debug cycle',  'Full debugging cycle:
1. Reproduce the failure and describe it precisely.
2. Form hypotheses and rank them by likelihood.
3. Add targeted, not random, diagnostics.
4. Identify the root cause, not the symptom.
5. Apply the minimal fix.
6. Verify the fix and add a regression test.', 'advanced', 12, 0),
  ('cycle_design',     NULL, 'Design cycle', 'Design a complete solution:
1. Gather functional and non-functional requirements.
2. Explore alternatives and choose with justification.
3. Define architecture, modules and interfaces.
4. Specify risks and mitigations.
5. Deliver a phased implementation plan.', 'advanced', 13, 0),
  ('cycle_architecture', NULL, 'Architecture cycle', 'Evaluate the architecture:
1. Model components and dependencies.
2. Identify bottlenecks and single points of failure.
3. Review scalability, maintainability and security.
4. Propose a target architecture and a migration plan.
5. Define acceptance criteria.', 'advanced', 14, 0),
  ('cycle_system',     NULL, 'System cycle', 'Analyze the whole system:
1. Identify inputs, outputs and actors.
2. Trace data and control flow.
3. Review integrations and contracts.
4. Detect failure modes and a contingency plan.
5. Deliver an executive and a technical view.', 'advanced', 15, 0);

-- Every user starts with every extension enabled and its default config.
CREATE TRIGGER user_extensions_defaults AFTER INSERT ON users BEGIN
  INSERT INTO user_extensions (user_id, extension_id, config, updated_at)
  SELECT NEW.id, id, default_config, NEW.created_at FROM extensions;
END;
