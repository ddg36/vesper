-- Controlling Pi from vesper.
-- Rule: Pi owns the VALUES (settings.json, session, models, auth).
-- vesper stores CATALOGS to build the control UI, plus usage METRICS.
--   current model/thinking   -> RPC get_state (lives in the Pi session)
--   available models         -> RPC get_available_models (models.json + providers)
--   favorites for cycling    -> setting enabledModels
--   thinking per model       -> setting modelThinkingLevels
--   skill/prompt/extension commands -> RPC get_commands (+ pi_resources)
--   SYSTEM.md, AGENTS.md, models.json -> pi_resources + pi_operations channel 'file'
--   Pi version/binary        -> app_state 'pi.install'

-- Catalog of Pi settings (docs/settings.md, Pi 0.87). The value lives in
-- <agent-dir>/settings.json or <project>/.pi/settings.json, never here.
-- path: dotted JSON path, also the i18n key. default_value NULL = computed by Pi.
-- tui_only: only affects Pi's terminal UI; the web UI may hide it.
-- agent_only: cannot be set per project.
CREATE TABLE pi_settings_catalog (
  path          TEXT    PRIMARY KEY,
  category      TEXT    NOT NULL,
  value_type    TEXT    NOT NULL CHECK (value_type IN ('bool', 'choice', 'number', 'text', 'list', 'object')),
  options       TEXT    CHECK (options IS NULL OR json_valid(options)),
  default_value TEXT    CHECK (default_value IS NULL OR json_valid(default_value)),
  tui_only      INTEGER NOT NULL DEFAULT 0 CHECK (tui_only IN (0, 1)),
  agent_only    INTEGER NOT NULL DEFAULT 0 CHECK (agent_only IN (0, 1)),
  description   TEXT    NOT NULL,
  CHECK ((value_type = 'choice') = (options IS NOT NULL))
) WITHOUT ROWID;

INSERT INTO pi_settings_catalog (path, category, value_type, options, default_value, tui_only, agent_only, description) VALUES
  ('defaultProvider', 'model', 'text', NULL, NULL, 0, 0, 'Startup AI provider'),
  ('defaultModel', 'model', 'text', NULL, NULL, 0, 0, 'Startup model ID'),
  ('defaultThinkingLevel', 'model', 'choice', '["off","minimal","low","medium","high","xhigh","max"]', '"medium"', 0, 0, 'Startup thinking level'),
  ('modelThinkingLevels', 'model', 'object', NULL, NULL, 0, 0, 'Per-model startup thinking levels keyed by exact provider/modelId'),
  ('thinkingBudgets', 'model', 'object', NULL, NULL, 0, 0, 'Token budgets for minimal, low, medium, and high thinking levels'),
  ('enabledModels', 'model', 'list', NULL, NULL, 0, 0, 'Model patterns used for startup selection and model cycling'),
  ('hideThinkingBlock', 'model', 'bool', NULL, 'false', 0, 0, 'Hide thinking blocks in the transcript'),
  ('showCacheMissNotices', 'model', 'bool', NULL, 'false', 0, 0, 'Show notices for significant cache misses, successful cache warming, compaction usage, and provider recovery'),
  ('cacheWarming', 'model', 'choice', '["off","streaming","idle"]', '"streaming"', 0, 0, 'Keep eligible provider prompt caches warm during active runs or, with "idle", between runs'),
  ('steeringMode', 'interaction', 'choice', '["all","one-at-a-time"]', '"one-at-a-time"', 0, 0, 'How queued steering messages are delivered'),
  ('followUpMode', 'interaction', 'choice', '["all","one-at-a-time"]', '"one-at-a-time"', 0, 0, 'How queued follow-up messages are delivered'),
  ('externalEditor', 'interaction', 'text', NULL, NULL, 1, 0, 'Command opened by the external-editor keybinding'),
  ('doubleEscapeAction', 'interaction', 'choice', '["tree","fork","none"]', '"tree"', 1, 0, 'Action for double Escape with an empty editor'),
  ('treeFilterMode', 'interaction', 'choice', '["default","no-tools","user-only","labeled-only","all"]', '"default"', 0, 0, 'Initial filter used by /tree'),
  ('defaultProjectTrust', 'interaction', 'choice', '["ask","always","never"]', '"ask"', 0, 1, 'Fallback project-trust behavior'),
  ('defaultTools', 'tools', 'list', NULL, '["read","bash","edit","write"]', 0, 0, 'Built-in tools enabled at startup'),
  ('sessionDir', 'sessions', 'text', NULL, NULL, 0, 0, 'Session storage directory'),
  ('compaction.enabled', 'compaction', 'bool', NULL, 'true', 0, 0, 'Enable automatic compaction'),
  ('compaction.reserveTokens', 'compaction', 'number', NULL, '16384', 0, 0, 'Tokens reserved for the model response'),
  ('compaction.keepRecentTokens', 'compaction', 'number', NULL, '20000', 0, 0, 'Recent tokens retained without summarization'),
  ('compaction.modelOverrides', 'compaction', 'object', NULL, NULL, 0, 0, 'Per-model token settings keyed by exact provider/modelId'),
  ('branchSummary.reserveTokens', 'branches', 'number', NULL, '16384', 0, 0, 'Tokens reserved when summarizing branch history'),
  ('branchSummary.skipPrompt', 'branches', 'bool', NULL, 'false', 0, 0, 'Skip the branch-summary prompt and default to no summary'),
  ('theme', 'display', 'text', NULL, NULL, 1, 0, 'Built-in or custom theme name'),
  ('quietStartup', 'display', 'bool', NULL, 'false', 1, 0, 'Hide the startup header'),
  ('tuiMode', 'display', 'choice', '["regular","fullscreen"]', '"regular"', 1, 0, 'Interactive terminal UI mode'),
  ('fullscreenExitOutput', 'display', 'choice', '["transcript","resume-hint"]', '"transcript"', 1, 0, 'Output printed when fullscreen mode exits'),
  ('fullscreenScrollbar', 'display', 'choice', '["auto","always","hidden"]', '"auto"', 1, 0, 'Fullscreen transcript scrollbar behavior'),
  ('fullscreenCopyOnSelect', 'display', 'bool', NULL, 'true', 1, 0, 'Copy selected text automatically in fullscreen mode'),
  ('editorPaddingX', 'display', 'number', NULL, '0', 1, 0, 'Horizontal editor padding from 0 to 3 cells'),
  ('outputPad', 'display', 'choice', '[0,1]', '1', 1, 0, 'Horizontal transcript padding'),
  ('autocompleteMaxVisible', 'display', 'number', NULL, '5', 1, 0, 'Visible autocomplete entries, from 3 to 20'),
  ('showHardwareCursor', 'display', 'bool', NULL, 'false', 1, 0, 'Show the terminal cursor while Pi positions it for input methods'),
  ('terminal.showImages', 'display', 'bool', NULL, 'true', 1, 0, 'Display inline images when supported'),
  ('terminal.imageWidthCells', 'display', 'number', NULL, '60', 1, 0, 'Preferred inline image width in terminal cells'),
  ('terminal.clearOnShrink', 'display', 'bool', NULL, 'false', 1, 0, 'Clear empty rows when rendered content shrinks'),
  ('terminal.showTerminalProgress', 'display', 'bool', NULL, 'false', 1, 0, 'Show OSC 9;4 progress in the terminal tab'),
  ('terminal.hyperlinks', 'display', 'choice', '[true,false,"auto"]', '"auto"', 1, 0, 'Override OSC 8 hyperlink detection'),
  ('terminal.images', 'display', 'choice', '["kitty","iterm2","auto",false]', '"auto"', 1, 0, 'Override inline-image protocol detection'),
  ('terminal.trueColor', 'display', 'choice', '[true,false,"auto"]', '"auto"', 1, 0, 'Override true-color detection'),
  ('images.autoResize', 'display', 'bool', NULL, 'true', 0, 0, 'Resize images to at most 2000 by 2000 pixels before sending them to a model'),
  ('images.blockImages', 'display', 'bool', NULL, 'false', 0, 0, 'Prevent images from being sent to models'),
  ('markdown.codeBlockIndent', 'display', 'text', NULL, '"  "', 1, 0, 'Prefix used to indent rendered code blocks'),
  ('markdown.mermaid', 'display', 'choice', '["off","final","streaming"]', '"streaming"', 0, 0, 'Mermaid rendering mode'),
  ('transport', 'network', 'choice', '["auto","sse","websocket","websocket-cached"]', '"auto"', 0, 0, 'Preferred transport for AI providers that support multiple transports'),
  ('httpProxy', 'network', 'text', NULL, NULL, 0, 1, 'Proxy URL applied as HTTP_PROXY and HTTPS_PROXY for Pi-managed HTTP clients'),
  ('httpIdleTimeoutMs', 'network', 'number', NULL, '300000', 0, 0, 'HTTP header and body idle timeout in milliseconds'),
  ('websocketConnectTimeoutMs', 'network', 'number', NULL, '15000', 0, 0, 'WebSocket connection timeout in milliseconds'),
  ('retry.enabled', 'network', 'bool', NULL, 'true', 0, 0, 'Enable automatic agent-level retry for transient failures'),
  ('retry.maxRetries', 'network', 'number', NULL, '3', 0, 0, 'Maximum agent-level retry attempts'),
  ('retry.baseDelayMs', 'network', 'number', NULL, '2000', 0, 0, 'Initial exponential-backoff delay in milliseconds'),
  ('retry.maxAgentDelayMs', 'network', 'number', NULL, '60000', 0, 0, 'Maximum agent-level retry delay in milliseconds'),
  ('retry.provider.timeoutMs', 'network', 'number', NULL, NULL, 0, 0, 'Provider request timeout in milliseconds'),
  ('retry.provider.maxRetries', 'network', 'number', NULL, '0', 0, 0, 'Provider-level retry attempts'),
  ('retry.provider.maxRetryDelayMs', 'network', 'number', NULL, '60000', 0, 0, 'Maximum server-requested delay in milliseconds'),
  ('shellPath', 'shell', 'text', NULL, NULL, 0, 0, 'Custom shell executable path'),
  ('shellCommandPrefix', 'shell', 'text', NULL, NULL, 0, 0, 'Prefix prepended to every shell command'),
  ('npmCommand', 'shell', 'list', NULL, '["npm"]', 0, 0, 'Command and arguments used for npm package lookup and installation'),
  ('packages', 'resources', 'list', NULL, '[]', 0, 0, 'npm, git, or local Pi package sources'),
  ('extensions', 'resources', 'list', NULL, '[]', 0, 0, 'Extension files or directories'),
  ('skills', 'resources', 'list', NULL, '[]', 0, 0, 'Skill files or directories'),
  ('prompts', 'resources', 'list', NULL, '[]', 0, 0, 'Prompt-template files or directories'),
  ('themes', 'resources', 'list', NULL, '[]', 0, 0, 'Theme files or directories'),
  ('enableSkillCommands', 'resources', 'bool', NULL, 'true', 0, 0, 'Register skills as /skill:name commands'),
  ('collapseChangelog', 'updates', 'bool', NULL, 'false', 1, 0, 'Show a condensed changelog after an update'),
  ('enableInstallTelemetry', 'updates', 'bool', NULL, 'true', 0, 0, 'Enable anonymous install/update reporting and selected provider attribution headers'),
  ('enableAnalytics', 'updates', 'bool', NULL, 'false', 0, 0, 'Opt in to analytics data sharing'),
  ('warnings.anthropicExtraUsage', 'updates', 'bool', NULL, 'true', 0, 0, 'Warn when Anthropic subscription authentication may use paid extra usage');

-- Everything vesper can do to Pi and THROUGH WHAT. RPC is not enough: Aurora
-- also used its own Pi extension, files and the Pi package directly.
--   rpc       : official RPC command (docs/rpc-commands.md)
--   extension : action of the vesper-session-control extension inside Pi
--               (internal APIs: SettingsManager, trust, auth, navigateTree)
--   file      : vesper edits a file in <agent-dir> (SYSTEM.md...)
--   package   : node script importing the Pi package (list sessions...)
--   process   : vesper manages the process (spawn, restart, kill)
--   ui        : handled by the vesper UI without touching Pi
-- command = slash command that triggers it (without '/'), if any.
-- User skill/prompt/extension commands are NOT here: get_commands lists them.
CREATE TABLE pi_operations (
  id               TEXT    PRIMARY KEY,
  channel          TEXT    NOT NULL CHECK (channel IN ('rpc', 'extension', 'file', 'package', 'process', 'ui')),
  method           TEXT    NOT NULL,
  command          TEXT    UNIQUE,
  usage            TEXT,
  requires_session INTEGER NOT NULL DEFAULT 1 CHECK (requires_session IN (0, 1)),
  description      TEXT    NOT NULL,
  CHECK ((command IS NULL) = (usage IS NULL))
) WITHOUT ROWID;

INSERT INTO pi_operations (id, channel, method, command, usage, requires_session, description) VALUES
  -- Conversation
  ('turn.send',             'rpc',       'prompt',                        NULL,            NULL,                      1, 'Send a user message'),
  ('turn.steer',            'rpc',       'steer',                         NULL,            NULL,                      1, 'Correct Pi while it is answering'),
  ('turn.follow_up',        'rpc',       'follow_up',                     NULL,            NULL,                      1, 'Queue a message for later'),
  ('turn.abort',            'rpc',       'abort',                         NULL,            NULL,                      1, 'Stop the current answer'),
  ('turn.clear_queue',      'rpc',       'clear_queue',                   NULL,            NULL,                      1, 'Clear queued messages'),
  ('turn.steering_mode',    'rpc',       'set_steering_mode',             NULL,            NULL,                      1, 'Steering delivery: all / one-at-a-time'),
  ('turn.follow_up_mode',   'rpc',       'set_follow_up_mode',            NULL,            NULL,                      1, 'Follow-up delivery: all / one-at-a-time'),
  ('turn.last_text',        'rpc',       'get_last_assistant_text',       'copy',          '/copy',                   1, 'Last assistant message'),
  ('bash.run',              'rpc',       'bash',                          NULL,            NULL,                      1, 'Shell command (!command)'),
  ('bash.abort',            'rpc',       'abort_bash',                    NULL,            NULL,                      1, 'Stop the shell command'),
  -- State and session
  ('state.get',             'rpc',       'get_state',                     NULL,            NULL,                      1, 'Model, thinking, streaming, current session'),
  ('session.messages',      'rpc',       'get_messages',                  NULL,            NULL,                      1, 'Session messages'),
  ('session.entries',       'rpc',       'get_entries',                   NULL,            NULL,                      1, 'Raw .jsonl entries'),
  ('session.new',           'rpc',       'new_session',                   'new',           '/new',                    0, 'Clean session in a new chat'),
  ('session.switch',        'rpc',       'switch_session',                'resume',        '/resume [id]',            0, 'Resume another Pi session'),
  ('session.list',          'package',   'sessions.mjs',                  NULL,            NULL,                      0, 'List sessions with the Pi SessionManager'),
  ('session.rename',        'rpc',       'set_session_name',              'name',          '/name <name>',            1, 'Name the session'),
  ('session.stats',         'rpc',       'get_session_stats',             'session',       '/session',                1, 'Tokens, cost and context usage'),
  ('session.tree',          'rpc',       'get_tree',                      'tree',          '/tree',                   1, 'Tree of branches, forks and retries'),
  ('session.navigate',      'extension', 'tree',                          NULL,            NULL,                      1, 'Jump to another branch of the tree (navigateTree)'),
  ('session.label',         'extension', 'label',                         NULL,            NULL,                      1, 'Label an entry'),
  ('session.fork_messages', 'rpc',       'get_fork_messages',             NULL,            NULL,                      1, 'Messages that can be forked from'),
  ('session.fork',          'rpc',       'fork',                          'fork',          '/fork [entryId]',         1, 'Fork from a message'),
  ('session.clone',         'rpc',       'clone',                         'clone',         '/clone',                  1, 'Duplicate the active branch'),
  ('session.export_html',   'rpc',       'export_html',                   'export',        '/export',                 1, 'Export to HTML'),
  ('session.export_jsonl',  'extension', 'export',                        NULL,            NULL,                      1, 'Export to .jsonl with the Pi exporter'),
  ('session.import',        'file',      'sessions/',                     'import',        '/import <path.jsonl>',    0, 'Copy a .jsonl and resume it'),
  ('session.share',         'process',   'gh gist',                       'share',         '/share',                  1, 'Upload as a private gist (requires gh)'),
  ('session.cache_notices', 'extension', 'cache-notices',                 NULL,            NULL,                      1, 'Cache miss notices per entry'),
  -- Context
  ('context.compact',       'rpc',       'compact',                       'compact',       '/compact [instructions]', 1, 'Summarize old context, keep the recent part'),
  ('context.auto_compact',  'rpc',       'set_auto_compaction',           NULL,            NULL,                      1, 'Toggle automatic compaction'),
  ('context.auto_retry',    'rpc',       'set_auto_retry',                NULL,            NULL,                      1, 'Toggle automatic retries'),
  ('context.abort_retry',   'rpc',       'abort_retry',                   NULL,            NULL,                      1, 'Stop a retry in progress'),
  -- Model and thinking
  ('model.set',             'rpc',       'set_model',                     'model',         '/model [provider/id]',    1, 'Change model'),
  ('model.next',            'rpc',       'cycle_model',                   NULL,            NULL,                      1, 'Next favorite model'),
  ('model.previous',        'extension', 'cycle-backward',                NULL,            NULL,                      1, 'Previous favorite model'),
  ('model.available',       'rpc',       'get_available_models',          NULL,            NULL,                      1, 'Models with configured credentials'),
  ('model.refresh',         'extension', 'refresh-models',                NULL,            NULL,                      1, 'Refresh provider model catalogs'),
  ('model.favorites',       'extension', 'model-config',                  'scoped-models', '/scoped-models',          0, 'Favorites for cycling and thinking per model'),
  ('model.default',         'extension', 'default-model',                 NULL,            NULL,                      0, 'Default model for new sessions'),
  ('thinking.set',          'rpc',       'set_thinking_level',            'thinking',      '/thinking [level]',       1, 'Change reasoning level'),
  ('thinking.next',         'rpc',       'cycle_thinking_level',          NULL,            NULL,                      1, 'Next reasoning level'),
  ('thinking.available',    'rpc',       'get_available_thinking_levels', NULL,            NULL,                      1, 'Levels supported by the model'),
  -- Configuration and resources
  ('settings.edit',         'extension', 'preferences',                   'settings',      '/settings',               0, 'Pi settings through SettingsManager (validates and saves)'),
  ('resources.manage',      'extension', 'resources',                     'resources',     '/resources',              0, 'Enable extensions, skills, prompts, themes and packages'),
  ('commands.list',         'rpc',       'get_commands',                  NULL,            NULL,                      1, 'Skill, prompt and extension commands'),
  ('system.edit',           'file',      'SYSTEM.md',                     NULL,            NULL,                      0, 'Replace the system prompt'),
  ('system.append_edit',    'file',      'APPEND_SYSTEM.md',              NULL,            NULL,                      0, 'Extra system prompt instructions'),
  ('context_md.edit',       'file',      'AGENTS.md',                     NULL,            NULL,                      0, 'Global user instructions'),
  ('models_json.edit',      'file',      'models.json',                   NULL,            NULL,                      0, 'Custom endpoints and models'),
  ('keybindings.read',      'package',   'interface.mjs',                 NULL,            NULL,                      0, 'Pi keybindings and built-in commands'),
  ('project.trust',         'extension', 'trust',                         'trust',         '/trust',                  0, 'Decide workspace trust'),
  -- Credentials (never pass through vesper: Pi keeps them in auth.json)
  ('auth.login',            'extension', 'auth',                          'login',         '/login <provider>',       0, 'API key or OAuth login inside Pi'),
  ('auth.cancel',           'extension', 'auth-cancel',                   NULL,            NULL,                      0, 'Cancel an OAuth login in progress'),
  ('auth.logout',           'extension', 'auth',                          'logout',        '/logout <provider>',      0, 'Remove a provider''s credentials'),
  -- Process
  ('process.reload',        'extension', 'reload',                        'reload',        '/reload',                 0, 'Reload extensions, skills and prompts without killing Pi'),
  ('process.stop',          'process',   'kill',                          'quit',          '/quit',                   1, 'Stop this chat''s Pi'),
  ('process.changelog',     'package',   'CHANGELOG.md',                  'changelog',     '/changelog',              0, 'Changes in the installed version'),
  ('ui.hotkeys',            'ui',        'hotkeys',                       'hotkeys',       '/hotkeys',                0, 'ai-chat keyboard shortcuts');

-- Per-turn metrics (Pi agent_end event). Numbers, not content:
-- they feed stats, cost and energy without re-reading the .jsonl files.
CREATE TABLE pi_usage (
  id                 INTEGER PRIMARY KEY,
  user_id            INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id            TEXT    REFERENCES chats(id) ON DELETE SET NULL,
  pi_session_id      TEXT    REFERENCES pi_resources(id) ON DELETE SET NULL,
  provider           TEXT    NOT NULL,
  model              TEXT    NOT NULL,
  thinking           TEXT    CHECK (thinking IS NULL OR thinking IN ('off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')),
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd           REAL    NOT NULL DEFAULT 0,
  tool_calls         INTEGER NOT NULL DEFAULT 0,
  context_tokens     INTEGER,
  context_window     INTEGER,
  duration_ms        INTEGER,
  created_at         INTEGER NOT NULL
);
CREATE INDEX idx_pi_usage_user  ON pi_usage(user_id, created_at DESC);
CREATE INDEX idx_pi_usage_model ON pi_usage(user_id, provider, model, created_at DESC);
CREATE INDEX idx_pi_usage_chat  ON pi_usage(chat_id, created_at DESC) WHERE chat_id IS NOT NULL;
