---
type: project
project_forge_id: pf-energy03
project_name: Plant Energy Optimization
description: Reduce natural gas and electricity consumption by 12% across Furnace Line 2 through waste-heat recovery and automated burner tuning.
category: Operations
status: active
priority: high
start_date: 2026-10-15
end_date: 2027-02-28
owner: Roberto Lima
budget: 110000
currency: USD
tags:
  - project
  - energy
  - sustainability
---

# Plant Energy Optimization

## Overview

Industrial energy efficiency initiative targeting Furnace Line 2 recuperators, flue-gas sensors, and PLC combustion control loops.

## Tasks

- [x] Baseline furnace thermal balance audit [id:: pft-en030001] [status:: done] [priority:: high] [start:: 2026-10-15] [started:: 2026-10-16] [due:: 2026-11-05] [completed:: 2026-11-04] [progress:: 100] [owner:: Roberto Lima] [est:: 24] [actual:: 24] [cost:: 9000] [actual_cost:: 8800]
- [x] Select flue-gas O2 & temperature sensor vendor [id:: pft-en030002] [status:: done] [priority:: medium] [start:: 2026-11-06] [started:: 2026-11-07] [due:: 2026-11-22] [completed:: 2026-11-25] [progress:: 100] [owner:: Fernanda Dias] [depends:: pft-en030001] [est:: 16] [actual:: 19] [cost:: 6500] [actual_cost:: 7400]
- [ ] Calibrate high-temperature thermocouples (Overdue) [id:: pft-en030003] [status:: in-progress] [priority:: critical] [start:: 2026-11-26] [started:: 2026-11-28] [due:: 2026-12-15] [progress:: 70] [owner:: Instrumentation] [depends:: pft-en030002] [bstart:: 2026-11-26] [bdue:: 2026-12-10] [est:: 20] [actual:: 24] [cost:: 12000] [actual_cost:: 14500]
- [ ] Fabricate waste-heat recuperator ducting [id:: pft-en030004] [status:: in-progress] [priority:: high] [start:: 2026-12-01] [started:: 2026-12-03] [due:: 2027-01-10] [progress:: 50] [owner:: Fernanda Dias] [depends:: pft-en030002] [est:: 40] [actual:: 22] [cost:: 34000] [actual_cost:: 18500]
- [ ] Update PLC air-to-fuel ratio control logic [id:: pft-en030005] [status:: todo] [priority:: high] [start:: 2027-01-05] [due:: 2027-01-25] [progress:: 0] [owner:: Automation Team] [depends:: pft-en030003] [est:: 30] [cost:: 15000]
- [ ] Install recuperator during planned weekend outage [id:: pft-en030006] [status:: todo] [priority:: critical] [start:: 2027-01-26] [due:: 2027-02-05] [progress:: 0] [owner:: Roberto Lima] [depends:: pft-en030004, pft-en030005] [est:: 36] [cost:: 22000]
- [ ] Run 14-day post-upgrade energy verification trial [id:: pft-en030007] [status:: todo] [priority:: high] [start:: 2027-02-06] [due:: 2027-02-22] [progress:: 0] [owner:: Roberto Lima] [depends:: pft-en030006] [est:: 24] [cost:: 7500]
- [ ] Publish final ROI & carbon reduction report [id:: pft-en030008] [status:: todo] [priority:: medium] [start:: 2027-02-23] [due:: 2027-02-28] [progress:: 0] [owner:: Fernanda Dias] [depends:: pft-en030007] [est:: 12] [cost:: 4000]

## Milestones

- [x] Thermal Baseline Approved [id:: pfm-en030001] [status:: achieved] [planned:: 2026-11-05] [actual:: 2026-11-04] [deliverables:: Energy Audit Report]
- [ ] Instrumentation & Ducting Ready [id:: pfm-en030002] [status:: missed] [planned:: 2026-12-20] [deliverables:: Calibrated Sensors, Fabricated Ducts]
- [ ] Furnace Line 2 Outage Installation Complete [id:: pfm-en030003] [status:: planned] [planned:: 2027-02-05] [deliverables:: Commissioned Recuperator, Updated PLC]
- [ ] 12% Energy Savings Verified [id:: pfm-en030004] [status:: planned] [planned:: 2027-02-28] [deliverables:: M&V Savings Certificate]

## Decisions

- Prioritize Furnace Line 2 over Line 1 for Phase 1 retrofit [id:: pfd-en030001] [date:: 2026-11-08] [context:: Line 2 accounts for 58% of plant gas consumption and has an upcoming scheduled outage.] [tasks:: pft-en030001] [[Projects/Plant Energy Optimization/analysis/Heat Recovery Baseline Analysis]]

## Lab Tests

- [x] LAB-2026-205 — Flue-Gas Composition & NOx Baseline Sampling [id:: pflt-en030001] [code:: LAB-2026-205] [status:: completed] [start:: 2026-10-28] [expected_end:: 2026-11-03] [actual_end:: 2026-11-02] [report_note:: Projects/Plant Energy Optimization/analysis/Heat Recovery Baseline Analysis] [notes:: Excess O2 averaged 5.4%, confirming strong optimization potential.]
- [ ] LAB-2026-206 — Refractory Thermal Shock Coupon Test [id:: pflt-en030002] [code:: LAB-2026-206] [status:: in-progress] [start:: 2026-12-10] [expected_end:: 2026-12-24] [notes:: Evaluating insulation liner under 950C cyclic preheat.]

## Risks

- Outage duration exceeds 48h window [id:: pfr-en030001] [probability:: medium] [impact:: high] [status:: open] [owner:: Roberto Lima] [mitigation:: Pre-assemble flanges off-line and stage crane rigging 24h prior.]

## Issues

- Calibration furnace backlog delayed thermocouple certificates by 10 days [id:: pfi-en030001] [severity:: critical] [status:: open] [owner:: Instrumentation] [created:: 2026-12-16]

## Related Notes

- [[Projects/Plant Energy Optimization/meetings/2026-12-18 - Furnace Thermal Audit Sync]] (meeting)
- [[Projects/Plant Energy Optimization/analysis/Heat Recovery Baseline Analysis]] (analysis)
