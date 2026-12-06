<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Daily development reports

When the user asks for an Agent Portal daily dev log or a report based on commits, read and follow `docs/dev-log-reporting-guide.md`.

## Slack bot reads this schema

A separate private repo (`eps-slack-bot`) reads the database directly with the read-only role `slack_bot_reader`: since 2026-12-06 every table and view in schema `public` (rollout `supabase/rollouts/2026-12-06-slack-bot-read-all.sql`; never `portal_account.password_hash` or the `push_subscriptions` keys). Its tools still name these config tables and columns: `portal_account` (id, email, name, is_active, agent_id, position_id, manager_id, created_at), `positions`, `roles`, `user_roles`, `role_permissions`, `permissions`, `agent_members`, `enrollment_option_sets`, `enrollment_options`, `table_column`, `table_column_option`, `slack_bot_users`; its knowledge base (`eps-slack-bot/kb/`) describes the business tables (health_mart, pc_mart, enrollment_*, tasks, leads…). When you add a table, re-run that rollout so the bot can read it (every table has RLS). It also calls `POST /api/enrollment/import/dry-run` and `POST /api/slack-bot/actions` (approved access changes and real imports). When you rename or drop any of these columns, or change those routes' request/response, update the bot too. Spec: `docs/superpowers/specs/2026-11-14-slack-support-bot-design.md`.
