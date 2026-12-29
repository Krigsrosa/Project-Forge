/**
 * Lightweight zero-dependency internationalization (i18n) for Project Forge.
 * Detects Obsidian's locale (`moment.locale()`) or `navigator.language`, with
 * optional user override (`"auto" | "en" | "pt-BR" | "es"`).
 */

export type SupportedLocale = "en" | "pt-BR" | "es";
export type LanguagePreference = "auto" | SupportedLocale;

const EN_MESSAGES = {
  "common.cancel": "Cancel",
  "common.confirm": "Confirm",
  "common.delete": "Delete",
  "common.save": "Save",
  "common.close": "Close",
  "common.export": "Export",
  "common.refresh": "Refresh",
  "common.search": "Search...",
  "common.all": "All",
  "common.none": "None",
  "common.today": "Today",
  "common.overdue": "Overdue",
  "common.noProjects": "No projects found. Create a project to get started.",

  "confirm.deleteTask.title": "Delete task?",
  "confirm.deleteTask.message":
    'Remove "{{title}}" from the project note? This cannot be undone.',
  "confirm.deleteMilestone.title": "Delete milestone?",
  "confirm.deleteMilestone.message":
    'Remove milestone "{{title}}" from the project note?',
  "confirm.deleteRisk.title": "Delete risk?",
  "confirm.deleteRisk.message": 'Remove risk "{{title}}" from the register?',
  "confirm.deleteIssue.title": "Delete issue?",
  "confirm.deleteIssue.message": 'Remove issue "{{title}}" from the project?',
  "confirm.deleteChange.title": "Delete change log entry?",
  "confirm.deleteChange.message": "Remove this entry from the change log?",

  "myDay.title": "My Day & Weekly Focus",
  "myDay.overdue": "Overdue Tasks",
  "myDay.dueToday": "Due Today",
  "myDay.inProgress": "In Progress",
  "myDay.blocked": "Blocked",
  "myDay.weeklyMilestones": "Milestones This Week",
  "myDay.insertDailyNote": "Insert into Daily Note",
  "myDay.empty": "You are all caught up for today!",

  "quickCapture.title": "Quick Capture Task",
  "quickCapture.placeholder":
    "Validate prototype #website @Alex !high due:2027-02-15 est:4h",
  "quickCapture.submit": "Create Task",

  "bulk.selected": "{{count}} selected",
  "bulk.apply": "Apply to selected",
  "bulk.clear": "Clear selection",
  "bulk.shiftDates": "Shift dates (days)",

  "doctor.title": "Project Doctor — Vault Audit",
  "doctor.healthy": "No issues detected across your projects.",
  "doctor.fixSelected": "Fix issue",
  "doctor.fixAll": "Auto-fix safe issues",

  "timer.start": "Start timer",
  "timer.stop": "Stop timer",
  "timer.logged": "Logged {{hours}}h to {{title}}",

  "export.ics": "Export .ics (Calendar)",
  "export.csv": "Export .csv",
  "export.mermaid": "Copy Mermaid Gantt",
  "export.svg": "Export SVG",
  "export.png": "Export PNG",
  "export.canvas": "Export Obsidian Canvas (.canvas)",
  "export.base": "Generate Obsidian Base (.base)",

  "settings.language": "Interface language",
  "settings.languageDesc":
    "Choose the UI language or follow Obsidian's configured locale automatically.",
} as const;

export type MessageKey = keyof typeof EN_MESSAGES;

const PT_BR_MESSAGES: Record<MessageKey, string> = {
  "common.cancel": "Cancelar",
  "common.confirm": "Confirmar",
  "common.delete": "Excluir",
  "common.save": "Salvar",
  "common.close": "Fechar",
  "common.export": "Exportar",
  "common.refresh": "Atualizar",
  "common.search": "Buscar...",
  "common.all": "Todos",
  "common.none": "Nenhum",
  "common.today": "Hoje",
  "common.overdue": "Atrasada",
  "common.noProjects":
    "Nenhum projeto encontrado. Crie um projeto para começar.",

  "confirm.deleteTask.title": "Excluir tarefa?",
  "confirm.deleteTask.message":
    'Remover "{{title}}" da nota do projeto? Essa ação não pode ser desfeita.',
  "confirm.deleteMilestone.title": "Excluir marco?",
  "confirm.deleteMilestone.message":
    'Remover o marco "{{title}}" da nota do projeto?',
  "confirm.deleteRisk.title": "Excluir risco?",
  "confirm.deleteRisk.message": 'Remover o risco "{{title}}" do registro?',
  "confirm.deleteIssue.title": "Excluir problema?",
  "confirm.deleteIssue.message": 'Remover o problema "{{title}}" do projeto?',
  "confirm.deleteChange.title": "Excluir entrada do histórico?",
  "confirm.deleteChange.message": "Remover esta entrada do Change Log?",

  "myDay.title": "Meu Dia & Foco Semanal",
  "myDay.overdue": "Tarefas Atrasadas",
  "myDay.dueToday": "Vencendo Hoje",
  "myDay.inProgress": "Em Andamento",
  "myDay.blocked": "Bloqueadas",
  "myDay.weeklyMilestones": "Marcos da Semana",
  "myDay.insertDailyNote": "Inserir na Daily Note",
  "myDay.empty": "Tudo em dia por hoje!",

  "quickCapture.title": "Captura Rápida de Tarefa",
  "quickCapture.placeholder":
    "Validar protótipo #website @Alex !high due:2027-02-15 est:4h",
  "quickCapture.submit": "Criar Tarefa",

  "bulk.selected": "{{count}} selecionada(s)",
  "bulk.apply": "Aplicar às selecionadas",
  "bulk.clear": "Limpar seleção",
  "bulk.shiftDates": "Deslocar datas (dias)",

  "doctor.title": "Project Doctor — Auditoria do Vault",
  "doctor.healthy": "Nenhum problema encontrado nos seus projetos.",
  "doctor.fixSelected": "Corrigir",
  "doctor.fixAll": "Corrigir automaticamente",

  "timer.start": "Iniciar cronômetro",
  "timer.stop": "Parar cronômetro",
  "timer.logged": "{{hours}}h registradas em {{title}}",

  "export.ics": "Exportar .ics (Calendário)",
  "export.csv": "Exportar .csv",
  "export.mermaid": "Copiar Gantt Mermaid",
  "export.svg": "Exportar SVG",
  "export.png": "Exportar PNG",
  "export.canvas": "Exportar Obsidian Canvas (.canvas)",
  "export.base": "Gerar Obsidian Base (.base)",

  "settings.language": "Idioma da interface",
  "settings.languageDesc":
    "Escolha o idioma da interface ou siga automaticamente o idioma do Obsidian.",
};

const ES_MESSAGES: Record<MessageKey, string> = {
  "common.cancel": "Cancelar",
  "common.confirm": "Confirmar",
  "common.delete": "Eliminar",
  "common.save": "Guardar",
  "common.close": "Cerrar",
  "common.export": "Exportar",
  "common.refresh": "Actualizar",
  "common.search": "Buscar...",
  "common.all": "Todos",
  "common.none": "Ninguno",
  "common.today": "Hoy",
  "common.overdue": "Vencida",
  "common.noProjects":
    "No se encontraron proyectos. Crea un proyecto para empezar.",

  "confirm.deleteTask.title": "¿Eliminar tarea?",
  "confirm.deleteTask.message":
    '¿Eliminar "{{title}}" de la nota del proyecto? Esta acción no se puede deshacer.',
  "confirm.deleteMilestone.title": "¿Eliminar hito?",
  "confirm.deleteMilestone.message":
    '¿Eliminar el hito "{{title}}" de la nota del proyecto?',
  "confirm.deleteRisk.title": "¿Eliminar riesgo?",
  "confirm.deleteRisk.message": '¿Eliminar el riesgo "{{title}}" del registro?',
  "confirm.deleteIssue.title": "¿Eliminar incidencia?",
  "confirm.deleteIssue.message":
    '¿Eliminar la incidencia "{{title}}" del proyecto?',
  "confirm.deleteChange.title": "¿Eliminar registro de cambio?",
  "confirm.deleteChange.message": "¿Eliminar esta entrada del Change Log?",

  "myDay.title": "Mi Día y Enfoque Semanal",
  "myDay.overdue": "Tareas Vencidas",
  "myDay.dueToday": "Vencen Hoy",
  "myDay.inProgress": "En Progreso",
  "myDay.blocked": "Bloqueadas",
  "myDay.weeklyMilestones": "Hitos de la Semana",
  "myDay.insertDailyNote": "Insertar en Daily Note",
  "myDay.empty": "¡Estás al día por hoy!",

  "quickCapture.title": "Captura Rápida de Tarea",
  "quickCapture.placeholder":
    "Validar prototipo #website @Alex !high due:2027-02-15 est:4h",
  "quickCapture.submit": "Crear Tarea",

  "bulk.selected": "{{count}} seleccionada(s)",
  "bulk.apply": "Aplicar a seleccionadas",
  "bulk.clear": "Limpiar selección",
  "bulk.shiftDates": "Desplazar fechas (días)",

  "doctor.title": "Project Doctor — Auditoría del Vault",
  "doctor.healthy": "No se detectaron problemas en tus proyectos.",
  "doctor.fixSelected": "Corregir",
  "doctor.fixAll": "Corregir automáticamente",

  "timer.start": "Iniciar temporizador",
  "timer.stop": "Detener temporizador",
  "timer.logged": "{{hours}}h registradas en {{title}}",

  "export.ics": "Exportar .ics (Calendario)",
  "export.csv": "Exportar .csv",
  "export.mermaid": "Copiar Gantt Mermaid",
  "export.svg": "Exportar SVG",
  "export.png": "Exportar PNG",
  "export.canvas": "Exportar Obsidian Canvas (.canvas)",
  "export.base": "Generar Obsidian Base (.base)",

  "settings.language": "Idioma de la interfaz",
  "settings.languageDesc":
    "Elige el idioma de la interfaz o sigue automáticamente el idioma de Obsidian.",
};

const DICTIONARIES: Record<SupportedLocale, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  "pt-BR": PT_BR_MESSAGES,
  es: ES_MESSAGES,
};

let activeLocale: SupportedLocale = "en";

export function detectObsidianLocale(): SupportedLocale {
  try {
    const win = globalThis as unknown as {
      moment?: { locale?: () => string };
      navigator?: { language?: string };
    };
    const raw = (
      win.moment?.locale?.() ??
      win.navigator?.language ??
      "en"
    ).toLowerCase();
    if (raw.startsWith("pt")) return "pt-BR";
    if (raw.startsWith("es")) return "es";
  } catch {
    // Fallback to English in non-browser test environments
  }
  return "en";
}

export function setActiveLocale(preference: LanguagePreference): SupportedLocale {
  activeLocale =
    preference === "auto" ? detectObsidianLocale() : preference;
  return activeLocale;
}

export function getActiveLocale(): SupportedLocale {
  return activeLocale;
}

/**
 * Translates a typed message key using the active locale with fallback to
 * English and simple `{{param}}` interpolation.
 */
export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
  localeOverride?: SupportedLocale,
): string {
  const locale = localeOverride ?? activeLocale;
  const template = DICTIONARIES[locale]?.[key] ?? EN_MESSAGES[key] ?? key;
  if (!params) {
    return template;
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_m, k: string) =>
    params[k] !== undefined ? String(params[k]) : "",
  );
}
