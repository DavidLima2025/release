import { daysBetween, todayISO } from "./dates";

export const STATUSES = ["A fazer", "Atrasada", "Paralisada", "Risco de prazo", "Concluída"] as const;
export type Status = (typeof STATUSES)[number];
/** Status que a pessoa escolhe; "Atrasada" e "Risco de prazo" são calculados pelo prazo. */
export const MANUAL_STATUSES: Status[] = ["A fazer", "Paralisada", "Concluída"];

export const TASK_TYPES = ["Inteligência", "Análise de BO", "Audiência", "Dossiê", "Operacional", "Relatório", "Gestão"];
export const PRIORITIES = ["Baixa", "Média", "Alta", "Crítica"];
export const USER_ROLES = ["Administrador", "Gestor", "Analista", "Colaborador"];
export const DEFAULT_CHECKLIST = ["Triar demanda", "Executar atividade", "Registrar conclusão"];
export const BO_CHECKLIST = ["Ler o BO", "Identificar envolvidos/alvos", "Lançar no banco de alvos", "Registrar conclusão"];

/** Dias antes do prazo em que a demanda passa a "Risco de prazo". */
export const RISK_WINDOW_DAYS = 2;

export const MAIN_ADMIN_LOGIN = "ADM6CIA";

export type Permissions = {
  users: boolean; audit: boolean; deleteDemand: boolean; deleteWorkflow: boolean;
  manageWorkflow: boolean; dashboard: boolean; tv: boolean; targets: boolean; investigations: boolean;
  /** Pode alterar dados (criar/editar/excluir). false = perfil somente leitura. */
  edit: boolean;
};

const PERMISSIONS: Record<string, Permissions> = {
  Administrador: { users: true, audit: true, deleteDemand: true, deleteWorkflow: true, manageWorkflow: true, dashboard: true, tv: true, targets: true, investigations: true, edit: true },
  Gestor: { users: false, audit: true, deleteDemand: true, deleteWorkflow: false, manageWorkflow: true, dashboard: true, tv: true, targets: true, investigations: true, edit: true },
  Analista: { users: false, audit: false, deleteDemand: false, deleteWorkflow: false, manageWorkflow: false, dashboard: true, tv: true, targets: true, investigations: true, edit: true },
  Colaborador: { users: false, audit: false, deleteDemand: false, deleteWorkflow: false, manageWorkflow: false, dashboard: false, tv: false, targets: true, investigations: false, edit: true },
};

export function getPermissions(user?: AppUser | null): Permissions {
  if ((user?.login || "").toUpperCase() === MAIN_ADMIN_LOGIN) return PERMISSIONS.Administrador;
  return PERMISSIONS[user?.role || ""] || PERMISSIONS.Colaborador;
}

/** Aplica o modo somente leitura: tira todas as capacidades de escrita, mantendo o que é de consulta. */
export function withReadOnly(perm: Permissions, readOnly: boolean): Permissions {
  if (!readOnly) return perm;
  return { ...perm, edit: false, deleteDemand: false, deleteWorkflow: false, manageWorkflow: false };
}

/** Abas do menu e a permissão de papel que libera cada uma (flag null = sempre). */
export const TAB_META: { id: string; label: string; flag: keyof Permissions | null }[] = [
  { id: "painel", label: "Painel", flag: null },
  { id: "tarefas", label: "Demandas", flag: null },
  { id: "workflow", label: "Workflow", flag: null },
  { id: "investigacoes", label: "Levantamentos de inteligência", flag: "investigations" },
  { id: "mapa", label: "Mapa criminal", flag: "investigations" },
  { id: "alvos", label: "Banco de alvos", flag: "targets" },
  { id: "faces", label: "Comparar faces", flag: "targets" },
  { id: "rede", label: "Rede de vínculos", flag: "targets" },
  { id: "osint", label: "Osint", flag: "targets" },
  { id: "dashboard", label: "Dashboard", flag: "dashboard" },
  { id: "usuarios", label: "Usuários", flag: "users" },
  { id: "auditoria", label: "Auditoria", flag: "audit" },
];

/** O papel libera esta aba? */
export function roleAllowsTab(perm: Permissions, id: string): boolean {
  const meta = TAB_META.find((t) => t.id === id);
  if (!meta) return false;
  return meta.flag ? perm[meta.flag] : true;
}

/**
 * O usuário pode ver esta aba? Combina o papel com a seleção por usuário (tabs).
 * A seleção só RESTRINGE dentro do que o papel permite (nunca escala privilégio).
 * O "painel" é o calendário das demandas, então acompanha a aba Demandas.
 * "usuarios" nunca é escondida pela seleção (para não travar o admin).
 */
export function canSeeTab(perm: Permissions, tabs: string[] | null | undefined, id: string): boolean {
  if (!roleAllowsTab(perm, id)) return false;
  if (id === "usuarios" || !tabs) return true;
  return tabs.includes(id === "painel" ? "tarefas" : id);
}

/** Abas que o administrador pode marcar/desmarcar para um papel (exclui painel e usuários). */
export function restrictableTabs(perm: Permissions): { id: string; label: string }[] {
  return TAB_META.filter((t) => t.id !== "painel" && t.id !== "usuarios" && roleAllowsTab(perm, t.id)).map(({ id, label }) => ({ id, label }));
}

export type AppUser = {
  id: string; name: string; warName: string; register: string; unit: string; role: string;
  email: string; phone: string; login: string; status: string;
  mustChangePassword: boolean; lastLoginAt: string;
  /** Abas liberadas para este usuário (null = todas as do papel). */
  tabs?: string[] | null;
  /** Perfil somente leitura: consulta e usa o Compara Faces, mas não edita dados. */
  readOnly?: boolean;
};

export type Workflow = { id: string; name: string; position: number };

export type Task = {
  id: string; title: string; type: string; status: Status; storedStatus: string; priority: string;
  responsibleId: string; managerId: string; responsible: string; manager: string;
  date: string; officialDeadline: string; internalDeadline: string; overdueDate: string;
  workflowId: string; workflow: string; checklist: string[]; done: boolean[]; notes: string;
  createdAt: string;
  /** Dia em que foi concluída (gravado pelo banco). Vazio nas concluídas antes desse registro existir. */
  completedOn: string;
};

export type Attachment = {
  id: string; demandId: string; fileName: string; filePath: string; fileSize: number;
  mimeType: string; uploadedBy: string; createdAt: string;
};

export type AuditLog = { id: string; action: string; details: string; user_name: string; user_role: string; created_at: string };

export type AuthorCategory = { id: string; name: string; description: string; createdAt?: string };
export type Author = {
  id: string; name: string; alias: string; motherName: string; fatherName: string; birthDate: string; document: string;
  address: string; neighborhood: string; city: string; crimes: string; categoryId: string;
  status: string; riskLevel: string; notes: string; createdAt: string;
  /** Residência no mapa (opcional). */
  homeLat: number | null; homeLng: number | null;
  /** Dados adicionais (características, tatuagens, telefones, veículos…). */
  extra: Record<string, string>;
};

/** Campos de "Dados adicionais do autor". */
export const EXTRA_FIELDS: [string, string, string][] = [
  ["fisico", "Características físicas", "Altura, porte, cor da pele, cabelo, olhos"],
  ["sinais", "Tatuagens, cicatrizes e sinais", "Descrição e local no corpo"],
  ["telefones", "Telefones", "Números e operadoras"],
  ["redes", "Redes sociais", "Perfis (Instagram, Facebook, TikTok…)"],
  ["veiculos", "Veículos", "Placa, modelo, cor"],
  ["faccao", "Facção / grupo", "Grupo criminoso, função"],
  ["frequenta", "Locais que frequenta / área de atuação", "Bairros, pontos, endereços alternativos"],
  ["profissao", "Profissão / escolaridade", ""],
  ["familia", "Familiares e contatos", "Companheira(o), parentes, pessoas próximas"],
  ["outros", "Outras informações", ""],
];

/** Categorias de foto do card. */
export const PHOTO_CATEGORIES: [string, string][] = [["perfil", "Fotos do alvo"], ["ocorrencia", "Fotos de ocorrências"], ["levantamento", "Levantamentos de inteligência"]];
export type AuthorFile = {
  id: string; authorId: string; fileName: string; filePath: string; fileSize: number;
  mimeType: string; description: string; uploadedBy: string; createdAt: string;
  /** Só nos BOs anexados ao card: dados do fato (para mapa e linha do tempo). */
  /** Fotos: perfil (do alvo), ocorrencia ou levantamento. */
  category?: string;
  reds?: string; lat?: number | null; lng?: number | null; geoSource?: string; place?: string; crime?: string; eventDate?: string; eventTime?: string;
};

/** Status exibido: concluída/paralisada ficam como estão; as demais seguem o prazo. */
export function computeStatus(stored: string, overdueDate: string, today = todayISO()): Status {
  if (stored === "Concluída" || stored === "Paralisada") return stored;
  if (!overdueDate) return "A fazer";
  const diff = daysBetween(overdueDate, today);
  if (diff === null) return "A fazer";
  if (diff < 0) return "Atrasada";
  if (diff <= RISK_WINDOW_DAYS) return "Risco de prazo";
  return "A fazer";
}

export function isOpen(task: Task) {
  return task.status !== "Concluída";
}

/** Abertas sempre; concluídas só as que foram concluídas no mês. Sem a data de conclusão (antigas), vale o dia da demanda. */
export const openOrDoneInMonth = (tasks: Task[], today: string) => tasks.filter((t) => t.status !== "Concluída" || (t.completedOn || t.date).slice(0, 7) === today.slice(0, 7));

export function countByStatus(tasks: Task[]) {
  return STATUSES.reduce((acc, status) => {
    acc[status] = tasks.filter((task) => task.status === status).length;
    return acc;
  }, {} as Record<Status, number>);
}

export function checklistProgress(task: Task) {
  if (!task.checklist.length) return task.status === "Concluída" ? 100 : 0;
  return Math.round((task.done.filter(Boolean).length / task.checklist.length) * 100);
}

export function normalizeUser(row: any): AppUser {
  return {
    id: row?.id || "",
    name: row?.name || "Usuário sem nome",
    warName: row?.war_name || row?.name || "Usuário",
    register: row?.register || "",
    unit: row?.unit || "",
    role: row?.role || "Colaborador",
    email: row?.email || "",
    phone: row?.phone || "",
    login: row?.login || "",
    status: row?.status || "Ativo",
    mustChangePassword: Boolean(row?.must_change_password),
    lastLoginAt: row?.last_login_at || "",
    tabs: Array.isArray(row?.permissions?.tabs) ? (row.permissions.tabs as string[]) : null,
    readOnly: Boolean(row?.permissions?.readOnly),
  };
}

export function normalizeWorkflow(row: any): Workflow {
  return { id: row.id, name: row.name || "Etapa", position: Number(row.position) || 0 };
}

export function normalizeTask(row: any, today = todayISO()): Task {
  const checklist: string[] = Array.isArray(row.checklist) && row.checklist.length ? row.checklist.map(String) : DEFAULT_CHECKLIST;
  const rawDone: unknown[] = Array.isArray(row.done) ? row.done : [];
  const done = checklist.map((_, index) => Boolean(rawDone[index]));
  const date = row.date || today;
  const overdueDate = row.overdue_date || row.internal_deadline || date;
  return {
    id: row.id,
    title: row.title || "Demanda sem título",
    type: row.type || "Inteligência",
    storedStatus: row.status || "A fazer",
    status: computeStatus(row.status || "A fazer", overdueDate, today),
    priority: row.priority || "Média",
    responsibleId: row.responsible_id || "",
    managerId: row.manager_id || "",
    responsible: row.responsible?.war_name || row.responsible?.name || "Sem responsável",
    manager: row.manager?.war_name || row.manager?.name || "—",
    date,
    officialDeadline: row.official_deadline || date,
    internalDeadline: row.internal_deadline || overdueDate,
    overdueDate,
    workflowId: row.workflow_id || "",
    workflow: row.workflow?.name || "Sem etapa",
    checklist,
    done,
    notes: row.notes || "",
    createdAt: row.created_at || "",
    completedOn: row.completed_on || "",
  };
}

export function normalizeAttachment(row: any): Attachment {
  return {
    id: row.id, demandId: row.demand_id, fileName: row.file_name, filePath: row.file_path,
    fileSize: row.file_size || 0, mimeType: row.mime_type || "", uploadedBy: row.uploaded_by || "", createdAt: row.created_at,
  };
}

export function normalizeAuthor(row: any): Author {
  return {
    id: row.id,
    name: row.name || "Autor sem nome",
    alias: row.alias || "",
    motherName: row.mother_name || row.nome_mae || "",
    fatherName: row.father_name || row.nome_pai || "",
    birthDate: row.birth_date || "",
    document: row.document || "",
    address: row.address || "",
    neighborhood: row.neighborhood || "",
    city: row.city || "",
    crimes: row.crimes || "",
    categoryId: row.category_id || row.folder_id || "",
    status: row.status || "Suspeito",
    riskLevel: row.risk_level || "Médio",
    notes: row.notes || "",
    createdAt: row.created_at,
    homeLat: row.home_lat ?? null,
    homeLng: row.home_lng ?? null,
    extra: row.extra && typeof row.extra === "object" ? row.extra : {},
  };
}

export function normalizeAuthorCategory(row: any): AuthorCategory {
  return { id: row.id, name: row.name || "Pasta sem nome", description: row.description || "", createdAt: row.created_at };
}

export function normalizeAuthorFile(row: any): AuthorFile {
  return {
    id: row.id, authorId: row.author_id, fileName: row.file_name, filePath: row.file_path, fileSize: row.file_size || 0,
    mimeType: row.mime_type || "", description: row.description || "", uploadedBy: row.uploaded_by || "", createdAt: row.created_at,
    reds: row.reds || "", lat: row.lat ?? null, lng: row.lng ?? null, geoSource: row.geo_source || "", place: row.place || "", crime: row.crime || "",
    eventDate: row.event_date || "", eventTime: row.event_time || "", category: row.category || "perfil",
  };
}

export function formatBytes(bytes: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export function safeFileName(name: string) {
  return name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function matchesText(haystack: (string | undefined | null)[], query: string) {
  const needle = query.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (!needle) return true;
  const hay = haystack.filter(Boolean).join(" ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  // Cada palavra digitada precisa aparecer (em qualquer ordem): "joao pico" acha "JOÃO ... (PICO)".
  return needle.split(/\s+/).every((w) => hay.includes(w) || hay.replace(/[.\-/]/g, "").includes(w.replace(/[.\-/]/g, "")));
}
