-- Bind grants to their public OAuth client; retain existing ChatGPT credentials.
ALTER TABLE mcp_oauth_links ADD COLUMN client_id TEXT NOT NULL DEFAULT 'https://chatgpt.com/oauth/client.json';
ALTER TABLE mcp_oauth_codes ADD COLUMN client_id TEXT NOT NULL DEFAULT 'https://chatgpt.com/oauth/client.json';
ALTER TABLE mcp_oauth_refresh ADD COLUMN client_id TEXT NOT NULL DEFAULT 'https://chatgpt.com/oauth/client.json';
