import { Suspense, lazy, useCallback, useState } from "react";
import { FolderLock, Gavel, Loader2, Plus, ScanText } from "lucide-react";
import { supabaseConfigured } from "./supabase";
import { useAppData } from "./hooks/useAppData";
import { useInvestigations } from "./hooks/useInvestigations";
import { RolesProvider } from "./components/RoleTools";
import { Status, TAB_META, Task } from "./lib/domain";
import { formatBR, parseISODate, todayISO } from "./lib/dates";
import { ToastStack, useToasts } from "./components/Toast";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Button } from "./components/ui/button";
import { EmptyState } from "./components/ui/card";
import { NotificationBell } from "./components/NotificationBell";
import { useNotifications, type Notice } from "./hooks/useNotifications";
import { TaskFormModal } from "./components/TaskFormModal";
import { PostponeModal } from "./components/PostponeModal";
import { BoImportModal } from "./components/BoImportModal";
import { AudienciaModal } from "./components/AudienciaModal";
import { AudienciaBanner } from "./components/AudienciaPanel";
import { ChangePasswordModal, ForcePasswordChange } from "./components/PasswordForm";
import { ForceTwoFactor, SecurityModal } from "./components/SecurityViews";
import { Layout, View } from "./views/Layout";
import { LoginView } from "./views/LoginView";
import { SetupView } from "./views/SetupView";
import { PainelView } from "./views/PainelView";
import { TarefasView } from "./views/TarefasView";
import { WorkflowView } from "./views/WorkflowView";
import { DashboardView } from "./views/DashboardView";
import { UsersView } from "./views/UsersView";
import { TargetsView } from "./views/TargetsView";
import { AuditView } from "./views/AuditView";
import { TVPanel } from "./views/TVPanel";
import { InvestigationsView } from "./views/InvestigationsView";
import { InvestigationDetail } from "./views/InvestigationDetail";
import { IntakePublicView } from "./views/IntakePublicView";
import { OrganogramasView } from "./views/OrganogramasView";

const MapaView = lazy(() => import("./views/MapaView"));
const OsintView = lazy(() => import("./views/OsintView").then((m) => ({ default: m.OsintView })));
const FaceCompareView = lazy(() => import("./views/FaceCompareView").then((m) => ({ default: m.FaceCompareView })));

const TITLES: Record<View, [string, string]> = {
  painel: ["Painel operacional", "Calendário e demandas do dia"],
  tarefas: ["Demandas", "Todas as demandas com filtros e pesquisa"],
  workflow: ["Workflow", "Etapas das demandas"],
  investigacoes: ["Levantamentos de inteligência", "Linhas de levantamento de inteligência e dossiês"],
  rede: ["Rede de vínculos", "Organogramas dos levantamentos de inteligência: quem comanda, quem faz o quê e quem aparece em mais de uma"],
  osint: ["Osint", "Fontes abertas do Brasil para pesquisa (OSINT Brazuca)"],
  faces: ["Comparar faces", "Semelhança entre os rostos de duas fotos (auxílio à análise)"],
  mapa: ["Mapa criminal", "Fatos de todos os levantamentos de inteligência, com filtros e análises espaciais"],
  dashboard: ["Dashboard", "Indicadores de produtividade e prazos"],
  alvos: ["Banco de alvos", "Autores e suspeitos por modalidade"],
  usuarios: ["Usuários", "Cadastro e perfis de acesso"],
  auditoria: ["Auditoria", "Histórico de ações no sistema"],
};

/** Link de cadastro externo: /cadastro/<token> abre a página pública (sem login). */
const intakeToken = typeof window !== "undefined" ? window.location.pathname.match(/^\/cadastro\/([a-f0-9]{16,64})\/?$/i)?.[1] || "" : "";

export default function App() {
  if (!supabaseConfigured) return <SetupView />;
  if (intakeToken) return <IntakePublicView token={intakeToken} />;
  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const { toasts, notify } = useToasts();
  const data = useAppData(notify);
  const investigations = useInvestigations(data, notify);
  const notices = useNotifications(data.accessReady ? data.currentUser?.id : undefined, notify);
  const [openInvestigationId, setOpenInvestigationId] = useState("");
  const [newInvestigationOpen, setNewInvestigationOpen] = useState(false);

  const [view, setView] = useState<View>("painel");
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [monthDate, setMonthDate] = useState(() => parseISODate(todayISO()));
  const [statusFilter, setStatusFilter] = useState("Todas");
  const [taskForm, setTaskForm] = useState<{ open: boolean; task: Task | null; date: string }>({ open: false, task: null, date: todayISO() });
  const [postponing, setPostponing] = useState<Task | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [tvOpen, setTvOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [audienciaOpen, setAudienciaOpen] = useState(false);
  const [targetFocus, setTargetFocus] = useState("");

  const openCreate = useCallback((date: string) => setTaskForm({ open: true, task: null, date }), []);
  const openEdit = useCallback((task: Task) => setTaskForm({ open: true, task, date: task.date }), []);
  const closeForm = useCallback(() => setTaskForm((f) => ({ ...f, open: false })), []);
  const closeTv = useCallback(() => setTvOpen(false), []);

  const selectDate = (date: string) => {
    setSelectedDate(date);
    const d = parseISODate(date);
    if (d.getMonth() !== monthDate.getMonth() || d.getFullYear() !== monthDate.getFullYear()) setMonthDate(new Date(d.getFullYear(), d.getMonth(), 1));
  };

  const openStatus = (status: Status) => { setStatusFilter(status); setView("tarefas"); };

  if (data.checkingSession) return <div className="grid min-h-screen place-items-center bg-pm-black text-pm-gold-light"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  if (!data.currentUser) return <><LoginView onLogin={data.login} /><ToastStack toasts={toasts} /></>;
  if (data.currentUser.mustChangePassword) {
    return <><ForcePasswordChange name={data.currentUser.warName || data.currentUser.name} login={data.currentUser.login} onSubmit={data.changeOwnPassword} onLogout={() => data.logout()} /><ToastStack toasts={toasts} /></>;
  }
  if (data.security.mustSetup2fa) {
    return <><ForceTwoFactor name={data.currentUser.warName || data.currentUser.name} begin={data.totpBegin} confirm={data.totpConfirm} onLogout={() => data.logout()} /><ToastStack toasts={toasts} /></>;
  }

  // Garante que um perfil sem permissão não fique numa tela restrita.
  const allowed: Record<View, boolean> = {
    painel: data.canView("painel"), tarefas: data.canView("tarefas"), workflow: data.canView("workflow"), investigacoes: data.canView("investigacoes"), mapa: data.canView("mapa"), rede: data.canView("rede"), faces: data.canView("faces"), osint: data.canView("osint"), dashboard: data.canView("dashboard"), alvos: data.canView("alvos"),
    usuarios: data.canView("usuarios"), auditoria: data.canView("auditoria"),
  };
  // Sem acesso à tela pedida, abre a primeira aba liberada (na ordem do menu).
  const firstAllowed = TAB_META.map((t) => t.id as View).find((id) => allowed[id]);
  const current: View = allowed[view] ? view : firstAllowed || "painel";
  const canDemands = data.canView("tarefas");
  const [title, subtitle] = !data.accessReady ? ["Carregando…", ""] : firstAllowed ? TITLES[current] : ["Sem acesso", ""];
  const openInvestigation = current === "investigacoes" ? investigations.investigations.find((i) => i.id === openInvestigationId) : undefined;

  const headerActions = !data.permissions.edit ? undefined : canDemands && (current === "painel" || current === "tarefas") ? (
    <>
      <Button onClick={() => setImportOpen(true)}><ScanText />Importar BO</Button>
      <Button onClick={() => setAudienciaOpen(true)}><Gavel />Audiência</Button>
      <Button variant="primary" onClick={() => openCreate(selectedDate)}><Plus />Nova demanda</Button>
    </>
  ) : current === "investigacoes" && !openInvestigation ? (
    <Button variant="primary" onClick={() => setNewInvestigationOpen(true)}><FolderLock />Novo levantamento de inteligência</Button>
  ) : undefined;

  // Clicou no aviso: abre a demanda (ou a lista, para quem só lê) ou a tela de alvos, no cadastro externo.
  const openNotice = (n: Notice) => {
    setOpenInvestigationId("");
    if (n.kind === "externo") { setView("alvos"); return; }
    const task = data.tasks.find((t) => t.id === n.demandId);
    setStatusFilter(task ? task.status : "Todas"); setView("tarefas"); window.scrollTo({ top: 0 });
    if (!task) notify("Esta demanda não existe mais.", "info");
    else if (data.permissions.edit) openEdit(task);
  };
  const bell = (dark: boolean) => <NotificationBell api={notices} onOpen={openNotice} dark={dark} isAdmin={data.currentUser?.role === "Administrador"} />;

  const submitTask = async (values: any, file?: File | null) => {
    if (taskForm.task) return data.updateTask(taskForm.task.id, values);
    const created = await data.createTasks(values);
    if (!created) return false;
    if (file && created[0]) await data.uploadDemandFile(created[0], file);
    selectDate(values.date);
    return true;
  };

  return (
    <RolesProvider api={investigations} enabled={data.permissions.investigations}>
      <Layout view={current} setView={(next) => { setView(next); setOpenInvestigationId(""); }} data={data} onOpenTv={() => setTvOpen(true)} onImportBo={() => setImportOpen(true)}
        onChangePassword={() => setPasswordOpen(true)} onSecurity={() => setSecurityOpen(true)} title={openInvestigation ? "Dossiê" : title} subtitle={current === "painel" && subtitle ? `${subtitle} · hoje ${formatBR(data.today)}` : openInvestigation ? `${openInvestigation.code} · ${openInvestigation.classification}` : subtitle} actions={headerActions} bell={bell}>
        {!data.loading && canDemands && <AudienciaBanner tasks={data.tasks} today={data.today} onOpen={(date) => { selectDate(date); setView("painel"); setOpenInvestigationId(""); }} />}
        {data.loading || !data.accessReady ? (
          <div className="flex items-center gap-3 py-20 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando dados…</div>
        ) : !firstAllowed ? (
          <EmptyState icon={FolderLock} title="Nenhuma aba liberada">Peça ao administrador para liberar o seu acesso.</EmptyState>
        ) : (
          <ErrorBoundary resetKey={`${current}-${openInvestigationId}`}>
            {current === "painel" && (
              <PainelView data={data} selectedDate={selectedDate} setSelectedDate={selectDate} monthDate={monthDate} setMonthDate={setMonthDate}
                onCreate={openCreate} onEdit={openEdit} onPostpone={setPostponing} onImportBo={() => setImportOpen(true)} onOpenStatus={openStatus} />
            )}
            {current === "tarefas" && <TarefasView data={data} statusFilter={statusFilter} setStatusFilter={setStatusFilter} onEdit={openEdit} onPostpone={setPostponing} />}
            {current === "workflow" && <WorkflowView data={data} onEdit={openEdit} />}
            {current === "investigacoes" && (openInvestigation
              ? <InvestigationDetail key={openInvestigation.id} data={data} api={investigations} investigation={openInvestigation} onBack={() => setOpenInvestigationId("")} />
              : <InvestigationsView data={data} api={investigations} onOpen={(inv) => { setOpenInvestigationId(inv.id); window.scrollTo({ top: 0 }); }} createOpen={newInvestigationOpen} setCreateOpen={setNewInvestigationOpen} />)}
            {current === "mapa" && (
              <Suspense fallback={<div className="flex items-center gap-3 py-20 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando o mapa…</div>}>
                <MapaView data={data} api={investigations} notify={notify} />
              </Suspense>
            )}
            {current === "rede" && <OrganogramasView data={data} api={data.permissions.investigations ? investigations : undefined}
              onOpenInTargets={(id) => { setTargetFocus(id); setView("alvos"); }}
              onOpenInvestigation={(id) => { setView("investigacoes"); setOpenInvestigationId(id); window.scrollTo({ top: 0 }); }} />}
            {current === "osint" && <Suspense fallback={<div className="flex items-center gap-3 py-20 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando…</div>}><OsintView /></Suspense>}
            {current === "faces" && <Suspense fallback={<div className="flex items-center gap-3 py-20 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando…</div>}><FaceCompareView data={data} /></Suspense>}
            {current === "dashboard" && <DashboardView data={data} />}
            {current === "alvos" && <TargetsView focusId={targetFocus} onFocusDone={() => setTargetFocus("")} notify={notify} data={data} api={data.permissions.investigations ? investigations : undefined} onOpenInvestigation={(id) => { setView("investigacoes"); setOpenInvestigationId(id); window.scrollTo({ top: 0 }); }} />}
            {current === "usuarios" && <UsersView data={data} />}
            {current === "auditoria" && <AuditView data={data} />}
          </ErrorBoundary>
        )}
      </Layout>

      <TaskFormModal open={taskForm.open} task={taskForm.task} initialDate={taskForm.date} users={data.users} workflows={data.workflows}
        currentUserId={data.currentUser.id} onClose={closeForm} onSubmit={submitTask} />
      <PostponeModal task={postponing} today={data.today} onClose={() => setPostponing(null)} onConfirm={data.postponeTask} />
      <BoImportModal open={importOpen} selectedDate={selectedDate} data={data} onClose={() => setImportOpen(false)}
        onCreated={(date) => { notify("Demanda(s) criada(s) a partir do BO, com o PDF anexado."); if (date) { selectDate(date); setView("painel"); } }} />
      <AudienciaModal open={audienciaOpen} data={data} onClose={() => setAudienciaOpen(false)} onCreated={(date) => { notify("Audiência cadastrada. O lembrete aparece no topo nos dias anteriores."); selectDate(date); setView("painel"); }} />
      <ChangePasswordModal login={data.currentUser.login} open={passwordOpen} onClose={() => setPasswordOpen(false)} onSubmit={data.changeOwnPassword} />
      <SecurityModal open={securityOpen} onClose={() => setSecurityOpen(false)} security={data.security} mySessions={data.mySessions} endOtherSessions={data.endOtherSessions} begin={data.totpBegin} confirm={data.totpConfirm} />
      {tvOpen && canDemands && <TVPanel data={data} onClose={closeTv} />}
      <ToastStack toasts={toasts} />
    </RolesProvider>
  );
}
