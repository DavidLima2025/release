import { useCallback, useEffect, useState } from "react";
import { ClipboardCopy, Edit3, Gavel, Lock, LockOpen, Radio, Loader2, Plus, Trash2, TriangleAlert } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import { formatBR } from "../lib/dates";
import { CNJ } from "../lib/atos";
import { DEFINITIVO, DESFECHOS, lerResultados, resumo, textoParaBO, TIPO_NOME, PRISAO_NOME, prisoesEm, type EventoPrisao, type Definitivo, type Desfecho, type Indicio, type Resultado } from "../lib/resultados";
import { Button } from "./ui/button";
import { Input, Select } from "./ui/input";
import { Modal } from "./ui/modal";

export type Registro = { authorId: string; name: string; number: string; court: string; indicio?: Indicio | null; atual?: Resultado };

/** Registro do resultado de um processo. Nada é presumido: a sugestão vem do texto e a pessoa confere. */
export function ResultadoModal({ registro, onClose, onSaved, data }: { registro: Registro | null; onClose: () => void; onSaved: () => void; data: AppData }) {
  const [f, setF] = useState({ number: "", outcome: "" as Desfecho | "", final: "nao_sei" as Definitivo, crime: "", penalty: "", decided_on: "", court: "" });
  const [erro, setErro] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!registro) return;
    const a = registro.atual; const i = registro.indicio;
    setErro("");
    setF(a ? { number: a.process_number, outcome: a.outcome, final: a.final, crime: a.crime, penalty: a.penalty, decided_on: a.decided_on || "", court: a.court }
      : { number: registro.number, outcome: "", final: i?.final || "nao_sei", crime: i?.crime || "", penalty: i?.pena || "", decided_on: i?.data || "", court: registro.court });
  }, [registro]);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const comSentenca = f.outcome && f.outcome !== "andamento";

  async function salvar() {
    const number = f.number.match(CNJ)?.[0];
    if (!number) { setErro("Escreva o número completo do processo, como 0000000-00.0000.8.13.0000."); return; }
    if (!f.outcome) { setErro("Escolha o resultado."); return; }
    if (f.outcome === "condenado" && !f.crime.trim()) { setErro("Escreva o crime da condenação."); return; }
    setBusy(true); setErro("");
    const row = { author_id: registro!.authorId, process_number: number, outcome: f.outcome, final: comSentenca ? f.final : "nao", crime: f.crime.trim(), penalty: f.outcome === "condenado" ? f.penalty.trim() : "", decided_on: f.decided_on || null, court: f.court.trim() };
    const { error } = registro!.atual
      ? await supabase.from("court_outcomes").update(row).eq("id", registro!.atual.id)
      : await supabase.from("court_outcomes").upsert(row, { onConflict: "author_id,process_number" });
    setBusy(false);
    if (error) { setErro("Não foi possível salvar. Tente de novo."); return; }
    await data.addAudit("Resultado judicial", `Registrou "${DESFECHOS[f.outcome]}" no processo ${number} no card: ${registro!.name}.`);
    onSaved(); onClose();
  }
  const i = registro?.indicio;
  return (
    <Modal open={Boolean(registro)} onClose={onClose} title={registro?.name || ""} eyebrow="Resultado do processo"
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Agora não</Button><Button variant="gold" disabled={busy} onClick={salvar}>{busy && <Loader2 className="animate-spin" />}Salvar na ficha</Button></>}>
      <div className="space-y-4">
        {i && <div className="rounded-sm border border-pm-gold bg-pm-gold-light/40 p-3 text-sm">
          <p className="font-bold">Trecho que indica {TIPO_NOME[i.tipo].toLowerCase()}</p>
          <p className="mt-1 leading-relaxed [overflow-wrap:anywhere]">{i.trecho}</p>
          <p className="mt-2 text-xs"><b>{i.perto ? "O nome do alvo aparece perto deste trecho." : "Atenção: o nome do alvo não aparece perto deste trecho. Pode ser de outro réu."}</b> Os campos abaixo foram sugeridos pelo texto. Confira cada um.</p>
        </div>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Campo label="Resultado"><Select value={f.outcome} onChange={(e) => set({ outcome: e.target.value as Desfecho })}><option value="">Escolha</option>{Object.entries(DESFECHOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Campo>
          {comSentenca ? <Campo label="É definitivo?"><Select value={f.final} onChange={(e) => set({ final: e.target.value as Definitivo })}>{Object.entries(DEFINITIVO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Campo> : null}
          <Campo label="Número do processo"><Input value={f.number} onChange={(e) => set({ number: e.target.value })} placeholder="0000000-00.0000.8.13.0000" /></Campo>
          <Campo label="Data da decisão"><Input type="date" value={f.decided_on} onChange={(e) => set({ decided_on: e.target.value })} /></Campo>
          <Campo label="Crime"><Input value={f.crime} onChange={(e) => set({ crime: e.target.value })} placeholder="Receptação (art. 180 do Código Penal)" /></Campo>
          {f.outcome === "condenado" && <Campo label="Pena"><Input value={f.penalty} onChange={(e) => set({ penalty: e.target.value })} placeholder="1 ano de reclusão, regime aberto" /></Campo>}
          <Campo label="Vara"><Input value={f.court} onChange={(e) => set({ court: e.target.value })} /></Campo>
        </div>
        {erro && <p role="alert" className="text-sm font-bold text-status-late">{erro}</p>}
      </div>
    </Modal>
  );
}
const Campo = ({ label, children }: { label: string; children: React.ReactNode }) => <label className="block text-sm"><span className="mb-1 block font-bold">{label}</span>{children}</label>;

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

/** Bloco da ficha: resultados já conferidos e a frase pronta para o BO. */
export function SituacaoJudicial({ author, data }: { author: { id: string; name: string }; data: AppData }) {
  const canEdit = data.permissions.edit;
  const [rs, setRs] = useState<Resultado[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [registro, setRegistro] = useState<Registro | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [prisoes, setPrisoes] = useState<PrisaoLida[]>([]);
  // Só dos processos já confirmados como deste alvo, e só para quem tem a aba Osint.
  const verPrisoes = data.canView("osint");
  useEffect(() => {
    let vivo = true; setPrisoes([]);
    if (verPrisoes) supabase.from("court_findings").select("process_number,class_name,organ,published_on,body").eq("author_id", author.id).eq("status", "confirmado").then(({ data: rows }) => {
      if (!vivo || !rows) return;
      const vistos = new Set<string>();
      setPrisoes(rows.flatMap((r: any) => prisoesEm(author.name, r.class_name, r.organ, r.body).map((e) => ({ ...e, publicado: r.published_on || "", processo: r.process_number })))
        .sort((a, b) => (b.data || b.publicado).localeCompare(a.data || a.publicado))
        .filter((e) => { const k = `${e.processo}|${e.tipo}|${e.data || e.publicado}`; if (vistos.has(k)) return false; vistos.add(k); return true; }));
    });
    return () => { vivo = false; };
  }, [author.id, verPrisoes]); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(() => lerResultados(author.id).then((r) => { setRs(r); setFalhou(false); }).catch(() => setFalhou(true)), [author.id]);
  useEffect(() => { setRs(null); setCopiado(false); load(); }, [load]);
  const cond = (rs || []).filter((r) => r.outcome === "condenado");
  const texto = textoParaBO(author.name, rs || []);
  const velho = cond.some((r) => Date.now() - Date.parse(r.checked_at) > 30 * 864e5);
  async function copiar() {
    try { await navigator.clipboard.writeText(texto); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); await data.addAudit("Texto para BO", `Copiou a situação judicial do card: ${author.name}.`); } catch { /* sem permissão: o texto está na tela */ }
  }
  return (
    <div className="rounded-sm border border-pm-line bg-white p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="pm-label !mb-0 flex flex-1 items-center gap-1.5"><Gavel className="h-3.5 w-3.5 text-pm-gold-dark" />Situação judicial</p>
        {canEdit && <Button size="sm" onClick={() => setRegistro({ authorId: author.id, name: author.name, number: "", court: "" })}><Plus />Registrar resultado</Button>}
      </div>
      {falhou ? <p className="text-sm">Não foi possível carregar. <button type="button" className="font-bold underline" onClick={load}>Tentar de novo</button></p>
        : !rs ? <p className="text-sm text-pm-muted">Carregando…</p>
        : !rs.length ? <p className="text-sm text-pm-muted">Nenhum resultado registrado. Isso não quer dizer que não haja condenação.</p>
        : <div className="space-y-2">
          {rs.map((r) => (
            <div key={r.id} className={`flex items-start gap-2 rounded-sm border p-2.5 text-sm ${r.outcome === "condenado" ? "border-pm-black" : "border-pm-line"}`}>
              <div className="min-w-0 flex-1">
                <p className="font-bold [overflow-wrap:anywhere]">{resumo(r)}</p>
                <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{r.process_number}{r.court ? `, ${r.court}` : ""}{r.decided_on ? `, ${formatBR(r.decided_on)}` : ""}</p>
                <p className="text-xs">{r.outcome === "andamento" ? "Sem sentença. " : r.final === "sim" ? "Transitou em julgado. " : r.final === "nao" ? "Ainda cabe recurso. " : "Trânsito em julgado não verificado. "}<span className="text-pm-muted">Conferido por {r.checked_by_name || "usuário removido"} em {formatBR(r.checked_at.slice(0, 10))}.</span></p>
              </div>
              {canEdit && <button type="button" aria-label="Editar resultado" title="Editar" onClick={() => setRegistro({ authorId: author.id, name: author.name, number: r.process_number, court: r.court, atual: r })} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-pm-line/40"><Edit3 className="h-4 w-4" /></button>}
              {canEdit && <button type="button" aria-label="Apagar resultado" title="Apagar" onClick={async () => { if (!window.confirm(`Apagar o resultado do processo ${r.process_number}?`)) return; const { error } = await supabase.from("court_outcomes").delete().eq("id", r.id); if (!error) { await data.addAudit("Resultado judicial", `Apagou o resultado do processo ${r.process_number} no card: ${author.name}.`); load(); } }} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-red-50 hover:text-status-late"><Trash2 className="h-4 w-4" /></button>}
            </div>))}
          {texto && <div className="rounded-sm border border-pm-gold bg-pm-gold-light/30 p-3">
            <p className="text-sm font-bold">Texto para o BO</p>
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">{texto}</p>
            {velho && <p className="mt-2 flex gap-1.5 text-xs font-bold"><TriangleAlert className="h-4 w-4 shrink-0" />Conferido há mais de 30 dias. Veja se houve recurso ou mudança antes de usar.</p>}
            <Button className="mt-2" size="sm" variant="gold" onClick={copiar}><ClipboardCopy />{copiado ? "Copiado" : "Copiar para o BO"}</Button>
          </div>}
        </div>}
      {prisoes.length > 0 && <div className="mt-3"><ListaPrisoes eventos={prisoes} /></div>}
      <ResultadoModal registro={registro} data={data} onClose={() => setRegistro(null)} onSaved={load} />
    </div>
  );
}
