---
type: task
project_forge_id: "pft-cp020010"
project_id: "pf-portal02"
project: "[[Projects/Customer Portal Redesign/Customer Portal Redesign|Customer Portal Redesign]]"
title: "ERP Webhook Payload & Retry Specification"
status: "in-progress"
category: "task"
priority: "high"
progress: 60
owner: "Pedro Alves"
start_date: 2026-12-22
due_date: 2027-01-14
estimated_hours: 16
actual_hours: 9.5
depends_on:
  - "pft-cp020003"
related_notes:
  - "[[Projects/Customer Portal Redesign/meetings/2026-12-15 - UX Design Review]]"
---

# ERP Webhook Payload & Retry Specification

This standalone **Task-per-Note** (`type: task`) demonstrates rich specification storage while staying synced across Project Forge's Task List, Gantt, Kanban, Calendar, and My Day views.

## Specification

- Signature header: `X-ERP-Signature-256` (HMAC-SHA256)
- Retry policy: exponential backoff (30s, 2m, 10m, 1h) with dead-letter queue
- Idempotency key: `event_id` persisted for 72h

## Sub-checklist

- [x] Define JSON schema for shipment status events
- [x] Document HMAC verification flow
- [ ] Confirm timeout SLA with ERP team
- [ ] Add staging replay fixture
