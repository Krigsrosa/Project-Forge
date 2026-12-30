---
type: project
project_forge_id: pf-portal02
project_name: Customer Portal Redesign
description: Modernize the self-service customer portal with unified SSO, real-time order tracking, and mobile-first dashboards.
category: Product
status: active
priority: critical
start_date: 2026-11-15
end_date: 2027-03-31
owner: Marina Costa
budget: 85000
currency: USD
tags:
  - project
  - web
  - ux
---

# Customer Portal Redesign

## Overview

End-to-end redesign of the B2B customer portal to reduce support tickets by 30% and unify desktop & mobile order visibility.

## Tasks

- [x] Conduct customer interviews & funnel audit [id:: pft-cp020001] [status:: done] [priority:: high] [start:: 2026-11-15] [started:: 2026-11-16] [due:: 2026-11-30] [completed:: 2026-11-29] [progress:: 100] [owner:: Marina Costa] [est:: 20] [actual:: 18] [cost:: 4000] [actual_cost:: 3600]
- [x] Deliver Figma design system & component tokens [id:: pft-cp020002] [status:: done] [priority:: high] [start:: 2026-12-01] [started:: 2026-12-02] [due:: 2026-12-15] [completed:: 2026-12-14] [progress:: 100] [owner:: Lucas Rocha] [depends:: pft-cp020001] [est:: 36] [actual:: 38] [cost:: 9000] [actual_cost:: 9500]
- [x] Implement OIDC single sign-on middleware [id:: pft-cp020003] [status:: done] [priority:: critical] [start:: 2026-12-08] [started:: 2026-12-09] [due:: 2026-12-22] [completed:: 2026-12-21] [progress:: 100] [owner:: Pedro Alves] [est:: 28] [actual:: 30] [cost:: 11000] [actual_cost:: 11800]
- [ ] Build real-time shipment tracking API [id:: pft-cp020004] [status:: in-progress] [priority:: high] [start:: 2026-12-20] [started:: 2026-12-20] [due:: 2027-01-18] [bstart:: 2026-12-18] [bdue:: 2027-01-12] [progress:: 55] [owner:: Pedro Alves] [depends:: pft-cp020003] [est:: 40] [actual:: 22] [cost:: 14000] [actual_cost:: 8200]
- [ ] Build responsive order history & invoice views [id:: pft-cp020005] [status:: in-progress] [priority:: high] [start:: 2026-12-18] [started:: 2026-12-19] [due:: 2027-01-25] [progress:: 45] [owner:: Lucas Rocha] [depends:: pft-cp020002:SS+2d] [est:: 44] [actual:: 20] [cost:: 15000] [actual_cost:: 7400]
- [ ] Integrate ERP webhook status updates [id:: pft-cp020006] [status:: blocked] [priority:: critical] [start:: 2027-01-05] [due:: 2027-01-28] [progress:: 15] [owner:: Pedro Alves] [depends:: pft-cp020004] [est:: 24] [cost:: 9500] [actual_cost:: 1800]
- [ ] Weekly customer portal steering sync [id:: pft-cp020011] [status:: todo] [priority:: medium] [start:: 2026-12-29] [due:: 2026-12-29] [owner:: Marina Costa] [est:: 2] [repeat:: weekly]
- [ ] Accessibility WCAG 2.1 AA audit & fixes 🔼 🛫 2027-01-29 📅 2027-02-15 [id:: pft-cp020007] [owner:: Lucas Rocha] [depends:: pft-cp020005] [est:: 18] [cost:: 6000]
- [ ] Run pilot beta with 15 key enterprise accounts [id:: pft-cp020008] [status:: todo] [priority:: high] [start:: 2027-02-16] [due:: 2027-03-10] [progress:: 0] [owner:: Marina Costa] [depends:: pft-cp020006, pft-cp020007] [est:: 24] [cost:: 8500]
- [ ] Production cutover & legacy portal sunset [id:: pft-cp020009] [status:: todo] [priority:: critical] [start:: 2027-03-11] [due:: 2027-03-31] [progress:: 0] [owner:: Marina Costa] [depends:: pft-cp020008] [est:: 16] [cost:: 8000]

## Milestones

- [x] UX Research & Design System Sign-Off [id:: pfm-cp020001] [status:: achieved] [planned:: 2026-12-15] [actual:: 2026-12-14] [deliverables:: Figma UI Kit, User Journey Maps]
- [ ] Core Portal MVP Feature Complete [id:: pfm-cp020002] [status:: in-progress] [planned:: 2027-01-31] [deliverables:: SSO Login, Order History, Tracking API]
- [ ] Enterprise Beta Launch [id:: pfm-cp020003] [status:: planned] [planned:: 2027-02-16] [deliverables:: Beta Environment, Feedback Telemetry]
- [ ] General Availability Release [id:: pfm-cp020004] [status:: planned] [planned:: 2027-03-31] [deliverables:: Production Cutover, Runbook]

## Decisions

- Use OIDC with PKCE for all customer SSO flows [id:: pfd-cp020001] [date:: 2026-12-05] [context:: Eliminates legacy password storage and satisfies enterprise security audits.] [tasks:: pft-cp020003] [[Projects/Customer Portal Redesign/meetings/2026-12-15 - UX Design Review]]
- Adopt progressive enhancement for mobile invoice downloads [id:: pfd-cp020002] [date:: 2026-12-15] [context:: Reduces mobile data payload by 60% on low-bandwidth field connections.] [tasks:: pft-cp020005] [[Projects/Customer Portal Redesign/analysis/Checkout Funnel Analysis]]

## Risks

- Legacy ERP sandbox downtime delaying webhook testing [id:: pfr-cp020001] [probability:: high] [impact:: critical] [status:: open] [owner:: Pedro Alves] [mitigation:: Stand up deterministic mock webhook replay server in staging.]
- Mobile offline caching inconsistency on older iOS Safari [id:: pfr-cp020002] [probability:: medium] [impact:: medium] [status:: monitoring] [owner:: Lucas Rocha] [mitigation:: Add Safari 16+ regression suite in CI.]

## Issues

- ERP firewall whitelist ticket pending IT approval [id:: pfi-cp020001] [severity:: high] [status:: investigating] [owner:: Pedro Alves] [created:: 2026-12-20]

## Related Notes

- [[Projects/Customer Portal Redesign/meetings/2026-12-15 - UX Design Review]] (meeting)
- [[Projects/Customer Portal Redesign/analysis/Checkout Funnel Analysis]] (analysis)

## Gallery

- ![[Projects/Customer Portal Redesign/references/Portal Mobile Wireframe.svg]] [id:: pfg-cp020001] [kind:: image] [caption:: Mobile Order Tracking Wireframe]

## External Links

- [Portal Frontend Repo](https://github.com/example/customer-portal) [id:: pfl-cp020001] [kind:: project-ref] [provider:: github] [ref:: example/customer-portal]
- [Portal Jira Board](https://example.atlassian.net/browse/PORTAL-1) [id:: pfl-cp020002] [kind:: project-ref] [provider:: jira] [ref:: PORTAL-1]
