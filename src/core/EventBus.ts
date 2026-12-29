import type {
  MilestoneRecord,
  ProjectRecord,
  TaskRecord,
} from "../models/types";

export interface ForgeEventMap {
  "projects:changed": { count: number };
  "project:created": { project: ProjectRecord };
  "project:updated": { project: ProjectRecord };
  "project:deleted": { filePath: string; projectId: string };
  "project:selected": { projectId: string };
  "tasks:changed": { projectId: string; tasks: TaskRecord[] };
  "milestones:changed": { projectId: string; milestones: MilestoneRecord[] };
}

type EventHandler<T> = (payload: T) => void;

/**
 * Lightweight, typed publish/subscribe event bus decoupled from Obsidian's
 * runtime for reactive UI updates across views.
 */
export class EventBus {
  private readonly listeners = new Map<
    keyof ForgeEventMap,
    Set<EventHandler<unknown>>
  >();

  on<K extends keyof ForgeEventMap>(
    event: K,
    handler: EventHandler<ForgeEventMap[K]>,
  ): () => void {
    let handlers = this.listeners.get(event);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(event, handlers);
    }
    handlers.add(handler as EventHandler<unknown>);

    return () => {
      handlers?.delete(handler as EventHandler<unknown>);
      if (handlers && handlers.size === 0) {
        this.listeners.delete(event);
      }
    };
  }

  emit<K extends keyof ForgeEventMap>(
    event: K,
    payload: ForgeEventMap[K],
  ): void {
    const handlers = this.listeners.get(event);
    if (!handlers) {
      return;
    }

    for (const handler of [...handlers]) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`Project Forge EventBus error on "${event}":`, error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
