import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { makeThumb, thumbPath, wantsThumb } from "../lib/thumbs";
import { watchData } from "../lib/dataVersion";
import { DEMAND_BUCKET, INTEL_BUCKET, setReadOnly, setSessionToken, supabase } from "../supabase";
import {
  AppUser, Attachment, AuditLog, Author, AuthorCategory, AuthorFile, DEFAULT_CHECKLIST, MAIN_ADMIN_LOGIN, Task, Workflow,
  canSeeTab, getPermissions, normalizeAttachment, normalizeAuthor, normalizeAuthorCategory, normalizeAuthorFile, normalizeTask,
  normalizeUser, normalizeWorkflow, safeFileName, withReadOnly,
} from "../lib/domain";
import { Recurrence, addDays, buildRecurringDates, daysBetween, todayISO } from "../lib/dates";
import { isImageAttachment, parseTrelloAuthor, trelloAttachmentUrl } from "../lib/trello";
import { files as fileStore, SIGN_SECONDS } from "../lib/files";

const SESSION_KEY = "si6_session";
const LEGACY_SESSION_KEY = "si6_session_user";

type Session = { token: string; user: AppUser };

export type Notify = (text: string, tone?: "success" | "error" | "info") => void;

export type TaskInput = {
  title: string; responsibleId: string; date: string; type?: string; priority?: string; notes?: string;
  overdueDate?: string; officialDeadline?: string; recurrence?: Recurrence; recurrenceCount?: number;
  workflowId?: string; checklist?: string[]; status?: string;
};

const EXT_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", heif: "image/heif", pdf: "application/pdf", mp4: "video/mp4", mov: "video/quicktime" };

/** Tipo do arquivo: celulares (Google Fotos, galeria) às vezes entregam a foto sem tipo. */
export function fileContentType(file: File) {
  return file.type || EXT_TYPES[file.name.split(".").pop()?.toLowerCase() || ""] || "application/octet-stream";
}

/** Envia para o Storage; uma nova tentativa em falha de rede (comum no 4G). */
async function uploadWithRetry(bucket: string, path: string, file: File) {
  const options = { upsert: false, contentType: fileContentType(file), cacheControl: "3600" };
  // Lê o arquivo antes de enviar: foto do Google Fotos/nuvem que não está no aparelho falha aqui, com aviso claro.
  let body: Blob;
  try {
    body = new Blob([await file.arrayBuffer()], { type: options.contentType });
  } catch (error) {
    console.error("leitura", file.name, error);
    return { data: null, error: { message: "não foi possível ler o arquivo no aparelho (se for do Google Fotos, baixe a foto para o aparelho e tente de novo)" } } as any;
  }
  let result = await fileStore.from(bucket).upload(path, body, options);
  if (result.error && !/exist|duplicate|policy|row-level|mime|size|large/i.test(result.error.message || "")) {
    await new Promise((r) => setTimeout(r, 1200));
    result = await fileStore.from(bucket).upload(path, body, options);
  }
  if (result.error) console.error("upload", bucket, path, result.error);
  return result;
}

function storageErrorText(error: any) {
  const msg = String(error?.message || error || "");
  if (/row-level|policy|unauthorized|403/i.test(msg)) return "sem permissão no armazenamento.";
  if (/mime|content type|not supported/i.test(msg)) return "tipo de arquivo bloqueado no armazenamento.";
  if (/size|large|413/i.test(msg)) return "arquivo grande demais.";
  if (/bucket not found/i.test(msg)) return "espaço de arquivos não encontrado (rode os scripts do Supabase).";
  if (/fetch|network|failed/i.test(msg)) return "falha de conexão. Tente de novo.";
  return msg || "erro desconhecido.";
}

export type ReportGeo = { lat?: number | null; lng?: number | null; geoSource?: string; place?: string; crime?: string; eventDate?: string; eventTime?: string; reds?: string };

function reportGeoRow(g: ReportGeo) {
  const row: Record<string, any> = {};
  if ("lat" in g) row.lat = g.lat ?? null;
  if ("lng" in g) row.lng = g.lng ?? null;
  if (g.geoSource !== undefined) row.geo_source = g.geoSource || null;
  if (g.place !== undefined) row.place = g.place || null;
  if (g.crime !== undefined) row.crime = g.crime || null;
  if (g.eventDate !== undefined) row.event_date = g.eventDate || null;
  if (g.eventTime !== undefined) row.event_time = g.eventTime || null;
  if (g.reds !== undefined) row.reds = g.reds || null;
  return row;
}

function toRowFile(f: AuthorFile) {
  return {
    id: f.id, author_id: f.authorId, file_name: f.fileName, file_path: f.filePath, file_size: f.fileSize, mime_type: f.mimeType, description: f.description,
    uploaded_by: f.uploadedBy, created_at: f.createdAt, reds: f.reds, lat: f.lat, lng: f.lng, geo_source: f.geoSource, place: f.place, crime: f.crime,
    event_date: f.eventDate, event_time: f.eventTime,
  };
}

function readSession(): Session | null {
  try {
    localStorage.removeItem(LEGACY_SESSION_KEY); // sessão antiga (sem token) não vale mais
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    return value?.token && value?.user?.id ? value : null;
  } catch { return null; }
}

function saveSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch { /* navegador sem armazenamento: a sessão dura só esta aba */ }
}

function toRow(user: AppUser) {
  return {
    id: user.id, name: user.name, war_name: user.warName, register: user.register, unit: user.unit, role: user.role,
    email: user.email, phone: user.phone, login: user.login, status: user.status,
    must_change_password: user.mustChangePassword, last_login_at: user.lastLoginAt,
  };
}

/** Mensagem do servidor (as funções SQL já devolvem o motivo em português). */
function serverMessage(error: any, fallback: string) {
  const text = String(error?.message || "");
  if (/Could not find the function|function .* does not exist/i.test(text)) return "Funções de login não encontradas no banco. Rode o script supabase/00_autenticacao_admin.sql.";
  return text && !/^(fetch|network)/i.test(text) ? text : fallback;
}

/**
 * Distingue um erro real de configuração do banco (tabela/função/permissão
 * ausente → sugerir o script) de uma falha de conexão passageira (a requisição
 * nem chegou ao servidor). Evita assustar o usuário com "Rode o script" quando
 * foi só um soluço de rede. Retorna também se o erro é transitório (vale retry).
 */
function classifyLoadError(error: any, what: string, script: string): { message: string; transient: boolean } {
  const text = String(error?.message || "");
  const code = String(error?.code || "");
  const schemaIssue =
    /does not exist|could not find|permission denied|schema cache|relation .* does not/i.test(text) ||
    /^(42P01|42883|42501|PGRST\d+)$/.test(code);
  if (schemaIssue) return { message: `Erro ao carregar ${what}. Rode o script ${script}.`, transient: false };
  return { message: `Falha de conexão ao carregar ${what}. Tentando novamente…`, transient: true };
}

export type LoginResult = { message?: string; otp?: boolean };
export type SessionInfo = { created_at: string; last_seen_at: string | null; user_agent: string | null; ip: string | null; current: boolean };

export function useAppData(notify: Notify) {
  const [session, setSession] = useState<Session | null>(readSession);
  const [security, setSecurity] = useState({ mustSetup2fa: false, totpEnabled: false });
  const lastActivity = useRef(Date.now());
  const [checkingSession, setCheckingSession] = useState(() => Boolean(readSession()));
  const currentUser = session?.user || null;
  const [loading, setLoading] = useState(true);
  const [today, setToday] = useState(todayISO());
  const [users, setUsers] = useState<AppUser[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [taskRows, setTaskRows] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [authorCategories, setAuthorCategories] = useState<AuthorCategory[]>([]);
  const [authors, setAuthors] = useState<Author[]>([]);
  const [authorPhotos, setAuthorPhotos] = useState<AuthorFile[]>([]);
  const [authorReports, setAuthorReports] = useState<AuthorFile[]>([]);
  // Links temporários dos arquivos do banco de alvos (o espaço intelligence-files é privado).
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const signedAt = useRef<Record<string, number>>({});
  const noThumb = useRef(new Set<string>()); // miniaturas que ainda não existem
  // M3: links de foto duram 30 min; renova os que passaram de 20 min enquanto o sistema está aberto.
  useEffect(() => {
    const t = setInterval(async () => {
      if (!tokenRef.current) return;
      const now = Date.now();
      const stale = Object.keys(signedAt.current).filter((p) => now - signedAt.current[p] > 20 * 60 * 1000);
      for (let i = 0; i < stale.length; i += 100) {
        const { data: signed } = await fileStore.from(INTEL_BUCKET).createSignedUrls(stale.slice(i, i + 100), SIGN_SECONDS);
        if (!signed?.length) continue;
        const next: Record<string, string> = {};
        signed.forEach((item) => { if (item.signedUrl && item.path) { next[item.path] = item.signedUrl; signedAt.current[item.path] = now; } });
        setSignedUrls((current) => ({ ...current, ...next }));
      }
    }, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  const userRef = useRef(currentUser);
  userRef.current = currentUser;
  const tokenRef = useRef(session?.token || "");
  tokenRef.current = session?.token || "";
  setSessionToken(tokenRef.current);
  const loadingRef = useRef(false);
  const pendingRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const retryRef = useRef(0);

  // Os status por prazo são recalculados sempre que o dia muda.
  const tasks = useMemo(() => taskRows.map((row) => normalizeTask(row, today)), [taskRows, today]);
  // Dados do usuário atual vindos da lista já carregada (traz abas e somente-leitura).
  const myRow = useMemo(() => users.find((u) => u.id === currentUser?.id), [users, currentUser]);
  const myReadOnly = Boolean(myRow?.readOnly ?? currentUser?.readOnly);
  const permissions = withReadOnly(getPermissions(currentUser), myReadOnly);
  const myTabs = (myRow?.tabs ?? currentUser?.tabs) ?? null;
  // O login não traz as abas liberadas: até a lista de usuários chegar, nada é exibido (evita mostrar o que está bloqueado).
  const accessReady = Boolean(myRow);
  const canView = useCallback((view: string) => accessReady && canSeeTab(permissions, myTabs, view), [accessReady, permissions, myTabs]);
  // Ativa o bloqueio de escrita no cliente Supabase quando o perfil é somente leitura.
  useEffect(() => { setReadOnly(myReadOnly); }, [myReadOnly]);
  useEffect(() => {
    const warn = () => notify("Seu acesso é somente leitura: nada foi alterado.", "error");
    window.addEventListener("si-somente-leitura", warn);
    return () => window.removeEventListener("si-somente-leitura", warn);
  }, [notify]);

  const endSession = useCallback((message?: string) => {
    saveSession(null);
    setSessionToken("");
    setSession(null);
    setLoading(true);
    if (message) notify(message, "error");
  }, [notify]);

  // A2: queda por inatividade (30 min sem mexer na tela) e sinal de uso para o servidor.
  useEffect(() => {
    if (!session?.token) return;
    const mark = () => { lastActivity.current = Date.now(); };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"];
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    let lastPing = Date.now();
    const tick = async () => {
      const idle = Date.now() - lastActivity.current;
      if (idle > 30 * 60 * 1000) { logoutRef.current?.("Sessão encerrada por inatividade (30 min). Entre novamente."); return; }
      // Mantém a sessão viva no servidor enquanto a tela não passou do limite de inatividade acima.
      if (Date.now() - lastPing > 4 * 60 * 1000) {
        lastPing = Date.now();
        const { data } = await supabase.rpc("session_ping", { p_token: tokenRef.current });
        if (data === false) logoutRef.current?.("Sua sessão expirou. Entre novamente.");
      }
    };
    const t = window.setInterval(tick, 30 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { events.forEach((e) => window.removeEventListener(e, mark)); window.clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [session?.token]);
  const logoutRef = useRef<((message?: string) => void) | null>(null);

  const logout = useCallback(async () => {
    const token = tokenRef.current;
    endSession();
    if (token) await supabase.rpc("logout_user", { p_token: token });
  }, [endSession]);
  logoutRef.current = (message?: string) => {
    const token = tokenRef.current;
    endSession(message);
    if (token) supabase.rpc("logout_user", { p_token: token });
  };

  const applyServerUser = useCallback((row: any, token: string) => {
    const next = { token, user: normalizeUser(row) };
    saveSession(next);
    // Nada mudou no cadastro: mantém o mesmo objeto para não redesenhar o site à toa.
    setSession((cur) => (cur && JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    return next;
  }, []);

  // Ao abrir o sistema, confere no servidor se a sessão guardada ainda vale.
  useEffect(() => {
    const stored = readSession();
    if (!stored) { setCheckingSession(false); return; }
    supabase.rpc("validate_session", { p_token: stored.token }).then(async ({ data, error }) => {
      if (error || !data?.length) endSession(error ? undefined : "Sua sessão expirou. Entre novamente.");
      else {
        applyServerUser(data[0], stored.token);
        const sec = await supabase.rpc("my_security", { p_token: stored.token });
        if (sec.data) setSecurity({ mustSetup2fa: Boolean((sec.data as any).must_setup_2fa), totpEnabled: Boolean((sec.data as any).totp_enabled) });
      }
      setCheckingSession(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadData = useCallback(async () => {
    if (loadingRef.current) { pendingRef.current = true; return; }
    loadingRef.current = true;
    try {
      const token = tokenRef.current;
      if (!token) return;
      const [sessionRes, usersRes, workflowsRes, tasksRes, attachmentsRes, categoriesRes, authorsRes, photosRes, reportsRes] = await Promise.all([
        supabase.rpc("validate_session", { p_token: token }),
        supabase.from("app_users").select("id,name,war_name,register,unit,role,email,phone,login,status,last_login_at,must_change_password,permissions").order("created_at", { ascending: false }),
        supabase.from("workflows").select("*").order("position", { ascending: true }),
        supabase.from("demands").select("*, responsible:app_users!demands_responsible_id_fkey(id,name,war_name), manager:app_users!demands_manager_id_fkey(id,name,war_name), workflow:workflows(id,name,position)").order("date", { ascending: true }),
        supabase.from("demand_attachments").select("*").order("created_at", { ascending: false }),
        supabase.from("author_folders").select("*").order("name", { ascending: true }),
        supabase.from("crime_authors").select("*").order("created_at", { ascending: false }),
        // Capa primeiro: em todo o sistema a "foto do alvo" é a primeira da lista.
        supabase.from("author_photos").select("*").order("is_cover", { ascending: false }).order("created_at", { ascending: true }),
        supabase.from("author_reports").select("*").order("created_at", { ascending: false }),
      ]);

      // A sessão é validada no servidor a cada recarga: usuário inativado, excluído ou com senha
      // redefinida pelo administrador sai na hora.
      if (!sessionRes.error && !sessionRes.data?.length) { endSession("Sua sessão foi encerrada. Entre novamente."); return; }
      if (sessionRes.data?.[0] && tokenRef.current === token) applyServerUser(sessionRes.data[0], token);

      // Separa erro real de config do banco (sugere o script) de soluço de rede (faz retry).
      const SCRIPT = "supabase/00_autenticacao_admin.sql";
      const loadErrors = [
        usersRes.error ? classifyLoadError(usersRes.error, "usuários", SCRIPT) : null,
        tasksRes.error ? classifyLoadError(tasksRes.error, "demandas", SCRIPT) : null,
      ].filter(Boolean) as { message: string; transient: boolean }[];
      loadErrors.filter((e) => !e.transient).forEach((e) => notify(e.message, "error"));
      if (loadErrors.some((e) => e.transient) && retryRef.current < 3) {
        if (retryRef.current === 0) notify("Falha de conexão ao carregar usuários/demandas. Tentando novamente…", "error");
        retryRef.current += 1;
        window.setTimeout(() => loadData(), 2500);
      } else if (loadErrors.some((e) => e.transient)) {
        notify("Ainda sem conexão com o servidor. Recarregue a página quando a internet voltar.", "error");
        retryRef.current = 0;
      } else {
        retryRef.current = 0;
      }

      if (usersRes.data) setUsers(usersRes.data.map(normalizeUser));
      if (workflowsRes.data) setWorkflows(workflowsRes.data.map(normalizeWorkflow).sort((a, b) => a.position - b.position));
      if (tasksRes.data) setTaskRows(tasksRes.data);
      if (attachmentsRes.data) setAttachments(attachmentsRes.data.map(normalizeAttachment));
      if (categoriesRes.data) setAuthorCategories(categoriesRes.data.map(normalizeAuthorCategory));
      if (authorsRes.data) setAuthors(authorsRes.data.map(normalizeAuthor));
      // Ordem: capa, depois fotos do alvo, depois ocorrências/levantamentos (a "foto do alvo" é sempre a primeira).
      if (photosRes.data) setAuthorPhotos(photosRes.data.map(normalizeAuthorFile).sort((a, b) => Number(b.category === "perfil") - Number(a.category === "perfil")));
      if (reportsRes.data) setAuthorReports(reportsRes.data.map(normalizeAuthorFile));
      const stored = [...(photosRes.data || []), ...(reportsRes.data || [])].map((r: any) => r.file_path as string)
        .filter((path) => path && !/^https?:\/\//i.test(path));
      const now = Date.now();
      const thumbs = (photosRes.data || []).map(normalizeAuthorFile).filter(wantsThumb).map((p) => thumbPath(p.filePath)).filter((p) => !noThumb.current.has(p));
      const stale = (path: string) => !signedAt.current[path] || now - signedAt.current[path] > 20 * 60 * 1000;
      // Originais e miniaturas em pedidos separados: problema numa miniatura não pode esconder a foto.
      const inHundreds = (list: string[]) => { const all = [...new Set(list)].filter(stale); return Array.from({ length: Math.ceil(all.length / 100) }, (_, i) => all.slice(i * 100, i * 100 + 100)); };
      // Todos ao mesmo tempo e aplicados juntos: a tela abre antes e a foto não troca de endereço no meio.
      const fresh: Record<string, string> = {};
      await Promise.all([...inHundreds(stored), ...inHundreds(thumbs)].map(async (chunk) => {
        const { data: signed } = await fileStore.from(INTEL_BUCKET).createSignedUrls(chunk, SIGN_SECONDS);
        if (!signed?.length) return;
        signed.forEach((item: any) => { if (item.signedUrl && item.path) { fresh[item.path] = item.signedUrl; signedAt.current[item.path] = now; } });
        chunk.forEach((p) => { if (!fresh[p] && p.startsWith("miniaturas/")) noThumb.current.add(p); });
      }));
      if (Object.keys(fresh).length) setSignedUrls((current) => ({ ...current, ...fresh }));
    } catch (error) {
      console.error(error);
      notify("Falha de conexão com o Supabase.", "error");
    } finally {
      loadingRef.current = false;
      setLoading(false);
      if (pendingRef.current) { pendingRef.current = false; loadData(); }
    }
  }, [applyServerUser, endSession, notify]);

  /** Agrupa várias mudanças seguidas (realtime + ações) em uma única recarga. */
  const reload = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(loadData, 350);
  }, [loadData]);

  useEffect(() => {
    if (!currentUser) return undefined;
    loadData();
    const tables = ["app_users", "workflows", "demands", "demand_attachments", "author_folders", "crime_authors", "author_photos", "author_reports"];
    const channel = tables.reduce((ch, table) => ch.on("postgres_changes" as any, { event: "*", schema: "public", table }, reload), supabase.channel("si6cia-live"));
    channel.subscribe();
    // Com as tabelas protegidas por sessão o realtime não entrega eventos; a cada 30 s confere se algo mudou.
    const stopWatch = watchData("base", loadData);
    const clock = window.setInterval(() => setToday(todayISO()), 60000);
    return () => {
      stopWatch();
      window.clearInterval(clock);
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, session?.token]);

  async function addAudit(action: string, details: string) {
    const user = userRef.current;
    if (!user) return;
    await supabase.from("audit_logs").insert({
      user_id: user.id, user_name: user.warName || user.name, user_role: user.role, action, details, user_agent: navigator.userAgent,
    });
  }

  // ---------- Sessão ----------
  /** Retorna null em caso de sucesso, ou a mensagem de erro para a tela de login. */
  /** Login com limite por rede, desafio anti-robô e verificação em duas etapas (login_v2 no banco). */
  async function login(loginName: string, password: string, otp?: string, trust?: boolean): Promise<LoginResult> {
    // Dispositivo confiável: guarda um token por usuário neste navegador para pular o 2FA.
    const deviceKey = `si_device:${loginName.trim().toUpperCase()}`;
    let deviceToken: string | null = null;
    try { deviceToken = localStorage.getItem(deviceKey); } catch { /* navegador sem storage */ }
    let challenge: string | null = null; let nonce: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const baseArgs = { p_login: loginName, p_password: password, p_user_agent: navigator.userAgent, p_otp: otp || null, p_challenge: challenge, p_nonce: nonce };
      let { data, error } = await supabase.rpc("login_v2", { ...baseArgs, p_device_token: deviceToken, p_trust_device: !!trust });
      // Compatível com bancos que ainda não têm o suporte a dispositivo confiável: cai na assinatura antiga.
      if (error && /PGRST202|could not find the function|function .* does not exist/i.test(`${error.message || ""} ${(error as any).code || ""}`)) {
        ({ data, error } = await supabase.rpc("login_v2", baseArgs));
      }
      if (error) return { message: serverMessage(error, "Não foi possível conectar ao servidor.") };
      const r = (data || {}) as any;
      if (r.status === "challenge") {
        const c = await supabase.rpc("login_challenge");
        if (c.error || !c.data) return { message: "Não foi possível conferir o acesso. Tente de novo." };
        const { solveChallenge } = await import("../lib/pow");
        nonce = await solveChallenge(String((c.data as any).salt), Number((c.data as any).difficulty));
        challenge = String((c.data as any).id);
        continue;
      }
      if (r.status === "otp") return { otp: true, message: r.message || "" };
      if (r.status === "ok" && r.user?.token) {
        const next = applyServerUser(r.user, r.user.token);
        userRef.current = next.user; tokenRef.current = next.token; setSessionToken(next.token);
        setSecurity({ mustSetup2fa: Boolean(r.must_setup_2fa), totpEnabled: Boolean(r.totp_enabled) });
        // Guarda (ou renova) o token do dispositivo confiável quando o servidor emite um.
        try { if (r.device_token) localStorage.setItem(deviceKey, String(r.device_token)); } catch { /* navegador sem storage */ }
        lastActivity.current = Date.now();
        return {};
      }
      if (r.status === "locked" || r.status === "blocked") return { message: r.message };
      return { message: "Usuário, senha ou código inválidos. Confira no olho se o navegador não preencheu uma senha antiga. Depois de 5 erros seguidos o acesso fica bloqueado por 15 minutos." };
    }
    return { message: "Não foi possível conferir o acesso. Tente de novo." };
  }

  // ---------- Verificação em duas etapas e sessões ----------
  async function totpBegin(): Promise<{ secret: string; uri: string } | string> {
    const { data, error } = await supabase.rpc("totp_begin", { p_token: tokenRef.current });
    if (error || !data) return serverMessage(error, "Não foi possível iniciar a verificação em duas etapas.");
    return data as any;
  }
  async function totpConfirm(code: string): Promise<string | null> {
    const { error } = await supabase.rpc("totp_confirm", { p_token: tokenRef.current, p_code: code });
    if (error) return serverMessage(error, "Código incorreto.");
    setSecurity({ mustSetup2fa: false, totpEnabled: true });
    notify("Verificação em duas etapas ativada.");
    reload();
    return null;
  }
  async function mySessions(): Promise<SessionInfo[]> {
    const { data } = await supabase.rpc("my_sessions", { p_token: tokenRef.current });
    return ((data as any) || []) as SessionInfo[];
  }
  async function endOtherSessions() {
    const { data, error } = await supabase.rpc("end_other_sessions", { p_token: tokenRef.current });
    if (error) { notify(serverMessage(error, "Não foi possível encerrar as sessões."), "error"); return; }
    notify(`${data || 0} sessão(ões) encerrada(s) em outros aparelhos.`);
  }
  async function adminEndSessions(user: AppUser) {
    const { data, error } = await supabase.rpc("admin_end_sessions", { p_token: tokenRef.current, p_user_id: user.id });
    if (error) return notify(serverMessage(error, "Não foi possível encerrar as sessões."), "error");
    notify(`${data || 0} sessão(ões) de ${user.warName || user.name} encerrada(s).`);
  }
  async function adminResetTotp(user: AppUser) {
    const { error } = await supabase.rpc("admin_reset_totp", { p_token: tokenRef.current, p_user_id: user.id });
    if (error) return notify(serverMessage(error, "Não foi possível redefinir."), "error");
    notify(`Verificação em duas etapas de ${user.warName || user.name} redefinida. No próximo acesso ele cadastra de novo.`);
  }

  async function changeOwnPassword(current: string, next: string): Promise<string | null> {
    const { error } = await supabase.rpc("change_own_password", { p_token: tokenRef.current, p_current: current, p_new: next });
    if (error) return serverMessage(error, "Não foi possível alterar a senha.");
    if (session) applyServerUser({ ...toRow(session.user), must_change_password: false }, session.token);
    notify("Senha alterada.");
    reload();
    return null;
  }

  async function fetchAuditLogs(from?: string, to?: string) {
    const { data, error } = await supabase.rpc("list_audit_logs", {
      p_token: tokenRef.current, p_from: from ? `${from}T00:00:00` : null, p_to: to ? `${addDays(to, 1)}T00:00:00` : null, p_limit: 5000,
    });
    if (error) { notify(serverMessage(error, "Erro ao carregar a auditoria."), "error"); return null; }
    return (data || []) as AuditLog[];
  }

  // ---------- Usuários ----------
  async function addUser(user: any) {
    if (users.some((item) => item.login.toLowerCase() === user.login.toLowerCase())) { notify("Já existe usuário com esse login.", "error"); return false; }
    const { error } = await supabase.rpc("create_app_user", {
      p_token: tokenRef.current, p_name: user.name, p_war_name: user.warName || user.name, p_register: user.register, p_unit: user.unit, p_role: user.role,
      p_email: user.email, p_phone: user.phone, p_login: user.login, p_password: user.password, p_status: user.status,
    });
    if (error) { notify(serverMessage(error, "Erro ao cadastrar usuário."), "error"); return false; }
    notify("Usuário cadastrado. No primeiro acesso ele terá que trocar a senha.");
    reload();
    return true;
  }

  async function updateUser(id: string, values: Partial<AppUser>) {
    const { error } = await supabase.rpc("admin_update_user", {
      p_token: tokenRef.current, p_user_id: id, p_name: values.name, p_war_name: values.warName, p_register: values.register,
      p_unit: values.unit, p_role: values.role, p_email: values.email, p_phone: values.phone,
    });
    if (error) { notify(serverMessage(error, "Erro ao atualizar usuário."), "error"); return false; }
    notify("Usuário atualizado.");
    reload();
    return true;
  }

  async function setUserTabs(userId: string, tabs: string[] | null) {
    const { error } = await supabase.rpc("admin_set_user_tabs", { p_token: tokenRef.current, p_user_id: userId, p_tabs: tabs });
    if (error) { notify(serverMessage(error, "Erro ao salvar as abas do usuário."), "error"); return false; }
    notify("Abas liberadas atualizadas.");
    reload();
    return true;
  }

  async function setUserReadOnly(userId: string, readOnlyValue: boolean) {
    const { error } = await supabase.rpc("admin_set_user_readonly", { p_token: tokenRef.current, p_user_id: userId, p_read_only: readOnlyValue });
    if (error) { notify(serverMessage(error, "Erro ao alterar o acesso do usuário."), "error"); return false; }
    reload();
    return true;
  }

  async function deleteUser(user: AppUser) {
    if (user.login.toUpperCase() === MAIN_ADMIN_LOGIN) return notify("O administrador principal não pode ser excluído.", "error");
    if (user.id === currentUser?.id) return notify("Você não pode excluir o próprio usuário.", "error");
    if (tasks.some((task) => task.responsibleId === user.id && task.status !== "Concluída")) return notify("Este usuário tem demandas em aberto. Transfira-as ou inative o usuário.", "error");
    if (!window.confirm(`Excluir o usuário ${user.warName || user.name}?`)) return;
    const { error } = await supabase.rpc("admin_delete_user", { p_token: tokenRef.current, p_user_id: user.id });
    if (error) return notify(serverMessage(error, "Erro ao excluir usuário."), "error");
    notify("Usuário removido.");
    reload();
  }

  async function toggleUserStatus(user: AppUser) {
    if (user.login.toUpperCase() === MAIN_ADMIN_LOGIN && user.status === "Ativo") return notify("O administrador principal não pode ser inativado.", "error");
    const status = user.status === "Ativo" ? "Inativo" : "Ativo";
    const { error } = await supabase.rpc("admin_set_user_status", { p_token: tokenRef.current, p_user_id: user.id, p_status: status });
    if (error) return notify(serverMessage(error, "Erro ao alterar usuário."), "error");
    notify(`Usuário ${status === "Ativo" ? "ativado" : "inativado"}.`);
    reload();
  }

  async function resetUserPassword(user: AppUser, password: string) {
    const { error } = await supabase.rpc("admin_reset_password", { p_token: tokenRef.current, p_user_id: user.id, p_new_password: password });
    if (error) { notify(serverMessage(error, "Erro ao redefinir senha."), "error"); return false; }
    notify(`Senha de ${user.warName || user.name} redefinida. Ele terá que trocar no próximo acesso.`);
    reload();
    return true;
  }

  // ---------- Demandas ----------
  async function createTasks(input: TaskInput, options: { silent?: boolean } = {}) {
    if (!input.title?.trim()) { notify("Informe o título da demanda.", "error"); return null; }
    if (!input.responsibleId) { notify("Selecione um responsável.", "error"); return null; }
    const dates = buildRecurringDates(input.date, input.recurrence || "none", input.recurrenceCount || 1);
    const checklist = input.checklist?.length ? input.checklist : DEFAULT_CHECKLIST;
    const workflowId = input.workflowId || workflows[0]?.id || null;
    // Em recorrências, cada cópia mantém a mesma folga entre data e prazo.
    const offset = input.overdueDate ? Math.max(0, daysBetween(input.overdueDate, input.date) || 0) : 0;
    const rows = dates.map((itemDate) => {
      const overdueISO = addDays(itemDate, offset);
      return {
        title: input.title.trim(), type: input.type || "Inteligência", status: input.status || "A fazer", priority: input.priority || "Média",
        responsible_id: input.responsibleId, manager_id: currentUser?.id || null,
        date: itemDate, official_deadline: input.officialDeadline || overdueISO, internal_deadline: overdueISO, overdue_date: overdueISO,
        workflow_id: workflowId, checklist, done: checklist.map(() => false), notes: input.notes || "",
      };
    });
    const { data, error } = await supabase.from("demands").insert(rows).select("id,title");
    if (error) { console.error(error); notify("Erro ao cadastrar demanda.", "error"); return null; }
    await addAudit("Demanda criada", `Criou a demanda: ${input.title}${rows.length > 1 ? ` (${rows.length} recorrências)` : ""}.`);
    if (!options.silent) notify(rows.length > 1 ? `${rows.length} demandas recorrentes cadastradas.` : "Demanda cadastrada.");
    reload();
    return data || [];
  }

  async function updateTask(id: string, values: TaskInput) {
    if (!values.title?.trim()) { notify("Informe o título da demanda.", "error"); return false; }
    if (!values.responsibleId) { notify("Selecione um responsável.", "error"); return false; }
    const overdue = values.overdueDate || values.date;
    const previous = tasks.find((task) => task.id === id);
    const extra: any = {};
    if (values.checklist?.length) {
      // Mantém marcados os itens que continuaram na lista.
      extra.checklist = values.checklist;
      extra.done = values.checklist.map((item) => {
        const index = previous ? previous.checklist.indexOf(item) : -1;
        return values.status === "Concluída" || (index >= 0 && Boolean(previous?.done[index]));
      });
    }
    const { error } = await supabase.from("demands").update({
      title: values.title.trim(), type: values.type, status: values.status, priority: values.priority,
      responsible_id: values.responsibleId, date: values.date,
      official_deadline: values.officialDeadline || overdue, internal_deadline: overdue, overdue_date: overdue,
      workflow_id: values.workflowId || null, notes: values.notes, ...extra,
    }).eq("id", id);
    if (error) { notify("Erro ao editar demanda.", "error"); return false; }
    await addAudit("Demanda editada", `Editou a demanda: ${values.title}.`);
    notify("Demanda atualizada.");
    reload();
    return true;
  }

  async function setTaskStatus(task: Task, status: string) {
    const values: any = { status };
    if (status === "Concluída") values.done = task.checklist.map(() => true);
    const { error } = await supabase.from("demands").update(values).eq("id", task.id);
    if (error) return notify("Erro ao atualizar status.", "error");
    await addAudit("Status atualizado", `Alterou ${task.title} para: ${status}.`);
    notify(status === "Concluída" ? "Demanda concluída." : `Status: ${status}.`);
    reload();
  }

  async function deleteTask(task: Task) {
    if (!permissions.deleteDemand) return notify("Seu perfil não pode excluir demandas.", "error");
    if (!window.confirm(`Excluir a demanda "${task.title}"?`)) return;
    const files = attachments.filter((file) => file.demandId === task.id).map((file) => file.filePath);
    const { error } = await supabase.from("demands").delete().eq("id", task.id);
    if (error) return notify("Erro ao excluir demanda.", "error");
    if (files.length) await fileStore.from(DEMAND_BUCKET).remove(files);
    await addAudit("Demanda excluída", `Excluiu a demanda: ${task.title}.`);
    notify("Demanda excluída.");
    reload();
  }

  async function toggleChecklistItem(task: Task, index: number) {
    const done = task.done.map((value, i) => (i === index ? !value : value));
    const allDone = done.every(Boolean);
    const status = allDone ? "Concluída" : task.storedStatus === "Concluída" ? "A fazer" : task.storedStatus;
    // Atualização otimista: o checkbox responde na hora.
    setTaskRows((rows) => rows.map((row) => (row.id === task.id ? { ...row, done, status } : row)));
    const { error } = await supabase.from("demands").update({ done, status }).eq("id", task.id);
    if (error) { notify("Erro ao alterar checklist.", "error"); reload(); return; }
    if (allDone) notify("Checklist completo: demanda concluída.");
    await addAudit("Checklist alterado", `Alterou o checklist de: ${task.title}.`);
  }

  async function postponeTask(task: Task, newDate: string) {
    const { error } = await supabase.from("demands").update({
      overdue_date: newDate, internal_deadline: newDate,
      status: task.storedStatus === "Atrasada" || task.storedStatus === "Risco de prazo" ? "A fazer" : task.storedStatus,
    }).eq("id", task.id);
    if (error) return notify("Erro ao postergar demanda.", "error");
    await addAudit("Demanda postergada", `Postergou ${task.title} para ${newDate}.`);
    notify("Prazo postergado.");
    reload();
  }

  async function duplicateTask(task: Task) {
    const { error } = await supabase.from("demands").insert({
      title: `${task.title} (cópia)`, type: task.type, status: "A fazer", priority: task.priority,
      responsible_id: task.responsibleId || null, manager_id: currentUser?.id || null, date: task.date,
      official_deadline: task.officialDeadline, internal_deadline: task.internalDeadline, overdue_date: task.overdueDate,
      workflow_id: task.workflowId || null, checklist: task.checklist, done: task.checklist.map(() => false), notes: task.notes,
    });
    if (error) return notify("Erro ao duplicar demanda.", "error");
    await addAudit("Demanda duplicada", `Duplicou a demanda: ${task.title}.`);
    notify("Demanda duplicada.");
    reload();
  }

  async function setTaskWorkflow(task: Task, workflow: Workflow) {
    const last = workflows[workflows.length - 1];
    const values: any = { workflow_id: workflow.id };
    if (last && workflow.id === last.id) { values.status = "Concluída"; values.done = task.checklist.map(() => true); }
    else if (task.storedStatus === "Concluída") values.status = "A fazer";
    const { error } = await supabase.from("demands").update(values).eq("id", task.id);
    if (error) return notify("Erro ao alterar etapa.", "error");
    await addAudit("Etapa da demanda atualizada", `Moveu ${task.title} para ${workflow.name}.`);
    notify(values.status === "Concluída" ? "Última etapa: demanda concluída." : "Etapa atualizada.");
    reload();
  }

  // ---------- Anexos ----------
  /** Abre o anexo com link temporário (o espaço de arquivos das demandas é privado). */
  async function openAttachment(file: Attachment) {
    const popup = window.open("", "_blank");
    const { data, error } = await fileStore.from(DEMAND_BUCKET).createSignedUrl(file.filePath, 300);
    if (error || !data?.signedUrl) {
      popup?.close();
      notify("Não foi possível abrir o anexo.", "error");
      return;
    }
    if (popup) popup.location.href = data.signedUrl;
    else window.location.href = data.signedUrl;
    addAudit("Anexo aberto", `Abriu o anexo ${file.fileName}.`);
  }

  async function uploadDemandFile(task: { id: string; title: string }, file: File, silent = false) {
    if (!file) return false;
    const path = `${task.id}/${Date.now()}-${safeFileName(file.name)}`;
    const upload = await uploadWithRetry(DEMAND_BUCKET, path, file);
    if (upload.error) { notify(`Erro ao subir ${file.name}: ${storageErrorText(upload.error)}`, "error"); return false; }
    const { error } = await supabase.from("demand_attachments").insert({
      demand_id: task.id, file_name: file.name, file_path: path, file_size: file.size, mime_type: file.type, uploaded_by: currentUser?.id || null,
    });
    if (error) { notify("Arquivo enviado, mas houve erro ao registrar o anexo.", "error"); return false; }
    await addAudit("Arquivo anexado", `Anexou ${file.name} na demanda: ${task.title}.`);
    if (!silent) notify("Arquivo anexado.");
    reload();
    return true;
  }

  async function deleteAttachment(file: Attachment) {
    if (!window.confirm(`Remover o anexo ${file.fileName}?`)) return;
    await fileStore.from(DEMAND_BUCKET).remove([file.filePath]);
    const { error } = await supabase.from("demand_attachments").delete().eq("id", file.id);
    if (error) return notify("Erro ao remover anexo.", "error");
    await addAudit("Anexo removido", `Removeu o anexo ${file.fileName}.`);
    notify("Anexo removido.");
    reload();
  }

  // ---------- Workflow ----------
  async function addWorkflow(name: string) {
    if (!permissions.manageWorkflow) { notify("Seu perfil não pode criar etapas.", "error"); return false; }
    const clean = name.trim();
    if (!clean) { notify("Informe o nome da etapa.", "error"); return false; }
    if (workflows.some((w) => w.name.toLowerCase() === clean.toLowerCase())) { notify("Essa etapa já existe.", "error"); return false; }
    const position = Math.max(0, ...workflows.map((w) => w.position)) + 1;
    const { error } = await supabase.from("workflows").insert({ name: clean, position });
    if (error) { notify("Erro ao criar etapa.", "error"); return false; }
    await addAudit("Workflow criado", `Criou a etapa: ${clean}.`);
    notify("Etapa criada.");
    reload();
    return true;
  }

  async function deleteWorkflow(workflow: Workflow) {
    if (!permissions.deleteWorkflow) return notify("Seu perfil não pode excluir etapas.", "error");
    if (tasks.some((task) => task.workflowId === workflow.id)) return notify("Etapa em uso por demandas.", "error");
    if (!window.confirm(`Excluir a etapa ${workflow.name}?`)) return;
    const { error } = await supabase.from("workflows").delete().eq("id", workflow.id);
    if (error) return notify("Erro ao excluir etapa.", "error");
    await addAudit("Workflow excluído", `Excluiu a etapa: ${workflow.name}.`);
    notify("Etapa excluída.");
    reload();
  }

  async function moveWorkflow(workflow: Workflow, direction: -1 | 1) {
    const index = workflows.findIndex((w) => w.id === workflow.id);
    const other = workflows[index + direction];
    if (!other) return;
    const a = await supabase.from("workflows").update({ position: other.position }).eq("id", workflow.id);
    const b = await supabase.from("workflows").update({ position: workflow.position }).eq("id", other.id);
    if (a.error || b.error) return notify("Erro ao reordenar etapas.", "error");
    reload();
  }

  // ---------- Banco de alvos ----------
  function getIntelFileUrl(path: string) {
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return signedUrls[path] || "";
  }
  /** Versão leve da foto, para cards e listas; sem miniatura ainda, a original. */
  const getThumbUrl = (path: string) => signedUrls[thumbPath(path)] || getIntelFileUrl(path);
  const hasThumb = (path: string) => Boolean(signedUrls[thumbPath(path)]);


  async function addAuthorCategory(category: { name: string; description: string }) {
    const name = category.name?.trim();
    if (!name) { notify("Informe o nome da pasta.", "error"); return null; }
    const { data, error } = await supabase.from("author_folders").insert({ name, description: category.description || "", created_by: currentUser?.id || null }).select("*").single();
    if (error) { notify("Erro ao criar pasta (o nome pode já existir).", "error"); return null; }
    await addAudit("Pasta criminal criada", `Criou a pasta: ${name}.`);
    notify("Pasta criada.");
    reload();
    return normalizeAuthorCategory(data);
  }

  async function updateAuthorCategory(id: string, category: { name: string; description?: string }) {
    const name = category.name?.trim();
    if (!name) { notify("Informe o nome da pasta.", "error"); return false; }
    const old = authorCategories.find((f) => f.id === id);
    const { error } = await supabase.from("author_folders").update({ name, description: category.description ?? old?.description ?? "" }).eq("id", id);
    if (error) { notify("Erro ao renomear (já existe pasta com esse nome?).", "error"); return false; }
    await addAudit("Pasta criminal renomeada", `"${old?.name || ""}" passou a se chamar "${name}".`);
    notify("Pasta atualizada.");
    reload();
    return true;
  }

  /** Move um ou vários alvos para outra pasta (null = sem pasta). */
  async function moveAuthors(ids: string[], folderId: string | null) {
    if (!ids.length) return false;
    const { error } = await supabase.from("crime_authors").update({ folder_id: folderId }).in("id", ids);
    if (error) { notify("Erro ao mover os alvos.", "error"); return false; }
    setAuthors((list) => list.map((a) => (ids.includes(a.id) ? { ...a, categoryId: folderId || "" } : a)));
    const folder = authorCategories.find((f) => f.id === folderId)?.name || "Sem pasta";
    const names = authors.filter((a) => ids.includes(a.id)).map((a) => a.name);
    await addAudit("Alvos movidos", `Moveu ${ids.length} alvo(s) para "${folder}": ${names.slice(0, 10).join(", ")}${names.length > 10 ? "…" : ""}.`);
    notify(`${ids.length} alvo(s) movido(s) para ${folder}.`);
    reload();
    return true;
  }

  async function deleteAuthorCategory(id: string) {
    if (authors.some((author) => author.categoryId === id)) return notify("A pasta possui cards e não pode ser excluída.", "error");
    if (!window.confirm("Excluir esta pasta vazia?")) return;
    const { error } = await supabase.from("author_folders").delete().eq("id", id);
    if (error) return notify("Erro ao excluir pasta.", "error");
    await addAudit("Pasta criminal excluída", "Excluiu uma pasta vazia do Banco de Alvos.");
    notify("Pasta excluída.");
    reload();
  }

  function authorPayload(form: any) {
    return {
      name: form.name.trim(), alias: form.alias, mother_name: form.motherName, father_name: form.fatherName || null, birth_date: form.birthDate || null, document: form.document,
      address: form.address, neighborhood: form.neighborhood, city: form.city, crimes: form.crimes, folder_id: form.categoryId || null,
      status: form.status, risk_level: form.riskLevel, notes: form.notes,
      // Residência no mapa: só grava quando o formulário traz o campo (não apaga ao editar por outra tela).
      ...("homeLat" in form ? { home_lat: form.homeLat ?? null, home_lng: form.homeLng ?? null } : {}),
      ...(form.extra && typeof form.extra === "object" ? { extra: Object.fromEntries(Object.entries(form.extra).filter(([, v]) => String(v || "").trim())) } : {}),
    };
  }

  async function addAuthor(form: any, options: { silent?: boolean } = {}) {
    if (!form?.name?.trim()) { notify("Informe o nome do alvo.", "error"); return null; }
    const { data, error } = await supabase.from("crime_authors").insert({ ...authorPayload(form), created_by: currentUser?.id || null }).select("*").single();
    if (error) { notify("Erro ao criar card do alvo.", "error"); return null; }
    await addAudit("Alvo cadastrado", `Criou o card de: ${form.name}.`);
    if (!options.silent) notify("Card do alvo criado.");
    reload();
    return normalizeAuthor(data);
  }

  async function updateAuthor(id: string, form: any, options: { silent?: boolean } = {}) {
    if (!form?.name?.trim()) { notify("Informe o nome do alvo.", "error"); return false; }
    const { error } = await supabase.from("crime_authors").update(authorPayload(form)).eq("id", id);
    if (error) { notify("Erro ao atualizar card.", "error"); return false; }
    await addAudit("Alvo atualizado", `Atualizou dados de: ${form.name}.`);
    if (!options.silent) notify("Card atualizado.");
    reload();
    return true;
  }

  /** Local e dados do fato de um BO anexado ao card (mapa e linha do tempo). */
  async function setReportGeo(reportId: string, geo: ReportGeo, silent = false) {
    const row = reportGeoRow(geo);
    const { error } = await supabase.from("author_reports").update(row).eq("id", reportId);
    if (error) { notify("Erro ao gravar o local do BO.", "error"); return false; }
    setAuthorReports((list) => list.map((r) => (r.id === reportId ? normalizeAuthorFile({ ...toRowFile(r), ...row }) : r)));
    if (!silent) notify(geo.lat === null ? "Local removido do mapa." : "Local gravado no mapa.");
    return true;
  }

  /** Residência do alvo no mapa (null apaga). */
  async function setAuthorHome(author: Author, point: { lat: number; lng: number } | null) {
    const { error } = await supabase.from("crime_authors").update({ home_lat: point?.lat ?? null, home_lng: point?.lng ?? null }).eq("id", author.id);
    if (error) { notify("Erro ao gravar a residência no mapa.", "error"); return false; }
    setAuthors((list) => list.map((a) => (a.id === author.id ? { ...a, homeLat: point?.lat ?? null, homeLng: point?.lng ?? null } : a)));
    await addAudit("Residência marcada no mapa", `${point ? "Marcou" : "Removeu"} a residência de ${author.name}.`);
    notify(point ? "Residência gravada no mapa." : "Residência removida do mapa.");
    return true;
  }

  /** Une cadastros repetidos: o principal recebe os dados escolhidos, fotos, relatórios e vínculos; os demais são apagados. */
  async function mergeAuthors(keepId: string, removeIds: string[], fields: Record<string, any>) {
    // Resultados judiciais acompanham o cadastro que fica (o mesmo processo nos dois: vale o do principal).
    const { data: outs } = await supabase.from("court_outcomes").select("id").in("author_id", removeIds);
    for (const o of outs || []) await supabase.from("court_outcomes").update({ author_id: keepId }).eq("id", (o as any).id);
    const { data: casos } = await supabase.from("court_cases").select("id").in("author_id", removeIds);
    for (const c of casos || []) await supabase.from("court_cases").update({ author_id: keepId }).eq("id", (c as any).id);
    const { data: result, error } = await supabase.rpc("merge_authors", { p_keep: keepId, p_remove: removeIds, p_fields: fields });
    if (error) { notify(`Não foi possível unir: ${error.message}`, "error"); return false; }
    notify(`${(result as any)?.removed ?? removeIds.length} cadastro(s) unido(s) ao principal.`);
    reload();
    return true;
  }

  async function deleteAuthor(author: Author) {
    if (!window.confirm(`Excluir o card de ${author.name} e seus anexos?`)) return false;
    const { error } = await supabase.from("crime_authors").delete().eq("id", author.id);
    if (error) { notify("Erro ao excluir card.", "error"); return false; }
    await addAudit("Alvo excluído", `Excluiu o card de: ${author.name}.`);
    notify("Card excluído.");
    reload();
    return true;
  }

  async function uploadAuthorFile(author: { id: string; name: string }, file: File | undefined | null, kind: "photo" | "report" = "report", options: { silent?: boolean; description?: string; noAudit?: boolean; geo?: ReportGeo; cover?: boolean; category?: string } = {}) {
    if (!file || !author?.id) return false;
    const table = kind === "photo" ? "author_photos" : "author_reports";
    const path = `${author.id}/${kind === "photo" ? "fotos" : "relatorios"}/${Date.now()}-${safeFileName(file.name)}`;
    const upload = await uploadWithRetry(INTEL_BUCKET, path, file);
    if (upload.error) { notify(`Erro ao subir ${file.name}: ${storageErrorText(upload.error)}`, "error"); return false; }
    // Foto nova enviada como capa: as outras deixam de ser capa antes.
    if (kind === "photo" && options.cover) await supabase.from("author_photos").update({ is_cover: false }).eq("author_id", author.id);
    const { data: saved, error } = await supabase.from(table).insert({
      author_id: author.id, file_name: file.name, file_path: path, file_size: file.size, mime_type: file.type, uploaded_by: currentUser?.id || null,
      description: options.description || null,
      ...(kind === "report" && options.geo ? reportGeoRow(options.geo) : {}),
      ...(kind === "photo" && options.cover ? { is_cover: true } : {}),
      ...(kind === "photo" && options.category && options.category !== "perfil" ? { category: options.category } : {}),
    }).select("id").single();
    if (error) { notify("Arquivo enviado, mas houve erro ao registrar no banco.", "error"); return false; }
    // Busca facial: lê o rosto já agora, em segundo plano (se o modelo está no aparelho).
    if (kind === "photo" && saved?.id && (file.type || "image/").startsWith("image/"))
      import("../lib/faceAutoIndex").then((m) => m.queueFaceIndex({ photoId: saved.id, authorId: author.id, blob: file, userId: currentUser?.id })).catch(() => undefined);
    if (kind === "photo" && wantsThumb({ filePath: path, fileSize: file.size, mimeType: fileContentType(file) })) makeThumb(path, file);
    if (!options.noAudit) await addAudit(kind === "photo" ? "Foto anexada" : "Relatório anexado", `Anexou ${file.name} no card: ${author.name}.`);
    if (!options.silent) notify(kind === "photo" ? "Foto anexada." : "Relatório anexado.");
    reload();
    return true;
  }

  /** Remove um relatório/BO do card (arquivo privado + registro). */
  async function deleteAuthorReport(report: AuthorFile, options: { silent?: boolean } = {}) {
    const { error } = await supabase.from("author_reports").delete().eq("id", report.id);
    if (error) { notify("Erro ao excluir o arquivo.", "error"); return false; }
    await fileStore.from(INTEL_BUCKET).remove([report.filePath]);
    setAuthorReports((list) => list.filter((r) => r.id !== report.id));
    const author = authors.find((a) => a.id === report.authorId);
    await addAudit("Arquivo do alvo excluído", `Excluiu ${report.fileName} do card de ${author?.name || "alvo"}.`);
    if (!options.silent) notify("Arquivo excluído.");
    return true;
  }

  /** Define a foto de capa do card (a que aparece nos cards, ficha, organograma e relatórios). */
  async function setCoverPhoto(photo: AuthorFile) {
    const off = await supabase.from("author_photos").update({ is_cover: false }).eq("author_id", photo.authorId);
    const on = await supabase.from("author_photos").update({ is_cover: true }).eq("id", photo.id);
    if (off.error || on.error) { notify("Erro ao definir a capa (rode o script 08_foto_capa.sql).", "error"); return false; }
    // Reordena na hora: a capa vira a primeira foto do alvo.
    setAuthorPhotos((list) => [photo, ...list.filter((p) => p.id !== photo.id)]);
    const author = authors.find((a) => a.id === photo.authorId);
    await addAudit("Foto de capa alterada", `Definiu ${photo.fileName} como capa de ${author?.name || "alvo"}.`);
    notify("Foto de capa atualizada.");
    return true;
  }

  /** Remove uma foto do card (arquivo privado + registro). */
  async function deleteAuthorPhoto(photo: AuthorFile, options: { silent?: boolean } = {}) {
    const { error } = await supabase.from("author_photos").delete().eq("id", photo.id);
    if (error) { notify("Erro ao remover a foto.", "error"); return false; }
    await fileStore.from(INTEL_BUCKET).remove(wantsThumb(photo) ? [photo.filePath, thumbPath(photo.filePath)] : [photo.filePath]);
    if (!options.silent) notify("Foto removida.");
    reload();
    return true;
  }

  async function importTrelloBoard(board: any) {
    if (!board?.lists || !board?.cards) { notify("JSON do Trello inválido.", "error"); return null; }
    const folderName = String(board.name || "Importado do Trello").trim();
    let folderId: string | null = null;
    const existing = await supabase.from("author_folders").select("*").eq("name", folderName).maybeSingle();
    if (existing.data?.id) folderId = existing.data.id;
    else {
      const created = await supabase.from("author_folders").insert({ name: folderName, description: "Importado do JSON do Trello", created_by: currentUser?.id || null }).select("*").single();
      if (created.error) { notify("Erro ao criar pasta de importação.", "error"); return null; }
      folderId = created.data.id;
    }

    const cardsByList: Record<string, any[]> = {};
    (board.cards || []).forEach((card: any) => {
      if (card.closed) return;
      (cardsByList[card.idList] ||= []).push(card);
    });

    let importedAuthors = 0;
    let importedFiles = 0;
    for (const list of board.lists || []) {
      if (list.closed) continue;
      const cards = cardsByList[list.id] || [];
      const parsed = parseTrelloAuthor(list.name, cards);
      if (!parsed.name || parsed.name === "Autor sem nome") continue;
      const found = await supabase.from("crime_authors").select("*").eq("name", parsed.name).eq("folder_id", folderId).maybeSingle();
      let row = found.data;
      if (!row?.id) {
        const created = await supabase.from("crime_authors").insert({
          name: parsed.name, alias: parsed.alias, document: parsed.document, crimes: parsed.crimes || folderName, folder_id: folderId,
          status: parsed.status, risk_level: parsed.riskLevel, notes: parsed.notes, created_by: currentUser?.id || null,
        }).select("*").single();
        if (created.error) continue;
        row = created.data;
        importedAuthors += 1;
      } else if (parsed.notes && !(row.notes || "").includes(parsed.notes)) {
        await supabase.from("crime_authors").update({
          alias: row.alias || parsed.alias, document: row.document || parsed.document, crimes: row.crimes || parsed.crimes,
          notes: [row.notes, parsed.notes].filter(Boolean).join("\n\n"),
        }).eq("id", row.id);
      }
      const files = cards.flatMap((card) => (card.attachments || []).map((attachment: any) => ({ ...attachment, cardName: card.name })));
      for (const attachment of files) {
        const url = trelloAttachmentUrl(attachment);
        if (!url) continue;
        const table = isImageAttachment(attachment) ? "author_photos" : "author_reports";
        const exists = await supabase.from(table).select("id").eq("author_id", row.id).eq("file_path", url).maybeSingle();
        if (exists.data?.id) continue;
        const inserted = await supabase.from(table).insert({
          author_id: row.id, file_name: attachment.name || attachment.cardName || "Anexo Trello", file_path: url,
          file_size: attachment.bytes || 0, mime_type: attachment.mimeType || (isImageAttachment(attachment) ? "image/*" : ""),
          description: "Importado do Trello", uploaded_by: currentUser?.id || null,
        });
        if (!inserted.error) importedFiles += 1;
      }
    }
    await addAudit("Importação Trello", `Importou ${importedAuthors} alvo(s) e ${importedFiles} anexo(s) do quadro ${folderName}.`);
    notify(`Importação concluída: ${importedAuthors} alvo(s) e ${importedFiles} anexo(s).`);
    reload();
    return folderId;
  }

  return {
    // estado
    currentUser, checkingSession, loading, today, users, workflows, tasks, attachments, authorCategories, authors, authorPhotos, authorReports, permissions, accessReady, canView,
    // sessão
    login, logout, reload, changeOwnPassword, fetchAuditLogs, addAudit,
    security, totpBegin, totpConfirm, mySessions, endOtherSessions, adminEndSessions, adminResetTotp,
    // usuários
    addUser, updateUser, deleteUser, toggleUserStatus, resetUserPassword, setUserTabs, setUserReadOnly,
    // demandas
    createTasks, updateTask, setTaskStatus, deleteTask, toggleChecklistItem, postponeTask, duplicateTask, setTaskWorkflow,
    openAttachment, uploadDemandFile, deleteAttachment,
    // workflow
    addWorkflow, deleteWorkflow, moveWorkflow,
    // alvos
    getIntelFileUrl, getThumbUrl, hasThumb, addAuthorCategory, updateAuthorCategory, moveAuthors, deleteAuthorCategory, addAuthor, updateAuthor, deleteAuthor, setAuthorHome, setReportGeo, mergeAuthors, uploadAuthorFile, deleteAuthorPhoto, deleteAuthorReport, setCoverPhoto, importTrelloBoard,
  };
}

export type AppData = ReturnType<typeof useAppData>;
