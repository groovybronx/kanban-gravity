# Kanban Gravity — Implementation Plans Index

Dated implementation and stabilization plans, ordered chronologically:

1. [`2026-12-07_01-implementation-plan-v1-p2-p3.md`](./2026-12-07_01-implementation-plan-v1-p2-p3.md) — Initial V1, P2, and P3 roadmap (evolved from `0.1.0` to `1.0.0`).
2. [`2026-12-07_02-v1-stabilization-plan.md`](./2026-12-07_02-v1-stabilization-plan.md) — V1 stabilization plan (P0/P1 security, data integrity, business logic, UI/UX, E2E acceptance tests A–I, and deliverables).
3. [`2026-12-08_01-p2-2-advanced-knowledge-search-plan.md`](./2026-12-08_01-p2-2-advanced-knowledge-search-plan.md) — DDD-08 / Step P2.2 plan (structured knowledge categories, cycle-safe superseding chains, token-budgeted `ContextBuilder`, and local multi-term/tag search).
4. [`2026-12-08_02-ddd-25-automate-card-stage-progression-plan.md`](./2026-12-08_02-ddd-25-automate-card-stage-progression-plan.md) — DDD-25 plan (automatic card stage/status progression during `AgentRun` lifecycle, actor-aware `TaskMoved` events, and workflow prompt/skill alignment).
5. [`2026-12-09_01-ddd-09-p2-3-activity-timeline-notifications-bridge-plan.md`](./2026-12-09_01-ddd-09-p2-3-activity-timeline-notifications-bridge-plan.md) — DDD-09 / Step P2.3 plan (dedicated `ActivityTimelineTab`, in-app notification badges, and `PendingInstruction` retry/backoff diagnostics).
6. [`2026-12-09_02-ddd-10-p2-4-git-integration-plan.md`](./2026-12-09_02-ddd-10-p2-4-git-integration-plan.md) — DDD-10 / Step P2.4 plan (read-only `GitService` via `execFile`, branch/commit/file linking on tasks & `AgentRun`, MCP tools, and `OverviewTab` / `CardModal` UI).
7. [`2026-12-09_03-ddd-42-sqlite-cold-start-migration-plan.md`](./2026-12-09_03-ddd-42-sqlite-cold-start-migration-plan.md) — DDD-42 plan (SQLite cold-start pragma ordering, atomic seeding, non-destructive error handling, JSON column `CORRUPT_STORE` surfacing, and post-commit `boards.json` archival/rotation).
