import { Notice } from "obsidian";
import type { TaskRecord } from "../models/types";
import type { TaskService } from "./TaskService";

export interface ActiveTimerState {
  projectId: string;
  taskId: string;
  taskTitle: string;
  startedAtMs: number;
  pomodoroMinutes: number | null;
}

/**
 * Lightweight session-only Time Tracking & optional Pomodoro timer (Feature B.9).
 * Accumulates elapsed work time directly into the task's `[actual:: Xh]` Markdown
 * field upon stop/pause.
 */
export class TimerService {
  private readonly taskService: TaskService;
  private readonly onTick?: (state: ActiveTimerState | null, elapsedSec: number) => void;
  private active: ActiveTimerState | null = null;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private pomodoroNotified = false;

  constructor(
    taskService: TaskService,
    onTick?: (state: ActiveTimerState | null, elapsedSec: number) => void,
  ) {
    this.taskService = taskService;
    this.onTick = onTick;
  }

  getActiveTimer(): ActiveTimerState | null {
    return this.active ? { ...this.active } : null;
  }

  isRunningFor(taskId: string): boolean {
    return this.active?.taskId === taskId;
  }

  getElapsedSeconds(nowMs = Date.now()): number {
    if (!this.active) return 0;
    return Math.max(0, Math.floor((nowMs - this.active.startedAtMs) / 1000));
  }

  async start(
    task: Pick<TaskRecord, "id" | "projectId" | "title">,
    pomodoroMinutes: number | null = null,
  ): Promise<void> {
    if (this.active) {
      await this.stop();
    }
    this.active = {
      projectId: task.projectId,
      taskId: task.id,
      taskTitle: task.title,
      startedAtMs: Date.now(),
      pomodoroMinutes,
    };
    this.pomodoroNotified = false;
    this.onTick?.(this.active, 0);

    this.intervalHandle = setInterval(() => {
      if (!this.active) return;
      const elapsed = this.getElapsedSeconds();
      this.onTick?.(this.active, elapsed);
      if (
        this.active.pomodoroMinutes &&
        !this.pomodoroNotified &&
        elapsed >= this.active.pomodoroMinutes * 60
      ) {
        this.pomodoroNotified = true;
        new Notice(
          `Pomodoro complete (${this.active.pomodoroMinutes}m) for "${this.active.taskTitle}"!`,
        );
      }
    }, 1000);
  }

  async stop(): Promise<{ loggedHours: number; taskTitle: string } | null> {
    if (!this.active) return null;

    const current = this.active;
    const elapsedSec = this.getElapsedSeconds();
    this.disposeInterval();
    this.active = null;
    this.onTick?.(null, 0);

    // Minimum 0.01h (~36s) or round to 2 decimal places
    const addedHours = Math.round((elapsedSec / 3600) * 100) / 100;
    if (addedHours > 0) {
      const existing = this.taskService.getTaskById(
        current.projectId,
        current.taskId,
      );
      if (existing) {
        const nextActual =
          Math.round(((existing.actualHours ?? 0) + addedHours) * 100) / 100;
        await this.taskService.updateTask(current.projectId, current.taskId, {
          actualHours: nextActual,
        });
      }
    }

    return { loggedHours: addedHours, taskTitle: current.taskTitle };
  }

  dispose(): void {
    this.disposeInterval();
    this.active = null;
    this.onTick?.(null, 0);
  }

  private disposeInterval(): void {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }
}

export function formatTimerClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
