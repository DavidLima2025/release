import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ExternalLink, Gavel, Loader2, Search, ShieldAlert, Square, Trash2 } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import type { ReportImage } from "../lib/report/model";
import { matchesText } from "../lib/domain";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Input, Select } from "./ui/input";

type Busca = { author_id: string; status: "fila" | "buscando" | "pronto" | "erro" | "sem_dados"; all_courts: boolean; searched_at: string | null; used_cpf: boolean; used_name: boolean; total_name: number | null; found: number; error: string | null };
type Match = "cpf" | "dados" | "nome" | "diverge";
type Achado = { id: string; author_id: string; process_number: string; tribunal: string; organ: string; class_name: string; doc_type: string; published_on: string | null; parties: { nome: string; polo: string }[]; link: string | null; match: Match; match_notes: string[] };
type Processo = { key: string; authorId: string; name: string; number: string; match: Match; notes: string[]; items: Achado[] };

const PJE = "https://pje-consulta-publica.tjmg.jus.br/";
const COLS = "id,author_id,process_number,tribunal,organ,class_name,doc_type,published_on,parties,link,match,match_notes";
const ORDEM: Match[] = ["cpf", "dados", "nome", "diverge"];
const SELO: Record<Match, [string, string]> = {
  cpf: ["CPF igual", "bg-status-done text-white"], dados: ["Nome e dados conferem", "bg-pm-gold-light text-pm-black"],
  nome: ["Só o nome confere", "border border-pm-line bg-white text-pm-ink"], diverge: ["CPF de outra pessoa", "bg-status-late text-white"],
};
const dia = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "sem data");
/** O diário manda classes em caixa alta com acento quebrado ("INQUéRITO"). */
const frase = (s: string) => { const t = (s || "").toLocaleLowerCase("pt-BR"); return t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1); };
const palavras = (n: string) => n.split(/\s+/).filter((w) => w.length > 1 && !/^(de|da|do|das|dos|e)$/i.test(w)).length;

async function todas<T>(tabela: string, colunas: string, novo = false): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += 1000) {
    let q = supabase.from(tabela).select(colunas).range(i, i + 999);
    q = novo ? q.eq("status", "novo").order("published_on", { ascending: false }).order("id") : q.order("author_id");
    const { data, error } = await q;
    if (error) throw error;
    out.push(...((data || []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

/** Busca os alvos no Diário de Justiça Eletrônico Nacional. O servidor trabalha sozinho; aqui se escolhe quem buscar e se confere o que achou. */
export function ProcessosPanel({ data, notify }: { data: AppData; notify: (text: string, tone?: any) => void }) {
  const canEdit = data.permissions.edit;
  const [buscas, setBuscas] = useState<Record<string, Busca>>({});
  const [achados, setAchados] = useState<Achado[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState(""); const [pasta, setPasta] = useState(""); const [situacao, setSituacao] = useState(""); const [quando, setQuando] = useState("nunca");
  const [todosTribunais, setTodosTribunais] = useState(false);
  const [filtro, setFiltro] = useState<Match | "">("");
  const [limite, setLimite] = useState(30);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const [b, a] = await Promise.all([todas<Busca>("court_searches", "author_id,status,all_courts,searched_at,used_cpf,used_name,total_name,found,error"), todas<Achado>("court_findings", COLS, true)]);
      setBuscas(Object.fromEntries(b.map((x) => [x.author_id, x]))); setAchados(a); setFailed(false);
    } catch (e) { console.error(e); setFailed(true); } finally { setReady(true); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const lista = Object.values(buscas);
  const naFila = lista.filter((b) => b.status === "fila" || b.status === "buscando").length;
  useEffect(() => {
    if (!naFila) return undefined;
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 8000);
    return () => window.clearInterval(t);
  }, [naFila > 0, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const situacoes = useMemo(() => [...new Set(data.authors.map((a) => a.status).filter(Boolean))].sort(), [data.authors]);
  const mesAtras = Date.now() - 30 * 864e5;
  const escolhidos = data.authors.filter((a) => {
    const b = buscas[a.id];
    if (b?.status === "fila" || b?.status === "buscando") return false;
    if (pasta && a.categoryId !== pasta) return false;
    if (situacao && a.status !== situacao) return false;
    if (quando === "nunca" && b?.searched_at) return false;
    if (quando === "30" && b?.searched_at && Date.parse(b.searched_at) > mesAtras) return false;
    if (quando === "erro" && b?.status !== "erro") return false;
    return !q || matchesText([a.name, a.alias, a.document], q);
  });
  const curtos = escolhidos.filter((a) => palavras(a.name) < 3).length;
  const minutos = Math.max(1, Math.round((escolhidos.length * 1.35) / 16));

  async function buscar() {
    if (!escolhidos.length) return;
    if (escolhidos.length > 1 && !window.confirm(`Buscar ${escolhidos.length} alvos no diário oficial do CNJ?\n\nO nome e o CPF de cada um serão enviados à consulta pública do CNJ. Deve levar cerca de ${minutos} min e continua mesmo com o site fechado.`)) return;
    setBusy("buscar");
    const { data: n, error } = await supabase.rpc("courts_enqueue", { p_authors: escolhidos.map((a) => a.id), p_all_courts: todosTribunais });
    if (error) notify("Não foi possível iniciar a busca. Tente de novo.", "error");
    else {
      notify(n ? `${n} alvo(s) na fila de busca.` : "Esses alvos foram consultados há menos de 12 horas. Tente mais tarde.");
      if (n) await data.addAudit("Busca de processos", `Pediu a busca de ${n} alvo(s) no diário oficial do CNJ (${todosTribunais ? "todos os tribunais" : "TJMG"}).`);
    }
    await load(); setBusy("");
  }
  async function parar() {
    setBusy("parar");
    const { error } = await supabase.rpc("courts_cancel");
    notify(error ? "Não foi possível parar a busca." : "Busca parada. O que já foi encontrado continua aqui.", error ? "error" : undefined);
    await load(); setBusy("");
  }

  const processos = useMemo(() => {
    const nome = new Map(data.authors.map((a) => [a.id, a.name]));
    const m = new Map<string, Processo>();
    for (const a of achados) {
      if (!nome.has(a.author_id)) continue;
      const key = `${a.author_id}|${a.process_number}`;
      const p = m.get(key);
      if (!p) m.set(key, { key, authorId: a.author_id, name: nome.get(a.author_id)!, number: a.process_number, match: a.match, notes: [...a.match_notes], items: [a] });
      else { p.items.push(a); if (ORDEM.indexOf(a.match) < ORDEM.indexOf(p.match)) { p.match = a.match; p.notes = [...a.match_notes]; } }
    }
    return [...m.values()].sort((x, y) => ORDEM.indexOf(x.match) - ORDEM.indexOf(y.match) || x.name.localeCompare(y.name, "pt-BR") || (y.items[0].published_on || "").localeCompare(x.items[0].published_on || ""));
  }, [achados, data.authors]);
  const conta = (k: Match) => processos.filter((p) => p.match === k).length;
  const vistos = processos.filter((p) => !filtro || p.match === filtro);
  const comCpf = processos.filter((p) => p.match === "cpf");

  /** Gera o PDF, anexa na ficha e só então marca como confirmado. */
  async function guarda(p: Processo): Promise<boolean> {
    const author = data.authors.find((a) => a.id === p.authorId);
    if (!author) return false;
    const [{ data: rows, error }, { renderProcesso }, { loadImage }] = await Promise.all([
      supabase.from("court_findings").select("id,body").in("id", p.items.map((i) => i.id)), import("../lib/report/processo"), import("../hooks/useInvestigations")]);
    if (error) return false;
    const corpo = new Map((rows || []).map((r: any) => [r.id, r.body as string]));
    const f = p.items[0];
    const bytes = await renderProcesso({
      logo: (await loadImage("/logo-si.png", true)) as ReportImage | undefined, target: author.name, number: p.number, tribunal: f.tribunal, className: frase(f.class_name), organ: f.organ, check: p.notes,
      parties: [...new Set(p.items.flatMap((i) => i.parties.map((x) => x.nome)).filter(Boolean))].slice(0, 20),
      publications: p.items.map((i) => ({ date: dia(i.published_on), type: frase(i.doc_type), organ: i.organ, body: corpo.get(i.id) || "", link: i.link || "" })),
      generatedBy: data.currentUser?.warName || data.currentUser?.name || "", generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
    });
    const file = new File([bytes as BlobPart], `Processo ${p.number}.pdf`, { type: "application/pdf" });
    const ok = await data.uploadAuthorFile(author, file, "report", { silent: true, noAudit: true, description: `Processo judicial: ${frase(f.class_name)}, ${f.tribunal}, ${p.items.length} publicação(ões)` });
    if (!ok) return false;
    const { error: e2 } = await supabase.rpc("courts_decide", { p_ids: p.items.map((i) => i.id), p_confirm: true });
    if (e2) return false;
    const ids = new Set(p.items.map((i) => i.id));
    setAchados((l) => l.filter((x) => !ids.has(x.id)));
    return true;
  }
  async function confirmar(ps: Processo[]) {
    if (ps.length > 1 && !window.confirm(`Colocar ${ps.length} processos com CPF igual nas fichas dos alvos?`)) return;
    let n = 0;
    try { for (const p of ps) { setBusy(ps.length > 1 ? `Guardando ${n + 1} de ${ps.length}…` : p.key); if (!(await guarda(p))) break; n += 1; } } catch (e) { console.error(e); }
    setBusy("");
    if (n) await data.addAudit("Processo anexado", ps.length > 1 ? `Anexou ${n} processos judiciais em fichas de alvos (CPF igual).` : `Anexou o processo ${ps[0].number} no card: ${ps[0].name}.`);
    if (n === ps.length) notify(n > 1 ? `${n} processos colocados nas fichas.` : "Processo colocado na ficha do alvo.");
    else notify(`${n} de ${ps.length} guardado(s). Houve uma falha; tente de novo.`, "error");
  }
  async function descartar(p: Processo) {
    setBusy(p.key);
    const ids = new Set(p.items.map((i) => i.id));
    const { error } = await supabase.rpc("courts_decide", { p_ids: [...ids], p_confirm: false });
    if (error) notify("Não foi possível descartar.", "error"); else setAchados((l) => l.filter((x) => !ids.has(x.id)));
    setBusy("");
  }
  async function abrirPje(name: string) {
    window.open(PJE, "_blank", "noopener,noreferrer");
    try { await navigator.clipboard.writeText(name); notify("Nome copiado. Cole no campo Nome da Parte do PJe."); } catch { notify("Digite o nome no campo Nome da Parte do PJe."); }
  }

  if (!ready) return <div className="flex items-center gap-3 py-16 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando buscas…</div>;
  if (failed) return <Card><CardContent className="space-y-3 p-4"><p className="font-bold">Não foi possível abrir as buscas.</p><Button variant="outline" onClick={load}>Tentar de novo</Button></CardContent></Card>;
  const prontos = lista.filter((b) => b.searched_at).length; const erros = lista.filter((b) => b.status === "erro").length; const semDados = lista.filter((b) => b.status === "sem_dados").length;

  return (
    <div className="space-y-4">
      {canEdit && <Card><CardContent className="space-y-3 p-4">
        <div>
          <h2 className="font-bold">Buscar processos dos alvos</h2>
          <p className="text-sm text-pm-muted">Procura pelo CPF e pelo nome completo no diário oficial da Justiça (CNJ). Nada entra na ficha sem a sua confirmação.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-pm-muted" /><Input className="pl-9" aria-label="Filtrar por nome" placeholder="Nome, vulgo ou CPF" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Select aria-label="Pasta" value={pasta} onChange={(e) => setPasta(e.target.value)}><option value="">Todas as pastas</option>{data.authorCategories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          <Select aria-label="Situação" value={situacao} onChange={(e) => setSituacao(e.target.value)}><option value="">Todas as situações</option>{situacoes.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select aria-label="Última busca" value={quando} onChange={(e) => setQuando(e.target.value)}><option value="nunca">Ainda não consultados</option><option value="30">Sem consulta há 30 dias</option><option value="">Todos, até os já consultados</option><option value="erro">Com falha na busca</option></Select>
        </div>
        <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[#9B8A5C]" checked={todosTribunais} onChange={(e) => setTodosTribunais(e.target.checked)} />Buscar em todos os tribunais do país (traz mais homônimos)</label>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="gold" disabled={!escolhidos.length || Boolean(busy)} onClick={buscar}>{busy === "buscar" ? <Loader2 className="animate-spin" /> : <Gavel />}{escolhidos.length === 1 ? "Buscar 1 alvo" : `Buscar ${escolhidos.length} alvos`}</Button>
          <p className="text-xs text-pm-muted">{escolhidos.length ? `Cerca de ${minutos} min. Pode fechar o site.` : "Nenhum alvo com esse filtro."}{curtos ? ` ${curtos} com nome incompleto: só pelo CPF, se tiver.` : ""}</p>
        </div>
      </CardContent></Card>}

      {naFila > 0 && <Card><CardContent className="flex flex-wrap items-center gap-3 p-4" role="status">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-pm-gold-dark" />
        <p className="min-w-0 flex-1 text-sm"><b>Buscando.</b> {naFila === 1 ? "Falta 1 alvo." : `Faltam ${naFila} alvos.`} Começa em até 1 minuto e continua com o site fechado.</p>
        {canEdit && <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={parar}><Square />Parar</Button>}
      </CardContent></Card>}
      {lista.length > 0 && <p className="text-xs text-pm-muted">{prontos} consultado(s){semDados ? `, ${semDados} sem CPF nem nome completo` : ""}{erros ? `, ${erros} com falha` : ""}. {processos.length} processo(s) para conferir.</p>}

      {processos.length > 0 && <>
        <div className="flex flex-wrap items-center gap-1.5">
          {([["", `Todos ${processos.length}`], ...ORDEM.filter(conta).map((k) => [k, `${SELO[k][0]} ${conta(k)}`])] as [Match | "", string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filtro === k} onClick={() => { setFiltro(k); setLimite(30); }} className={`pm-tap rounded-sm border px-2.5 py-1.5 text-xs font-bold ${filtro === k ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white text-pm-ink"}`}>{l}</button>
          ))}
          {canEdit && comCpf.length > 1 && <Button className="sm:ml-auto" size="sm" variant="gold" disabled={Boolean(busy)} onClick={() => confirmar(comCpf)}>{busy.startsWith("Guardando") ? <Loader2 className="animate-spin" /> : <Check />}{busy.startsWith("Guardando") ? busy : `Confirmar os ${comCpf.length} com CPF igual`}</Button>}
        </div>
        <div className="flex gap-2 rounded-sm border border-status-late/30 bg-status-late/5 p-3 text-xs"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-late" /><p><b>Cuidado com homônimos.</b> Quando só o nome confere, leia o texto antes de confirmar. Ser citado num processo não quer dizer condenação.</p></div>
        <div className="space-y-2">{vistos.slice(0, limite).map((p) => <Linha key={p.key} p={p} total={buscas[p.authorId]?.total_name ?? null} busy={busy} canEdit={canEdit} onConfirm={() => confirmar([p])} onDiscard={() => descartar(p)} onPje={() => abrirPje(p.name)} />)}</div>
        {vistos.length > limite && <div className="flex justify-center"><Button variant="outline" onClick={() => setLimite((n) => n + 30)}>Mostrar mais ({vistos.length - limite})</Button></div>}
      </>}
      {!processos.length && !naFila && <Card><CardContent className="p-6 text-center text-sm text-pm-muted">{prontos ? "Nenhum processo esperando conferência." : "Nenhuma busca feita ainda. Escolha os alvos acima e toque em Buscar."}</CardContent></Card>}
      <p className="border-t border-pm-line pt-3 text-[11px] text-pm-muted">O diário traz só o que foi publicado; no TJMG, a cobertura é melhor de 2025 em diante. Processo em segredo de justiça não aparece. O que não for conferido em 90 dias é apagado.</p>
    </div>
  );
}

function Linha({ p, total, busy, canEdit, onConfirm, onDiscard, onPje }: { p: Processo; total: number | null; busy: string; canEdit: boolean; onConfirm: () => void; onDiscard: () => void; onPje: () => void }) {
  const [open, setOpen] = useState(false);
  const [corpo, setCorpo] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (!open || corpo) return;
    supabase.from("court_findings").select("id,body").in("id", p.items.map((i) => i.id)).then(({ data, error }) => setCorpo(error ? {} : Object.fromEntries((data || []).map((r: any) => [r.id, r.body]))));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = p.items[0]; const mine = busy === p.key;
  return (
    <Card><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight [overflow-wrap:anywhere]">{p.name}</h3>
          <p className="text-sm">{frase(f.class_name)}</p>
          <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{p.number}, {f.tribunal}. {f.organ}</p>
        </div>
        <span className={`rounded-sm px-2 py-1 text-xs font-bold ${SELO[p.match][1]}`}>{SELO[p.match][0]}</span>
      </div>
      <p className="text-xs text-pm-muted">{p.notes.join(". ")}.{p.match === "nome" && total && total > 100 ? ` O diário tem ${total.toLocaleString("pt-BR")} publicações com esse nome; vieram as 100 mais recentes.` : ""}</p>
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="pm-tap inline-flex items-center gap-1 text-sm font-bold underline-offset-2 hover:underline"><ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />{p.items.length === 1 ? "Ler a publicação" : `Ler as ${p.items.length} publicações`}</button>
      {open && <div className="space-y-3">{p.items.map((i) => (
        <div key={i.id} className="rounded-sm border border-pm-line bg-pm-sand/40 p-3">
          <p className="text-sm font-bold">{dia(i.published_on)} {frase(i.doc_type)}</p>
          {i.parties.length > 0 && <p className="text-xs text-pm-muted">Partes: {i.parties.map((x) => x.nome).join("; ")}</p>}
          <div className="mt-2 max-h-72 overflow-y-auto whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">{corpo ? corpo[i.id] || "Não foi possível abrir o texto." : "Carregando…"}</div>
          {i.link && <a href={i.link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-bold underline"><ExternalLink className="h-3 w-3" />Abrir no tribunal</a>}
        </div>))}</div>}
      <div className="flex flex-wrap gap-2">
        {canEdit && <Button size="sm" variant="gold" disabled={Boolean(busy)} onClick={onConfirm}>{mine ? <Loader2 className="animate-spin" /> : <Check />}É este alvo, pôr na ficha</Button>}
        {canEdit && <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={onDiscard}><Trash2 />Não é este alvo</Button>}
        <Button size="sm" variant="outline" onClick={onPje}><ExternalLink />Conferir no PJe</Button>
      </div>
    </CardContent></Card>
  );
}
