import type {
  DecisionRecord,
  MilestoneRecord,
  ProjectRecord,
  RiskRecord,
  TaskRecord,
} from "../models/types";
import { computeCriticalPath } from "./GanttEngine";

/**
 * Generates an Obsidian Canvas (`.canvas`, JSON Canvas 1.0) visual map for a
 * project, automatically connecting:
 * Project Note → Milestones → Critical Path Tasks → Decisions → Open Risks → Related Notes.
 */

export interface CanvasNode {
  id: string;
  type: "file" | "text";
  file?: string;
  text?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide: "top" | "right" | "bottom" | "left";
  toNode: string;
  toSide: "top" | "right" | "bottom" | "left";
  label?: string;
}

export interface ObsidianCanvasDocument {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface ProjectCanvasInput {
  project: ProjectRecord;
  tasks: readonly TaskRecord[];
  milestones: readonly MilestoneRecord[];
  decisions: readonly DecisionRecord[];
  risks: readonly RiskRecord[];
  relatedNotePaths: readonly string[];
}

export function generateProjectCanvas(
  input: ProjectCanvasInput,
): ObsidianCanvasDocument {
  const nodes: CanvasNode[] = [];
  const edges: CanvasEdge[] = [];
  let edgeSeq = 1;

  const projectNodeId = `pf-node-project`;
  nodes.push({
    id: projectNodeId,
    type: "file",
    file: input.project.filePath,
    x: 0,
    y: 0,
    width: 340,
    height: 220,
    color: "5",
  });

  const addEdge = (
    fromNode: string,
    toNode: string,
    label?: string,
    fromSide: CanvasEdge["fromSide"] = "right",
    toSide: CanvasEdge["toSide"] = "left",
  ) => {
    edges.push({
      id: `pf-edge-${edgeSeq++}`,
      fromNode,
      fromSide,
      toNode,
      toSide,
      label,
    });
  };

  // Column 1 (x = 440): Milestones
  input.milestones.slice(0, 12).forEach((ms, idx) => {
    const id = `pf-node-ms-${idx}`;
    const dateLabel = ms.plannedDate ?? ms.actualDate ?? "unscheduled";
    nodes.push({
      id,
      type: "text",
      text: `### ◆ ${ms.title}\nStatus: **${ms.status}**\nDate: \`${dateLabel}\``,
      x: 440,
      y: idx * 140 - 120,
      width: 280,
      height: 115,
      color: ms.status === "achieved" ? "4" : "3",
    });
    addEdge(projectNodeId, id, "milestone");
  });

  // Column 2 (x = 800): Critical Path Tasks (or top open tasks if none)
  const cpm = computeCriticalPath(input.tasks);
  const criticalTasks = input.tasks.filter((t) =>
    cpm.criticalTaskIds.has(t.id),
  );
  const featuredTasks =
    criticalTasks.length > 0
      ? criticalTasks
      : input.tasks
          .filter((t) => t.status !== "done" && t.status !== "cancelled")
          .slice(0, 8);

  const taskNodeIdByTaskId = new Map<string, string>();
  featuredTasks.slice(0, 15).forEach((task, idx) => {
    const id = `pf-node-task-${idx}`;
    taskNodeIdByTaskId.set(task.id, id);
    const dates = [task.startDate, task.dueDate].filter(Boolean).join(" → ");
    nodes.push({
      id,
      type: "text",
      text: `**${task.title}**\nStatus: \`${task.status}\` · Priority: \`${task.priority}\`\n${dates ? `Dates: ${dates}` : ""}`,
      x: 800,
      y: idx * 135 - 120,
      width: 290,
      height: 110,
      color: cpm.criticalTaskIds.has(task.id) ? "1" : "6",
    });
    if (task.dependencies.length === 0) {
      addEdge(projectNodeId, id, cpm.criticalTaskIds.has(task.id) ? "critical" : "task");
    }
  });

  for (const task of featuredTasks) {
    const toId = taskNodeIdByTaskId.get(task.id);
    if (!toId) continue;
    for (const dep of task.dependencies) {
      const fromId = taskNodeIdByTaskId.get(dep);
      if (fromId) {
        addEdge(fromId, toId, "depends", "bottom", "top");
      }
    }
  }

  // Bottom-left (x = -420): Open Risks
  const openRisks = input.risks.filter((r) => r.status !== "closed").slice(0, 10);
  openRisks.forEach((risk, idx) => {
    const id = `pf-node-risk-${idx}`;
    nodes.push({
      id,
      type: "text",
      text: `### ⚠ Risk (${risk.probability}/${risk.impact})\n${risk.description}${risk.mitigation ? `\n\n_Mitigation:_ ${risk.mitigation}` : ""}`,
      x: -420,
      y: idx * 150 - 120,
      width: 310,
      height: 125,
      color: risk.impact === "critical" || risk.impact === "high" ? "1" : "2",
    });
    addEdge(projectNodeId, id, "risk", "left", "right");
  });

  // Bottom (y = 320): Decisions
  input.decisions.slice(0, 8).forEach((dec, idx) => {
    const id = `pf-node-dec-${idx}`;
    nodes.push({
      id,
      type: "text",
      text: `### Decision${dec.date ? ` (${dec.date})` : ""}\n**${dec.title}**${dec.context ? `\n${dec.context}` : ""}`,
      x: idx * 310 - 160,
      y: 340,
      width: 280,
      height: 130,
      color: "6",
    });
    addEdge(projectNodeId, id, "decision", "bottom", "top");
  });

  // Top (y = -320): Related Notes
  input.relatedNotePaths.slice(0, 10).forEach((path, idx) => {
    const id = `pf-node-rel-${idx}`;
    nodes.push({
      id,
      type: "file",
      file: path,
      x: idx * 290 - 200,
      y: -340,
      width: 260,
      height: 160,
    });
    addEdge(projectNodeId, id, "related", "top", "bottom");
  });

  return { nodes, edges };
}

export function serializeProjectCanvas(input: ProjectCanvasInput): string {
  return JSON.stringify(generateProjectCanvas(input), null, 2);
}
