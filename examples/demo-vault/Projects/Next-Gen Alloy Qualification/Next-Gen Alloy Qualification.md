---
type: project
project_forge_id: pf-alloy001
project_name: Next-Gen Alloy Qualification
description: Develop, lab-validate, and qualify a high-strength corrosion-resistant alloy for automotive structural components.
category: R&D
status: active
priority: high
start_date: 2026-11-01
end_date: 2027-04-30
owner: Ana Silva
budget: 140000
currency: USD
tags:
  - project
  - metallurgy
  - qualification
---

# 📜 Scope: Next-Gen Alloy Qualification

> [!abstract] Full qualification cycle from chemistry definition (X2) through laboratory validation (X3), industrial rolling trials (X4), and final OEM qualification (X5).

## Tasks

- [x] Finalize target chemical composition window [id:: pft-al010001] [status:: done] [priority:: high] [start:: 2026-11-01] [started:: 2026-11-02] [due:: 2026-11-20] [completed:: 2026-11-18] [progress:: 100] [owner:: Ana Silva] [est:: 24] [actual:: 22] [bstart:: 2026-11-01] [bdue:: 2026-11-20] [cost:: 12000] [actual_cost:: 11200]
- [x] Cast pilot ingots for Batch A and Batch B [id:: pft-al010002] [status:: done] [priority:: high] [start:: 2026-11-21] [started:: 2026-11-22] [due:: 2026-12-05] [completed:: 2026-12-04] [progress:: 100] [owner:: Carlos Mendes] [depends:: pft-al010001] [est:: 32] [actual:: 34] [cost:: 28000] [actual_cost:: 29500]
- [x] Prepare metallography and tensile test specimens [id:: pft-al010003] [status:: done] [priority:: medium] [start:: 2026-12-06] [started:: 2026-12-07] [due:: 2026-12-18] [completed:: 2026-12-17] [progress:: 100] [owner:: Lab Team] [depends:: pft-al010002] [est:: 16] [actual:: 16] [cost:: 8000] [actual_cost:: 8000]
- [ ] Run ASTM E8 tensile and yield evaluation [id:: pft-al010004] [status:: in-progress] [category:: lab] [priority:: high] [start:: 2026-12-19] [started:: 2026-12-19] [due:: 2027-01-12] [progress:: 65] [owner:: Lab Team] [depends:: pft-al010003] [parent:: pft-al010003] [est:: 20] [actual:: 13] [cost:: 15000] [actual_cost:: 9800]
- [ ] Execute salt-spray corrosion cycle (500h) [id:: pft-al010005] [status:: in-progress] [category:: lab] [priority:: critical] [start:: 2026-12-20] [started:: 2026-12-20] [due:: 2027-01-25] [progress:: 40] [owner:: Lab Team] [depends:: pft-al010003] [est:: 40] [actual:: 16] [cost:: 18000] [actual_cost:: 7200]
- [ ] Biweekly chamber calibration & specimen check [id:: pft-al010010] [status:: todo] [category:: lab] [priority:: medium] [start:: 2026-12-29] [due:: 2026-12-29] [owner:: Lab Team] [est:: 4] [repeat:: every 2 weeks]
- [ ] Review simulation vs laboratory correlation [id:: pft-al010006] [status:: todo] [category:: analysis] [priority:: high] [start:: 2027-01-26] [due:: 2027-02-10] [progress:: 0] [owner:: Ana Silva] [depends:: pft-al010004, pft-al010005] [est:: 16] [cost:: 9000]
- [ ] Schedule industrial hot-rolling mill slot [id:: pft-al010007] [status:: blocked] [priority:: high] [start:: 2027-02-11] [due:: 2027-03-01] [progress:: 10] [owner:: Carlos Mendes] [depends:: pft-al010006] [est:: 12] [cost:: 5000]
- [ ] Execute industrial rolling trial & coil sampling [id:: pft-al010008] [status:: todo] [priority:: critical] [start:: 2027-03-02] [due:: 2027-03-25] [progress:: 0] [owner:: Carlos Mendes] [depends:: pft-al010007] [est:: 48] [cost:: 32000]
- [ ] Compile OEM PPAP qualification dossier [id:: pft-al010009] [status:: todo] [priority:: high] [start:: 2027-03-26] [due:: 2027-04-28] [progress:: 0] [owner:: Ana Silva] [depends:: pft-al010008] [est:: 30] [cost:: 13000]

## Milestones

- [x] X2 — Chemistry Design Freeze [id:: pfm-al010001] [status:: achieved] [planned:: 2026-11-20] [actual:: 2026-11-18] [deliverables:: Composition Spec v1.2, Pilot Melting Plan]
- [x] Pilot Ingots Ready for Lab [id:: pfm-al010002] [status:: achieved] [planned:: 2026-12-05] [actual:: 2026-12-04] [deliverables:: Batch A & B Ingots]
- [ ] X3 — Lab Simulations & Validation Complete [id:: pfm-al010003] [status:: in-progress] [planned:: 2027-02-10] [deliverables:: Tensile Report, Corrosion Report, Microstructure Analysis]
- [ ] X4 — Industrial Trials Completed [id:: pfm-al010004] [status:: planned] [planned:: 2027-03-25] [deliverables:: Coil Inspection Sheet, Process Stability Report]
- [ ] X5 — Final OEM Qualification Sign-Off [id:: pfm-al010005] [status:: planned] [planned:: 2027-04-30] [deliverables:: PPAP Approval Certificate]

## Decisions

- Select Batch B micro-alloying variant for corrosion resistance [id:: pfd-al010001] [date:: 2026-12-10] [context:: Batch B reduced intergranular corrosion by 35% in preliminary screening without sacrificing ductility.] [tasks:: pft-al010001] [attachments:: Projects/Next-Gen Alloy Qualification/references/Stress-Strain Curve Batch B.svg] [[Projects/Next-Gen Alloy Qualification/meetings/2026-12-10 - Alloy Chemistry Kickoff]]
- Adopt ASTM E8 sub-size specimen geometry for coil comparison [id:: pfd-al010002] [date:: 2026-12-16] [context:: Ensures direct comparability between pilot lab coupons and industrial rolled strips.] [tasks:: pft-al010003, pft-al010004] [[Projects/Next-Gen Alloy Qualification/analysis/Tensile & Corrosion Simulation]]

## Lab Tests

- [x] LAB-2026-101 — Optical Emission Spectrometry (OES) Batch A & B [id:: pflt-al010001] [code:: LAB-2026-101] [status:: completed] [start:: 2026-12-05] [expected_end:: 2026-12-08] [actual_end:: 2026-12-07] [report_note:: Projects/Next-Gen Alloy Qualification/analysis/Tensile & Corrosion Simulation] [notes:: Composition within +/- 0.02% of target spec.]
- [ ] LAB-2026-102 — ASTM E8 Tensile & Yield Strength Evaluation [id:: pflt-al010002] [code:: LAB-2026-102] [status:: in-progress] [start:: 2026-12-19] [expected_end:: 2027-01-12] [report_note:: Projects/Next-Gen Alloy Qualification/analysis/Tensile & Corrosion Simulation] [attachments:: Projects/Next-Gen Alloy Qualification/references/Stress-Strain Curve Batch B.svg, Projects/Next-Gen Alloy Qualification/references/ASTM E8 Reference Standards.md] [notes:: 12 of 18 coupons tested; yield strength tracking above 420 MPa.]
- [ ] LAB-2026-103 — Salt-Spray Corrosion Chamber (500h) [id:: pflt-al010003] [code:: LAB-2026-103] [status:: in-progress] [start:: 2026-12-20] [expected_end:: 2027-01-25] [notes:: Chamber #3, intermediate inspection at 250h scheduled.]
- [ ] LAB-2026-104 — SEM Fracture Surface Characterization [id:: pflt-al010004] [code:: LAB-2026-104] [status:: planned] [start:: 2027-01-15] [expected_end:: 2027-01-30] [notes:: Depends on completion of LAB-2026-102 tensile coupons.]

## Risks

- Industrial rolling mill maintenance window overlap [id:: pfr-al010001] [probability:: medium] [impact:: high] [status:: open] [owner:: Carlos Mendes] [mitigation:: Reserve backup slot in Week 10 with Plant Operations.]
- Corrosion chamber sensor drift during 500h run [id:: pfr-al010002] [probability:: low] [impact:: medium] [status:: mitigated] [owner:: Lab Team] [mitigation:: Daily calibration log and redundant probe installed.]

## Issues

- Waiting on Plant Operations confirmation for March rolling slot [id:: pfi-al010001] [severity:: high] [status:: open] [owner:: Carlos Mendes] [created:: 2026-12-22]

## Change Log

- [2026-12-10] [id:: pfc-al010001] [category:: scope] Added SEM fracture characterization (LAB-2026-104) to X3 validation package.

## Related Notes

- [[Projects/Next-Gen Alloy Qualification/meetings/2026-12-10 - Alloy Chemistry Kickoff]] (meeting)
- [[Projects/Next-Gen Alloy Qualification/analysis/Tensile & Corrosion Simulation]] (analysis)
- [[Projects/Next-Gen Alloy Qualification/references/ASTM E8 Reference Standards]] (research)

## Gallery

- ![[Projects/Next-Gen Alloy Qualification/references/Stress-Strain Curve Batch B.svg]] [id:: pfg-al010001] [kind:: image] [caption:: ASTM E8 Stress-Strain Curve (Batch A vs Batch B)]
- [[Projects/Next-Gen Alloy Qualification/references/ASTM E8 Reference Standards.md]] [id:: pfg-al010002] [kind:: document] [caption:: ASTM E8 Reference Standards]

## External Links

- [OEM Material Spec Portal](https://example.org/specs/alloy-qualification) [id:: pfl-al010001] [kind:: document] [provider:: generic]
