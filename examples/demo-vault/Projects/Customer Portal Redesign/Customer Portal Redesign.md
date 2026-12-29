---
type: project
id: pf-portal02
name: Customer Portal Redesign
description: Modernize the self-service customer portal with unified SSO, real-time order tracking, and mobile-first dashboards.
category: Product
status: active
priority: critical
start_date: 2026-11-15
end_date: 2027-03-31
owner: Marina Costa
tags:
  - project
  - web
  - ux
---

# Customer Portal Redesign

## Overview

End-to-end redesign of the B2B customer portal to reduce support tickets by 30% and unify desktop & mobile order visibility.

## Tasks

- [x] Conduct customer interviews & funnel audit [id:: pft-cp020001] [status:: done] [priority:: high] [start:: 2026-11-15] [due:: 2026-11-30] [completed:: 2026-11-29] [progress:: 100] [owner:: Marina Costa] [est_hours:: 20] [actual_hours:: 18]
- [x] Deliver Figma design system & component tokens [id:: pft-cp020002] [status:: done] [priority:: high] [start:: 2026-12-01] [due:: 2026-12-15] [completed:: 2026-12-14] [progress:: 100] [owner:: Lucas Rocha] [depends:: pft-cp020001] [est_hours:: 36] [actual_hours:: 38]
- [x] Implement OIDC single sign-on middleware [id:: pft-cp020003] [status:: done] [priority:: critical] [start:: 2026-12-08] [due:: 2026-12-22] [completed:: 2026-12-21] [progress:: 100] [owner:: Pedro Alves] [est_hours:: 28] [actual_hours:: 30]
- [ ] Build real-time shipment tracking API [id:: pft-cp020004] [status:: in-progress] [priority:: high] [start:: 2026-12-20] [due:: 2027-01-18] [progress:: 55] [owner:: Pedro Alves] [depends:: pft-cp020003] [est_hours:: 40] [actual_hours:: 22]
- [ ] Build responsive order history & invoice views [id:: pft-cp020005] [status:: in-progress] [priority:: high] [start:: 2026-12-18] [due:: 2027-01-25] [progress:: 45] [owner:: Lucas Rocha] [depends:: pft-cp020002] [est_hours:: 44] [actual_hours:: 20]
- [ ] Integrate ERP webhook status updates [id:: pft-cp020006] [status:: blocked] [priority:: critical] [start:: 2027-01-05] [due:: 2027-01-28] [progress:: 15] [owner:: Pedro Alves] [depends:: pft-cp020004] [est_hours:: 24]
- [ ] Accessibility WCAG 2.1 AA audit & fixes [id:: pft-cp020007] [status:: todo] [priority:: medium] [start:: 2027-01-29] [due:: 2027-02-15] [progress:: 0] [owner:: Lucas Rocha] [depends:: pft-cp020005] [est_hours:: 18]
- [ ] Run pilot beta with 15 key enterprise accounts [id:: pft-cp020008] [status:: todo] [priority:: high] [start:: 2027-02-16] [due:: 2027-03-10] [progress:: 0] [owner:: Marina Costa] [depends:: pft-cp020006, pft-cp020007] [est_hours:: 24]
- [ ] Production cutover & legacy portal sunset [id:: pft-cp020009] [status:: todo] [priority:: critical] [start:: 2027-03-11] [due:: 2027-03-31] [progress:: 0] [owner:: Marina Costa] [depends:: pft-cp020008] [est_hours:: 16]

## Milestones

- [x] UX Research & Design System Sign-Off [id:: pfm-cp020001] [status:: achieved] [planned:: 2026-12-15] [actual:: 2026-12-14] [deliverables:: Figma UI Kit, User Journey Maps]
- [ ] Core Portal MVP Feature Complete [id:: pfm-cp020002] [status:: in-progress] [planned:: 2027-01-31] [deliverables:: SSO Login, Order History, Tracking API]
- [ ] Enterprise Beta Launch [id:: pfm-cp020003] [status:: planned] [planned:: 2027-02-16] [deliverables:: Beta Environment, Feedback Telemetry]
- [ ] General Availability Release [id:: pfm-cp020004] [status:: planned] [planned:: 2027-03-31] [deliverables:: Production Cutover, Runbook]

## Decisions

- Use OIDC with PKCE for all customer SSO flows [id:: pfd-cp020001] [date:: 2026-12-05] [context:: Eliminates legacy password storage and satisfies enterprise security audits.] [tasks:: pft-cp020003] [[Projects/Customer Portal Redesign/meetings/2026-12-15 - UX Design Review]]
- Adopt progressive enhancement for mobile invoice downloads [id:: pfd-cp020002] [date:: 2026-12-15] [context:: Reduces mobile data payload by 60% on low-bandwidth field connections.] [tasks:: pft-cp020005] [[Projects/Customer Portal Redesign/analysis/Checkout Funnel Analysis]]

## Risks

- Legacy ERP sandbox downtime delaying webhook testing [id:: pfr-cp020001] [probability:: high] [impact:: high] [status:: open] [owner:: Pedro Alves] [mitigation:: Stand up deterministic mock webhook replay server in staging.]

## Issues

- ERP firewall whitelist ticket pending IT approval [id:: pfi-cp020001] [severity:: high] [status:: investigating] [owner:: Pedro Alves] [created:: 2026-12-20]

## Related Notes

- [[Projects/Customer Portal Redesign/meetings/2026-12-15 - UX Design Review]] (meeting)
- [[Projects/Customer Portal Redesign/analysis/Checkout Funnel Analysis]] (analysis)

## External Links

- [Portal Frontend Repo](https://github.com/example/customer-portal) [id:: pfl-cp020001] [kind:: project-ref] [provider:: github] [ref:: example/customer-portal]
