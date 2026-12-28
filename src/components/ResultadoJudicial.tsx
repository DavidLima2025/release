import { useCallback, useEffect, useState } from "react";
import { Edit3, FileText, Gavel, Lock, LockOpen, Radio, Loader2, Plus, Trash2, TriangleAlert } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import { formatBR } from "../lib/dates";
import { CNJ } from "../lib/atos";
import { DEFINITIVO, DESFECHOS, ehProcesso, lerResultados, numeroDe, titulo, PRISAO_NOME, type EventoPrisao, type Definitivo, type Desfecho, type Resultado } from "../lib/resultados";
import { Button } from "./ui/button";
import { Input, Select } from "./ui/input";
import { Modal } from "./ui/modal";

export type Registro = { authorId: string; name: string; atual?: Resultado };

/** Corrigir o que o site leu, ou acrescentar um processo que não saiu no diário. */
export function ResultadoModal({ registro, onClose, onSaved, data }: { registro: Registro | null; onClose: () => void; onSaved: () => void; data: AppData }) {
  const [f, setF] = useState({ number: "", outcome: "" as Desfecho | "", final: "nao_sei" as Definitivo, crime: "", penalty: "", regime: "", prison: "", decided_on: "", court: "" });
  const [erro, setErro] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!registro) return;
    const a = registro.atual;
    setErro("");
    setF({ number: a?.process_number || "", outcome: a?.outcome || "", final: a?.final || "nao_sei", crime: a?.crime || "", penalty: a?.penalty || "", regime: a?.regime || "", prison: a?.prison || "", decided_on: a?.decided_on || "", court: a?.court || "" });
  }, [registro]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const comSentenca = f.outcome && f.outcome !== "andamento"; const cond = f.outcome === "condenado";

  async function salvar() {
    const number = f.number.match(CNJ)?.[0];
    if (!number) { setErro("Escreva o número completo do processo, como 0000000-00.0000.8.13.0000."); return; }
    if (!f.outcome) { setErro("Escolha o resultado."); return; }
    setBusy(true); setErro("");
    const row = { author_id: registro!.authorId, process_number: number, outcome: f.outcome, final: comSentenca ? f.final : "nao_sei", crime: f.crime.trim(), penalty: cond ? f.penalty.trim() : "", regime: cond ? f.regime : "", prison: f.prison.trim(), note: "", decided_on: f.decided_on || null, court: f.court.trim(), auto: false, hidden: false };
    const { error } = registro!.atual
      ? await supabase.from("court_outcomes").update(row).eq("id", registro!.atual.id)
      : await supabase.from("court_outcomes").upsert(row, { onConflict: "author_id,process_number" });
    setBusy(false);
    if (error) { setErro("Não foi possível salvar. Tente de novo."); return; }
    await data.addAudit("Resultado judicial", `Registrou "${DESFECHOS[f.outcome]}" no processo ${number} no card: ${registro!.name}.`);
    onSaved(); onClose();
  }
  return (
    <Modal open={Boolean(registro)} onClose={onClose} title={registro?.name || ""} eyebrow={registro?.atual ? "Editar processo" : "Adicionar processo"}
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button variant="gold" disabled={busy} onClick={salvar}>{busy && <Loader2 className="animate-spin" />}Salvar</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Resultado"><Select value={f.outcome} onChange={(e) => set({ outcome: e.target.value as Desfecho })}><option value="">Escolha</option>{Object.entries(DESFECHOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Campo>
          <Campo label="Crime"><Input value={f.crime} onChange={(e) => set({ crime: e.target.value })} placeholder="Receptação (art. 180 do CP)" /></Campo>
          {cond && <Campo label="Pena"><Input value={f.penalty} onChange={(e) => set({ penalty: e.target.value })} placeholder="1 ano e 4 meses de reclusão" /></Campo>}
          {cond && <Campo label="Regime"><Select value={f.regime} onChange={(e) => set({ regime: e.target.value })}><option value="">Não informado</option><option value="fechado">Fechado</option><option value="semiaberto">Semiaberto</option><option value="aberto">Aberto</option></Select></Campo>}
          <Campo label="Prisão"><Input value={f.prison} onChange={(e) => set({ prison: e.target.value })} placeholder="Prisão preventiva desde 10/05/2026" /></Campo>
          {comSentenca ? <Campo label="Transitou em julgado?"><Select value={f.final} onChange={(e) => set({ final: e.target.value as Definitivo })}>{Object.entries(DEFINITIVO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Campo> : null}
          <Campo label="Número do processo"><Input value={f.number} onChange={(e) => set({ number: e.target.value })} placeholder="0000000-00.0000.8.13.0000" /></Campo>
          <Campo label="Data da decisão"><Input type="date" value={f.decided_on} onChange={(e) => set({ decided_on: e.target.value })} /></Campo>
          <Campo label="Vara"><Input value={f.court} onChange={(e) => set({ court: e.target.value })} /></Campo>
        </div>
        {erro && <p role="alert" className="text-sm font-bold text-status-late">{erro}</p>}
      </div>
    </Modal>
  );
}
const Campo = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="block text-sm"><span className="mb-1 block font-bold">{label}</span>{children}</label>;

/** O resultado em poucas linhas: o que houve, por qual crime, prisão. Usado na ficha e na busca. */
export function LinhasResultado({ r }: { r: Pick<Resultado, "outcome" | "penalty" | "regime" | "crime" | "prison" | "note"> }) {
  const preso = /^(Preventiva|Prisão)/.test(r.prison); const Icon = preso ? Lock : /^Tornozeleira em/.test(r.prison) ? Radio : /^Descumpriu/.test(r.prison) ? TriangleAlert : LockOpen;
  return <>
    <p className="font-bold leading-snug [overflow-wrap:anywhere]">{titulo(r)}</p>
    {r.crime && <p className="text-sm [overflow-wrap:anywhere]">{r.crime}</p>}
    {r.prison && <p className={`mt-0.5 flex items-start gap-1.5 text-sm font-semibold ${preso ? "text-status-late" : ""}`}><Icon className="mt-0.5 h-4 w-4 shrink-0" />{r.prison}</p>}
    {r.note && <p className="mt-1 flex items-start gap-1.5 text-xs font-bold"><TriangleAlert className="h-4 w-4 shrink-0 text-pm-gold-dark" />{r.note}</p>}
  </>;
}

export type PrisaoLida = EventoPrisao & { publicado: string; processo?: string };
const ICONE = { preventiva: Lock, solto: LockOpen, tornozeleira: Radio, retirada: LockOpen, domiciliar: Lock, descumpriu: TriangleAlert };
/** Linha do tempo de prisão, soltura e medidas, da mais recente para a mais antiga. */
export function ListaPrisoes({ eventos }: { eventos: PrisaoLida[] }) {
  return (
    <div className="rounded-sm border border-pm-line bg-white">
      <p className="border-b border-pm-line px-3 py-2 text-sm font-bold">Prisão e soltura</p>
      <ul className="divide-y divide-pm-line">{eventos.slice(0, 8).map((e, i) => { const Icon = ICONE[e.tipo]; return (
        <li key={i} className="flex gap-3 px-3 py-2.5">
          <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${e.tipo === "preventiva" || e.tipo === "descumpriu" ? "text-status-late" : e.tipo === "solto" || e.tipo === "retirada" ? "text-status-done" : "text-pm-gold-dark"}`} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">{e.historico ? "Fato anterior: " : ""}{PRISAO_NOME[e.tipo]}{e.custodia ? ", na audiência de custódia" : ""}</p>
            <p className="text-xs text-pm-muted">{e.data ? `Data no texto: ${formatBR(e.data)}. ` : ""}{e.publicado ? `Publicado em ${formatBR(e.publicado)}.` : ""}{e.processo ? ` Processo ${e.processo}.` : ""}{e.perto ? "" : " O trecho não repete o nome do alvo."}</p>
            <p className="mt-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{e.trecho}</p>
          </div>
        </li>); })}</ul>
      <p className="border-t border-pm-line px-3 py-2 text-xs text-pm-muted">Mostra só o que o juiz decidiu; pedido, jurisprudência e fato de outro réu ficam de fora. Vale para a data da publicação: a situação de hoje pode ser outra: confira no BNMP e no sistema prisional.</p>
    </div>
  );
}

const PESO: Record<Desfecho, number> = { condenado: 0, andamento: 1, absolvido: 2, punibilidade: 3, rejeitada: 3, arquivado: 3 };
/** Bloco da ficha: o resumo de cada processo e, embaixo, o PDF dele. */
export function SituacaoJudicial({ author, data }: { author: { id: string; name: string }; data: AppData }) {
  const canEdit = data.permissions.edit;
  const [rs, setRs] = useState<Resultado[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [registro, setRegistro] = useState<Registro | null>(null);
  const load = useCallback(() => lerResultados(author.id).then((r) => { setRs(r); setFalhou(false); }).catch(() => setFalhou(true)), [author.id]);
  useEffect(() => { setRs(null); load(); }, [load]);
  const pdfs = data.authorReports.filter((r) => r.authorId === author.id && ehProcesso(r));
  const lista = [...(rs || [])].sort((a, b) => PESO[a.outcome] - PESO[b.outcome] || (b.decided_on || "").localeCompare(a.decided_on || ""));
  const usados = new Set(lista.map((r) => r.process_number));
  const outros = rs ? pdfs.filter((p) => !usados.has(numeroDe(p))) : [];
  async function apagar(r: Resultado) {
    if (!window.confirm(`Apagar o resumo do processo ${r.process_number}?\n\nO PDF continua na lista de processos.`)) return;
    const { error } = await supabase.from("court_outcomes").update({ hidden: true }).eq("id", r.id);
    if (error) { window.alert("Não foi possível apagar. Tente de novo."); return; }
    await data.addAudit("Resultado judicial", `Apagou o resultado do processo ${r.process_number} no card: ${author.name}.`); load();
  }
  const Pdf = ({ p, label }: { p: (typeof pdfs)[number]; label: string }) => <a href={data.getIntelFileUrl(p.filePath)} target="_blank" rel="noreferrer" className="pm-tap inline-flex min-h-9 items-center gap-1.5 rounded-sm border border-pm-line bg-white px-2.5 text-xs font-bold hover:border-pm-gold"><FileText className="h-4 w-4 shrink-0 text-pm-gold-dark" />{label}</a>;
  return (
    <div className="rounded-sm border border-pm-line bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="pm-label !mb-0 flex flex-1 items-center gap-1.5"><Gavel className="h-3.5 w-3.5 text-pm-gold-dark" />Situação judicial</p>
        {canEdit && <Button size="sm" onClick={() => setRegistro({ authorId: author.id, name: author.name })}><Plus />Adicionar</Button>}
      </div>
      {falhou ? <p className="text-sm">Não foi possível carregar. <button type="button" className="font-bold underline" onClick={load}>Tentar de novo</button></p>
        : !rs ? <p className="text-sm text-pm-muted">Carregando…</p>
        : <div className="space-y-2">
          {!lista.length && <p className="text-sm text-pm-muted">Nenhuma condenação, absolvição ou prisão nas decisões publicadas.</p>}
          {lista.map((r) => { const meus = pdfs.filter((p) => numeroDe(p) === r.process_number); return (
            <div key={r.id} className={`flex items-start gap-1 rounded-sm border p-3 ${r.outcome === "condenado" ? "border-pm-black" : "border-pm-line"}`}>
              <div className="min-w-0 flex-1">
                <LinhasResultado r={r} />
                <p className="mt-1 text-xs text-pm-muted [overflow-wrap:anywhere]">Processo {r.process_number}{r.court ? `, ${r.court}` : ""}{r.decided_on ? `, ${formatBR(r.decided_on)}` : ""}{r.final === "sim" ? ". Transitou em julgado" : ""}</p>
                {meus.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{meus.map((p) => <Pdf key={p.id} p={p} label={meus.length > 1 ? `PDF de ${formatBR(p.createdAt.slice(0, 10))}` : "PDF da decisão"} />)}</div>}
              </div>
              {canEdit && <button type="button" aria-label="Editar" title="Editar" onClick={() => setRegistro({ authorId: author.id, name: author.name, atual: r })} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-pm-line/40"><Edit3 className="h-4 w-4" /></button>}
              {canEdit && <button type="button" aria-label="Apagar" title="Apagar" onClick={() => apagar(r)} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-red-50 hover:text-status-late"><Trash2 className="h-4 w-4" /></button>}
            </div>); })}
          {outros.length > 0 && <details className="group rounded-sm border border-pm-line px-3 py-2">
            <summary className="cursor-pointer list-none text-sm font-bold"><span className="mr-1 inline-block transition group-open:rotate-90">▸</span>{outros.length === 1 ? "1 processo criminal sem decisão publicada" : `${outros.length} processos criminais sem decisão publicada`}</summary>
            <ul className="mt-2 divide-y divide-pm-line">{outros.map((p) => <li key={p.id} className="flex items-center gap-2 py-1.5">
              <a href={data.getIntelFileUrl(p.filePath)} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 items-center gap-2 text-sm hover:underline"><FileText className="h-4 w-4 shrink-0 text-pm-gold-dark" /><span className="min-w-0"><span className="block truncate">{numeroDe(p) || p.fileName}</span><span className="block truncate text-xs text-pm-muted">{(p.description || "").replace(/^Processo judicial:\s*/i, "")}</span></span></a>
              {canEdit && <button type="button" aria-label="Excluir PDF" title="Excluir" onClick={() => { if (window.confirm(`Excluir ${p.fileName} do card?`)) data.deleteAuthorReport(p); }} className="grid h-8 w-8 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-red-50 hover:text-status-late"><Trash2 className="h-4 w-4" /></button>}
            </li>)}</ul>
          </details>}
          {lista.some((r) => r.auto) && <p className="text-xs text-pm-muted">Lido das decisões publicadas no diário. Antes de usar em BO, confira no PDF.</p>}
        </div>}
      <ResultadoModal registro={registro} data={data} onClose={() => setRegistro(null)} onSaved={load} />
    </div>
  );
}
