---
type: template
description: Demonstrates relative date placeholders ({{start+Nd}}, {{end-Nd}}) and symbolic IDs ({{id:key}})
---

# {{project_name}}

## Overview

{{description}}

## Tasks

- [ ] Project kickoff & stakeholder alignment [id:: {{id:kickoff}}] [start:: {{start+0d}}] [due:: {{start+5d}}] [owner:: {{owner}}] [priority:: high] [est:: 8]
- [ ] Technical design & risk workshop [id:: {{id:design}}] [depends:: {{id:kickoff}}] [start:: {{start+6d}}] [due:: {{start+20d}}] [owner:: {{owner}}] [priority:: high] [est:: 24]
- [ ] Implementation & verification [id:: {{id:build}}] [depends:: {{id:design}}] [start:: {{start+21d}}] [due:: {{end-10d}}] [owner:: {{owner}}] [priority:: medium] [est:: 40]
- [ ] Final review & handover [id:: {{id:handover}}] [depends:: {{id:build}}] [start:: {{end-9d}}] [due:: {{end-0d}}] [owner:: {{owner}}] [priority:: high] [est:: 12]

## Milestones

- [ ] Design Freeze [planned:: {{start+20d}}]
- [ ] Project Go-Live [planned:: {{end-0d}}]

## Risks

## Decisions
