import type { RiskImpact, RiskProbability, RiskRecord, TaskRecord } from "../models/types";
import { addIsoDays, diffIsoDays, isValidIsoDate } from "../utils/dates";

const SVG_NS = "http://www.w3.org/2000/svg";

const PROBABILITIES: readonly RiskProbability[] = ["high", "medium", "low"];
const IMPACTS: readonly RiskImpact[] = ["low", "medium", "high", "critical"];

/**
 * Renders an interactive 3×4 Risk Matrix (Probability × Impact) using native
 * SVG and Obsidian CSS variables. Clicking any risk chip invokes `onRiskClick`.
 */
export function renderRiskMatrixSvg(
  container: HTMLElement,
  risks: readonly RiskRecord[],
  onRiskClick?: (risk: RiskRecord) => void,
): void {
  const doc = container.ownerDocument ?? document;
  if (typeof doc.createElementNS !== "function") return;

  const openRisks = risks.filter((r) => r.status !== "closed");
  const cellW = 130;
  const cellH = 68;
  const padL = 78;
  const padT = 32;
  const width = padL + IMPACTS.length * cellW + 16;
  const height = padT + PROBABILITIES.length * cellH + 34;

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "project-forge-svg-chart");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Risk Matrix 3x4 (Probability by Impact)");

  // Column headers (Impact)
  IMPACTS.forEach((impact, cIdx) => {
    const label = doc.createElementNS(SVG_NS, "text");
    label.setAttribute("x", String(padL + cIdx * cellW + cellW / 2));
    label.setAttribute("y", "20");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("fill", "var(--text-muted)");
    label.setAttribute("font-size", "12");
    label.textContent = impact.toUpperCase();
    svg.appendChild(label);
  });

  // Grid cells
  PROBABILITIES.forEach((prob, rIdx) => {
    const rowLabel = doc.createElementNS(SVG_NS, "text");
    rowLabel.setAttribute("x", String(padL - 10));
    rowLabel.setAttribute("y", String(padT + rIdx * cellH + cellH / 2 + 4));
    rowLabel.setAttribute("text-anchor", "end");
    rowLabel.setAttribute("fill", "var(--text-muted)");
    rowLabel.setAttribute("font-size", "12");
    rowLabel.textContent = prob.toUpperCase();
    svg.appendChild(rowLabel);

    IMPACTS.forEach((impact, cIdx) => {
      const x = padL + cIdx * cellW;
      const y = padT + rIdx * cellH;
      const score = (3 - rIdx) * (cIdx + 1);
      const fill =
        score >= 9
          ? "color-mix(in srgb, var(--color-red) 28%, var(--background-primary))"
          : score >= 4
            ? "color-mix(in srgb, var(--color-orange) 24%, var(--background-primary))"
            : "color-mix(in srgb, var(--color-green) 18%, var(--background-primary))";

      const rect = doc.createElementNS(SVG_NS, "rect");
      rect.setAttribute("x", String(x));
      rect.setAttribute("y", String(y));
      rect.setAttribute("width", String(cellW - 4));
      rect.setAttribute("height", String(cellH - 4));
      rect.setAttribute("rx", "6");
      rect.setAttribute("fill", fill);
      rect.setAttribute("stroke", "var(--background-modifier-border)");
      svg.appendChild(rect);

      const cellRisks = openRisks.filter(
        (r) => r.probability === prob && r.impact === impact,
      );
      if (cellRisks.length > 0) {
        const badge = doc.createElementNS(SVG_NS, "text");
        badge.setAttribute("x", String(x + cellW / 2 - 2));
        badge.setAttribute("y", String(y + cellH / 2 + 6));
        badge.setAttribute("text-anchor", "middle");
        badge.setAttribute("fill", "var(--text-normal)");
        badge.setAttribute("font-size", "18");
        badge.setAttribute("font-weight", "700");
        badge.style.cursor = onRiskClick ? "pointer" : "default";
        badge.textContent = String(cellRisks.length);
        if (onRiskClick && cellRisks[0]) {
          badge.addEventListener("click", () => onRiskClick(cellRisks[0]!));
        }
        svg.appendChild(badge);
      }
    });
  });

  container.appendChild(svg);
}

/**
 * Renders a native SVG Burndown chart (ideal line vs. actual remaining tasks)
 * for a project or up to a target milestone date.
 */
export function renderBurndownSvg(
  container: HTMLElement,
  tasks: readonly TaskRecord[],
  startIso: string,
  endIso: string,
  todayIso: string,
): void {
  const doc = container.ownerDocument ?? document;
  if (typeof doc.createElementNS !== "function") return;
  if (!isValidIsoDate(startIso) || !isValidIsoDate(endIso)) return;

  const activeTasks = tasks.filter((t) => t.status !== "cancelled");
  const total = activeTasks.length;
  if (total === 0) return;

  const spanDays = Math.max(1, Math.min(365, diffIsoDays(startIso, endIso)));
  const width = 620;
  const height = 220;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "project-forge-svg-chart");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Project Burndown Chart");

  // Axes
  const axis = doc.createElementNS(SVG_NS, "path");
  axis.setAttribute(
    "d",
    `M ${padL} ${padT} L ${padL} ${padT + plotH} L ${padL + plotW} ${padT + plotH}`,
  );
  axis.setAttribute("stroke", "var(--background-modifier-border)");
  axis.setAttribute("fill", "none");
  svg.appendChild(axis);

  // Ideal burndown dashed line
  const ideal = doc.createElementNS(SVG_NS, "line");
  ideal.setAttribute("x1", String(padL));
  ideal.setAttribute("y1", String(padT));
  ideal.setAttribute("x2", String(padL + plotW));
  ideal.setAttribute("y2", String(padT + plotH));
  ideal.setAttribute("stroke", "var(--text-muted)");
  ideal.setAttribute("stroke-dasharray", "5 4");
  svg.appendChild(ideal);

  // Actual remaining line up to today (or endIso)
  const sampleSteps = Math.min(spanDays, 24);
  const points: string[] = [];
  for (let s = 0; s <= sampleSteps; s++) {
    const dayOffset = Math.round((s / sampleSteps) * spanDays);
    const sampleDate = addIsoDays(startIso, dayOffset);
    if (sampleDate > todayIso && s > 0) break;
    const completedBySample = activeTasks.filter(
      (t) =>
        t.status === "done" &&
        t.completedDate !== null &&
        t.completedDate <= sampleDate,
    ).length;
    const remaining = total - completedBySample;
    const x = padL + (dayOffset / spanDays) * plotW;
    const y = padT + (1 - remaining / total) * plotH;
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  if (points.length >= 2) {
    const poly = doc.createElementNS(SVG_NS, "polyline");
    poly.setAttribute("points", points.join(" "));
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", "var(--interactive-accent)");
    poly.setAttribute("stroke-width", "2.5");
    svg.appendChild(poly);
  }

  // Labels
  const startTxt = doc.createElementNS(SVG_NS, "text");
  startTxt.setAttribute("x", String(padL));
  startTxt.setAttribute("y", String(height - 6));
  startTxt.setAttribute("fill", "var(--text-muted)");
  startTxt.setAttribute("font-size", "11");
  startTxt.textContent = startIso;
  svg.appendChild(startTxt);

  const endTxt = doc.createElementNS(SVG_NS, "text");
  endTxt.setAttribute("x", String(padL + plotW));
  endTxt.setAttribute("y", String(height - 6));
  endTxt.setAttribute("text-anchor", "end");
  endTxt.setAttribute("fill", "var(--text-muted)");
  endTxt.setAttribute("font-size", "11");
  endTxt.textContent = endIso;
  svg.appendChild(endTxt);

  container.appendChild(svg);
}
