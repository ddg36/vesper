-- The folder a chat's Pi works in (its cwd: Pi finds that project's
-- AGENTS.md and .pi/ there) and what "inside the workspace" means for its
-- permissions. Absolute path; NULL = the person's default
-- (`users.workspace_root`). Chosen while the chat is empty, fixed after.
ALTER TABLE chats ADD COLUMN workspace TEXT;
