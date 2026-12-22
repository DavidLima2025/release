import { useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, GitBranch, ListChecks, Plus, Search, Trash2, User, X } from "lucide-react";
import { Button } from "../components/ui/button";
import { Card, CardContent, Collapsible, EmptyState } from "../components/ui/card";
import { Input, Select } from "../components/ui/input";
import { STATUS_COLOR, StatusBadge, PriorityBadge } from "../components/ui/badge";
import { PRIORITIES, Task, checklistProgress, isOpen, matchesText } from "../lib/domain";
import { formatBR, parseISODate } from "../lib/dates";
import type { AppData } from "../hooks/useAppData";

const DAY = 86400000;

export function WorkflowView({ data, onEdit }: { data: AppData; onEdit: (task: Task) => void }) {
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [responsible, setResponsible] = useState("");
  const [priority, setPriority] = useState("");
  const [onlyMine, setOnlyMine] = useState(false);
  const [dragTask, setDragTask] = useState<string>("");
  const [dropCol, setDropCol] = useState<string>("");
  const { workflows, permissions, currentUser } = data;

  const today0 = parseISODate(data.today).getTime();
  const slaDays = (d: string) => (d ? Math.round((parseISODate(d).getTime() - today0) / DAY) : null);
  const isLate = (t: Task) => t.status === "Atrasada" || (slaDays(t.overdueDate) ?? 99) < 0;

  const openTasks = data.tasks.filter(isOpen);
  const filtered = useMemo(() => openTasks.filter((t) =>
    (!responsible || t.responsibleId === responsible) &&
    (!onlyMine || t.responsibleId === currentUser?.id) &&
    (!priority || t.priority === priority) &&
    matchesText([t.title, t.type, t.responsible, t.manager, t.workflow, t.notes], query)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.tasks, responsible, onlyMine, priority, query]);

  const unassigned = filtered.filter((t) => !workflows.some((w) => w.id === t.workflowId));
  const hasFilters = query || responsible || priority || onlyMine;
  const clear = () => { setQuery(""); setResponsible(""); setPriority(""); setOnlyMine(false); };

  const move = (task: Task, delta: number) => {
    const index = workflows.findIndex((w) => w.id === task.workflowId);
    const target = workflows[Math.min(workflows.length - 1, Math.max(0, index + delta))];
    if (target && target.id !== task.workflowId) data.setTaskWorkflow(task, target);
  };
  const dropOnStage = (wfId: string) => {
    setDropCol("");
    const task = data.tasks.find((t) => t.id === dragTask);
    const wf = workflows.find((w) => w.id === wfId);
    if (task && wf && task.workflowId !== wfId) data.setTaskWorkflow(task, wf);
    setDragTask("");
  };

  const kpi = (label: string, value: number, tone?: string) => (
    <div className="pm-panel p-3">
      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-pm-muted">{label}</p>
      <p className="mt-1 font-display text-3xl font-bold leading-none" style={tone ? { color: tone } : undefined}>{value}</p>
    </div>
  );

  const taskCard = (task: Task) => {
    const sd = slaDays(task.overdueDate);
    const prog = task.checklist.length ? checklistProgress(task) : null;
    const age = Math.max(0, Math.round((today0 - parseISODate(task.date).getTime()) / DAY));
    return (
      <div key={task.id} draggable
        onDragStart={(e) => { setDragTask(task.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", task.id); }}
        onDragEnd={() => { setDragTask(""); setDropCol(""); }}
        className={`group rounded-sm border border-pm-line bg-white p-2.5 shadow-sm transition ${dragTask === task.id ? "opacity-50" : "hover:border-pm-gold"}`}>
        <div className="flex items-start gap-2">
          <span className="mt-0.5 h-full w-1 shrink-0 self-stretch rounded-full" style={{ background: STATUS_COLOR[task.status] }} />
          <button type="button" onClick={() => onEdit(task)} className="block min-w-0 flex-1 text-left text-sm font-bold leading-snug hover:text-pm-gold-dark">{task.title}</button>
          <PriorityBadge priority={task.priority} />
        </div>
        <p className="mt-1.5 flex items-center gap-1.5 truncate text-[11px] text-pm-muted"><User className="h-3 w-3 shrink-0" />{task.responsible || "Sem responsável"}</p>
        {prog !== null && (
          <div className="mt-2">
            <div className="mb-0.5 flex justify-between text-[10px] text-pm-muted"><span>Checklist</span><span>{prog}%</span></div>
            <div className="h-1.5 overflow-hidden rounded-full bg-pm-sand"><div className="h-full rounded-full bg-pm-gold" style={{ width: `${prog}%` }} /></div>
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusBadge status={task.status} />
          {sd !== null && (
            sd < 0 ? <span className="rounded-sm bg-status-late/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-status-late">Atrasada {-sd}d</span>
              : sd <= 2 ? <span className="rounded-sm bg-status-risk/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#8a6200]">Prazo {sd === 0 ? "hoje" : `em ${sd}d`}</span>
                : <span className="text-[10px] font-semibold uppercase text-pm-muted">Prazo {formatBR(task.overdueDate).slice(0, 5)}</span>
          )}
          <span className="ml-auto text-[10px] text-pm-muted">aberta há {age}d</span>
        </div>
        <div className="mt-2 flex items-center justify-end gap-1 border-t border-pm-line pt-1.5">
          <span className="mr-auto text-[10px] font-semibold uppercase tracking-wide text-pm-muted">Mover</span>
          <Button size="icon" variant="ghost" className="!h-7 !w-7" title="Etapa anterior" disabled={!task.workflowId || workflows.findIndex((w) => w.id === task.workflowId) <= 0} onClick={() => move(task, -1)}><ChevronLeft /></Button>
          <Button size="icon" variant="ghost" className="!h-7 !w-7" title="Próxima etapa" onClick={() => (task.workflowId ? move(task, 1) : data.setTaskWorkflow(task, workflows[0]))}><ChevronRight /></Button>
        </div>
      </div>
    );
  };

  const column = (id: string, title: string, stepNumber: number | string, list: Task[], droppable: boolean) => {
    const late = list.filter(isLate).length;
    return (
      <div key={id || "none"}
        onDragOver={(e) => { if (droppable && dragTask) { e.preventDefault(); setDropCol(id); } }}
        onDragLeave={() => setDropCol((c) => (c === id ? "" : c))}
        onDrop={(e) => { if (droppable) { e.preventDefault(); dropOnStage(id); } }}
        className={`flex w-[82vw] max-w-[288px] shrink-0 snap-start flex-col rounded-sm border bg-pm-cream/70 transition ${dropCol === id && droppable ? "border-pm-gold ring-2 ring-pm-gold" : "border-pm-line"}`}>
        <div className="flex items-center gap-2 border-b border-pm-line bg-pm-black px-3 py-2 text-white">
          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-sm bg-pm-gold text-xs font-bold text-pm-black">{stepNumber}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-bold uppercase tracking-wide">{title}</span>
          <span className="shrink-0 rounded-sm bg-white/15 px-1.5 text-xs font-bold text-pm-gold-light">{list.length}</span>
        </div>
        {late > 0 && <div className="flex items-center gap-1.5 border-b border-pm-line bg-status-late/10 px-3 py-1 text-[11px] font-bold text-status-late"><AlertTriangle className="h-3 w-3" />{late} atrasada{late > 1 ? "s" : ""}</div>}
        <div className="flex max-h-[560px] min-h-24 flex-col gap-2 overflow-y-auto p-2">
          {list.length === 0 && <p className="px-2 py-6 text-center text-xs text-pm-muted">{droppable ? "Arraste uma demanda para cá" : "Vazio"}</p>}
          {list.map(taskCard)}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {kpi("Em aberto no fluxo", filtered.length)}
        {kpi("Atrasadas", filtered.filter(isLate).length, "#B3261E")}
        {kpi("Sem etapa", unassigned.length, unassigned.length ? "#C28A12" : undefined)}
        {kpi("Etapas", workflows.length)}
      </div>

      <Card>
        <CardContent className="!p-3">
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-[minmax(200px,2fr)_repeat(2,minmax(0,1fr))_auto]">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-pm-muted" /><Input className="pl-9" placeholder="Pesquisar demanda…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
            <Select value={responsible} onChange={(e) => setResponsible(e.target.value)}><option value="">Todos os responsáveis</option>{data.users.map((u) => <option key={u.id} value={u.id}>{u.warName || u.name}</option>)}</Select>
            <Select value={priority} onChange={(e) => setPriority(e.target.value)}><option value="">Todas as prioridades</option>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</Select>
            <label className="inline-flex cursor-pointer items-center gap-2 px-1 text-sm font-semibold text-pm-ink"><input type="checkbox" className="h-4 w-4 accent-pm-gold-dark" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} />Só as minhas</label>
          </div>
          {hasFilters && <div className="mt-2"><Button size="sm" variant="ghost" onClick={clear}><X />Limpar filtros</Button></div>}
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <h2 className="pm-heading flex items-center gap-2 text-lg"><GitBranch className="h-5 w-5 text-pm-gold-dark" />Quadro do processo</h2>
              <p className="mt-1 text-sm text-pm-muted">Use as setas para mover a demanda de etapa (no computador, também dá para arrastar). Ao chegar na última etapa, ela é concluída automaticamente.</p>
            </div>
          </div>
          {workflows.length === 0 ? (
            <EmptyState icon={GitBranch} title="Nenhuma etapa cadastrada">Crie as etapas abaixo (ex.: Triagem, Coleta, Análise, Difusão).</EmptyState>
          ) : filtered.length === 0 ? (
            <EmptyState icon={ListChecks} title="Nenhuma demanda em aberto">{hasFilters ? "Nenhuma demanda bate com os filtros." : "Quando houver demandas em aberto, elas aparecem aqui por etapa."}</EmptyState>
          ) : (
            <div className="-mx-1 flex snap-x snap-proximity gap-3 overflow-x-auto px-1 pb-2">
              {unassigned.length > 0 && column("", "Sem etapa", "–", unassigned, false)}
              {workflows.map((w, i) => column(w.id, w.name, i + 1, filtered.filter((t) => t.workflowId === w.id), true))}
            </div>
          )}
        </CardContent>
      </Card>

      <Collapsible icon={GitBranch} title="Etapas do workflow" subtitle="A ordem define o caminho das demandas. Novas entram na primeira etapa; a última conclui." defaultOpen={workflows.length === 0}>
        {permissions.manageWorkflow && (
          <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) data.addWorkflow(name).then((ok) => ok && setName("")); }}>
            <Input placeholder="Nova etapa. Ex.: Monitoramento" value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" variant="primary"><Plus />Criar etapa</Button>
          </form>
        )}
        <ol className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {workflows.map((workflow, index) => {
            const inUse = data.tasks.filter((task) => task.workflowId === workflow.id).length;
            return (
              <li key={workflow.id} className="flex items-center gap-3 rounded-sm border border-pm-line bg-white px-3 py-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-sm bg-pm-black text-sm font-bold text-white">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold">{workflow.name}</p>
                  <p className="text-xs text-pm-muted">{inUse ? `${inUse} demanda(s)` : "Livre"}{index === workflows.length - 1 ? " · etapa final" : ""}</p>
                </div>
                {permissions.manageWorkflow && <>
                  <Button size="icon" variant="ghost" title="Subir" disabled={index === 0} onClick={() => data.moveWorkflow(workflow, -1)}><ArrowUp /></Button>
                  <Button size="icon" variant="ghost" title="Descer" disabled={index === workflows.length - 1} onClick={() => data.moveWorkflow(workflow, 1)}><ArrowDown /></Button>
                </>}
                {permissions.deleteWorkflow && !inUse && <Button size="icon" variant="ghost" title="Excluir" className="text-status-late" onClick={() => data.deleteWorkflow(workflow)}><Trash2 /></Button>}
              </li>
            );
          })}
        </ol>
      </Collapsible>
    </div>
  );
}
