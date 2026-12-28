import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Gavel, Loader2, Search, ShieldAlert, Square, Trash2, TriangleAlert } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import type { ReportImage } from "../lib/report/model";
import { matchesText } from "../lib/domain";
import { ATO_NOME, ATO_ORDEM, ehDecisao, lerAto, type Leitura } from "../lib/atos";
import { DESFECHOS, desfechosEm, lerResultados, PRISAO_NOME, prisoesEm, TIPO_NOME, type TipoPrisao, type Indicio, type Resultado, type TipoDesfecho } from "../lib/resultados";
import { ListaPrisoes, ResultadoModal, type PrisaoLida, type Registro } from "./ResultadoJudicial";
import { BAIXADA, SubirDecisoes, type Vinculo } from "./SubirDecisoes";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Input, Select } from "./ui/input";

type Busca = { author_id: string; status: "fila" | "buscando" | "pronto" | "erro" | "sem_dados"; all_courts: boolean; searched_at: string | null; used_cpf: boolean; used_name: boolean; total_name: number | null; found: number; error: string | null };
type Match = "cpf" | "dados" | "nome" | "diverge";
type Achado = { id: string; author_id: string; process_number: string; tribunal: string; organ: string; class_name: string; doc_type: string; published_on: string | null; parties: { nome: string; polo: string }[]; link: string | null; match: Match; match_notes: string[]; status: "novo" | "confirmado"; body: string; lido: Leitura };
type Processo = { key: string; authorId: string; name: string; number: string; match: Match; notes: string[]; items: Achado[]; decisoes: Achado[]; falta: Achado[]; sinais: string[]; guardado: boolean; mesmo: boolean; desf: Indicio[]; pris: PrisaoLida[]; ultima: string; resultado?: Resultado };

const PJE = "https://pje-consulta-publica.tjmg.jus.br/";
const COLS = "id,author_id,process_number,tribunal,organ,class_name,doc_type,published_on,parties,link,match,match_notes,status";
const ORDEM: Match[] = ["cpf", "dados", "nome", "diverge"]; // "diverge" é descartado pelo servidor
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
    q = novo ? q.in("status", ["novo", "confirmado"]).order("published_on", { ascending: false }).order("id") : q.order("author_id");
    const { data, error } = await q;
    if (error) throw error;
    out.push(...((data || []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

type Filtro = TipoDesfecho | TipoPrisao | "custodia" | "registrar" | "";
type Tipo = "decisoes" | "falta" | "outros" | "";
/** Busca os alvos no Diário de Justiça Eletrônico Nacional. O servidor trabalha sozinho; aqui se escolhe quem buscar e se confere o que achou. */
export function ProcessosPanel({ data, notify, modo }: { modo: "processos" | "resultados"; data: AppData; notify: (text: string, tone?: any) => void }) {
  const canEdit = data.permissions.edit;
  const [buscas, setBuscas] = useState<Record<string, Busca>>({});
  const [achados, setAchados] = useState<Achado[]>([]);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState(""); const [pasta, setPasta] = useState(""); const [situacao, setSituacao] = useState(""); const [quando, setQuando] = useState("nunca");
  const [todosTribunais, setTodosTribunais] = useState(false);
  const [filtro, setFiltro] = useState<Match | "">("");
  const [tipo, setTipo] = useState<Tipo>("decisoes");
  const [desfecho, setDesfecho] = useState<Filtro>("");
  const res = modo === "resultados";
  const [resultados, setResultados] = useState<Resultado[]>([]);
  const [registro, setRegistro] = useState<Registro | null>(null);
  const textos = useRef(new Map<string, string>()); // texto não muda: baixa uma vez só
  const [limite, setLimite] = useState(30);
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const [b, a, rs] = await Promise.all([todas<Busca>("court_searches", "author_id,status,all_courts,searched_at,used_cpf,used_name,total_name,found,error"), todas<Achado>("court_findings", COLS, true), lerResultados()]);
      setResultados(rs);
      const novos = a.filter((x) => !textos.current.has(x.id)).map((x) => x.id);
      const partes = Array.from({ length: Math.ceil(novos.length / 80) }, (_, i) => novos.slice(i * 80, i * 80 + 80));
      for (let i = 0; i < partes.length; i += 4) await Promise.all(partes.slice(i, i + 4).map(async (ids) => {
        const { data: rows, error } = await supabase.from("court_findings").select("id,body").in("id", ids);
        if (error) throw error;
        (rows || []).forEach((r: any) => textos.current.set(r.id, r.body || ""));
      }));
      setBuscas(Object.fromEntries(b.map((x) => [x.author_id, x])));
      setAchados(a.map((x) => { const body = textos.current.get(x.id) || ""; return { ...x, body, lido: lerAto(x.doc_type, body) }; })); setFailed(false);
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
    const grupos = new Map<string, Achado[]>();
    for (const a of achados) {
      if (!nome.has(a.author_id)) continue;
      const key = `${a.author_id}|${a.process_number}`;
      grupos.set(key, [...(grupos.get(key) || []), a]);
    }
    const feitos = new Map(resultados.map((r) => [`${r.author_id}|${r.process_number}`, r]));
    const out: Processo[] = [];
    for (const [key, todos] of grupos) {
      const novos = todos.filter((x) => x.status === "novo");
      const items = novos.length ? novos : todos;
      const best = [...items].sort((x, y) => ORDEM.indexOf(x.match) - ORDEM.indexOf(y.match))[0];
      const baixou = data.authorReports.some((r) => r.authorId === best.author_id && r.description.includes(BAIXADA) && r.description.includes(best.process_number));
      const falta = baixou ? [] : items.filter((x) => x.lido.falta);
      const resultado = feitos.get(key);
      // Um trecho por tipo; o mais útil é o que cita o nome do alvo e traz a pena.
      const melhores = new Map<TipoDesfecho, Indicio>();
      for (const x of todos) for (const d of desfechosEm(nome.get(x.author_id)!, x.class_name, x.body)) {
        const v = melhores.get(d.tipo); const peso = (k: Indicio) => Number(k.perto) * 2 + Number(Boolean(k.pena));
        if (!v || peso(d) > peso(v)) melhores.set(d.tipo, d);
      }
      const desf = [...melhores.values()];
      const vistosP = new Set<string>();
      const pris = todos.flatMap((x) => prisoesEm(nome.get(x.author_id)!, x.class_name, x.organ, x.body).map((e) => ({ ...e, publicado: x.published_on || "" })))
        .sort((x, y) => (y.data || y.publicado).localeCompare(x.data || x.publicado))
        .filter((e) => { const k = `${e.tipo}|${e.data || e.publicado}`; if (vistosP.has(k)) return false; vistosP.add(k); return true; });
      // Já está na ficha e não falta nada: some da lista.
      if (!novos.length && !falta.length && !desf.length && !pris.length && !resultado) continue;
      out.push({ key, authorId: best.author_id, name: nome.get(best.author_id)!, number: best.process_number, match: best.match, notes: [...best.match_notes], items, falta, guardado: !novos.length, mesmo: best.match === "cpf" || novos.length < todos.length, desf, pris, ultima: todos.reduce((m, x) => ((x.published_on || "") > m ? x.published_on! : m), ""), resultado,
        decisoes: items.filter((x) => ehDecisao(x.lido.ato)).sort((x, y) => ATO_ORDEM.indexOf(x.lido.ato) - ATO_ORDEM.indexOf(y.lido.ato) || (y.published_on || "").localeCompare(x.published_on || "")),
        sinais: [...new Set(items.flatMap((x) => x.lido.sinais))] });
    }
    return out.sort((x, y) => Number(x.guardado) - Number(y.guardado) || ORDEM.indexOf(x.match) - ORDEM.indexOf(y.match) || x.name.localeCompare(y.name, "pt-BR") || (y.items[0].published_on || "").localeCompare(x.items[0].published_on || ""));
  }, [achados, data.authors, data.authorReports, resultados]);
  const doTipo = (p: Processo, t: Tipo) => (t === "falta" ? p.falta.length > 0 : p.guardado ? false : t === "decisoes" ? p.decisoes.length > 0 : t === "outros" ? !p.decisoes.length : true);
  const doDesfecho = (p: Processo, d: Filtro) => (d === "registrar" ? p.guardado && p.desf.length > 0 && !p.resultado : d === "custodia" ? p.pris.some((e) => e.custodia) : d in PRISAO_NOME ? p.pris.some((e) => e.tipo === d) : !d || p.desf.some((x) => x.tipo === d) || (d === "condenacao" ? p.resultado?.outcome === "condenado" : d === "absolvicao" ? p.resultado?.outcome === "absolvido" : d === "rejeicao" ? p.resultado?.outcome === "rejeitada" : d === "punibilidade" ? p.resultado?.outcome === "punibilidade" : p.resultado?.outcome === "arquivado"));
  // Aba de resultados: tudo que indica o fim do processo, o mais recente primeiro; quem é certamente o alvo antes de possível homônimo.
  const comDesfecho = processos.filter((p) => p.desf.length || p.pris.length || p.resultado).sort((x, y) => Number(y.guardado || y.mesmo) - Number(x.guardado || x.mesmo) || y.ultima.localeCompare(x.ultima));
  const deTipo = res ? comDesfecho.filter((p) => doDesfecho(p, desfecho)) : processos.filter((p) => doTipo(p, tipo));
  const conta = (k: Match) => deTipo.filter((p) => p.match === k).length;
  const vistos = deTipo.filter((p) => !filtro || p.match === filtro);
  const paraConferir = processos.filter((p) => !p.guardado);
  // CPF igual é a mesma pessoa (ou o processo já está na ficha dela): entra sem perguntar. Só o nome igual continua pedindo conferência.
  const automaticos = canEdit ? paraConferir.filter((p) => p.mesmo && !["fila", "buscando"].includes(buscas[p.authorId]?.status)) : [];
  const vinculos: Vinculo[] = useMemo(() => {
    const m = new Map<string, Vinculo>();
    for (const a of achados) { const k = `${a.author_id}|${a.process_number}`; const sure = a.status === "confirmado" || a.match === "cpf" || a.match === "dados"; const v = m.get(k); if (!v) m.set(k, { number: a.process_number, authorId: a.author_id, sure }); else v.sure ||= sure; }
    return [...m.values()];
  }, [achados]);

  /** Gera o PDF, anexa na ficha e só então marca como confirmado. */
  async function guarda(p: Processo): Promise<boolean> {
    const author = data.authors.find((a) => a.id === p.authorId);
    if (!author) return false;
    const [{ renderProcesso }, { loadImage }] = await Promise.all([import("../lib/report/processo"), import("../hooks/useInvestigations")]);
    const avisos = p.items.filter((x) => !p.decisoes.includes(x));
    const f = p.items[0];
    const bytes = await renderProcesso({
      logo: (await loadImage("/logo-si.png", true)) as ReportImage | undefined, target: author.name, number: p.number, tribunal: f.tribunal, className: frase(f.class_name), organ: f.organ, check: p.notes,
      parties: [...new Set(p.items.flatMap((i) => i.parties.map((x) => x.nome)).filter(Boolean))].slice(0, 20),
      signals: p.sinais,
      publications: [...p.decisoes, ...avisos].map((i) => ({ date: dia(i.published_on), type: i.lido.ato === "aviso" ? frase(i.doc_type) : ATO_NOME[i.lido.ato], decision: ehDecisao(i.lido.ato), missing: i.lido.falta, organ: i.organ, body: i.body, link: i.link || "" })),
      generatedBy: data.currentUser?.warName || data.currentUser?.name || "", generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
    });
    const file = new File([bytes as BlobPart], `Processo ${p.number}.pdf`, { type: "application/pdf" });
    const ok = await data.uploadAuthorFile(author, file, "report", { silent: true, noAudit: true, description: `Processo judicial: ${frase(f.class_name)}, ${f.tribunal}, ${p.items.length} publicação(ões)` });
    if (!ok) return false;
    const { error: e2 } = await supabase.rpc("courts_decide", { p_ids: p.items.map((i) => i.id), p_confirm: true });
    if (e2) return false;
    const ids = new Set(p.items.map((i) => i.id));
    setAchados((l) => l.map((x) => (ids.has(x.id) ? { ...x, status: "confirmado" as const } : x)));
    return true;
  }
  async function confirmar(p: Processo) {
    setBusy(p.key);
    const ok = await guarda(p).catch((e) => { console.error(e); return false; });
    setBusy("");
    if (!ok) { notify("Não foi possível guardar. Tente de novo.", "error"); return; }
    await data.addAudit("Processo anexado", `Anexou o processo ${p.number} no card: ${p.name}.`);
    if (p.desf.length) setRegistro(registroDe(p));
    notify("Processo colocado na ficha do alvo.");
  }
  const parou = useRef(false); // falhou: não fica tentando sem parar
  useEffect(() => {
    if (!ready || busy || parou.current || !automaticos.length) return;
    const fila = automaticos;
    (async () => {
      let n = 0;
      for (const p of fila) {
        setBusy(`Pondo nas fichas ${n + 1} de ${fila.length}…`);
        // Outra pessoa pode ter aberto a tela ao mesmo tempo: confere antes para não duplicar.
        const { data: livres, error } = await supabase.from("court_findings").select("id").in("id", p.items.map((x) => x.id)).eq("status", "novo");
        if (error) { parou.current = true; break; }
        if (!livres?.length) continue;
        if (!(await guarda(p).catch(() => false))) { parou.current = true; break; }
        n += 1;
      }
      if (n) { await data.addAudit("Processo anexado", `${n} processo(s) com CPF igual colocado(s) automaticamente nas fichas.`); notify(n === 1 ? "1 processo com CPF igual entrou na ficha." : `${n} processos com CPF igual entraram nas fichas.`); }
      if (parou.current) notify("Parte dos processos com CPF igual não entrou na ficha. Abra a tela de novo para tentar.", "error");
      await load(); setBusy("");
    })();
  }, [ready, automaticos.length, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const registroDe = (p: Processo): Registro => ({ authorId: p.authorId, name: p.name, number: p.number, court: p.items[0].organ || "", indicio: p.desf[0] || null });
  async function descartar(p: Processo) {
    setBusy(p.key);
    const ids = new Set(p.items.map((i) => i.id));
    const { error } = await supabase.rpc("courts_decide", { p_ids: [...ids], p_confirm: false });
    if (error) notify("Não foi possível descartar.", "error"); else setAchados((l) => l.filter((x) => !ids.has(x.id)));
    setBusy("");
  }
  async function abrirTribunal(p: Processo) {
    const link = (p.falta[0] || p.decisoes[0] || p.items[0]).link || "";
    // 1º grau no PJe de Minas: a consulta pública mostra todos os documentos. Nos outros, o endereço da publicação.
    const pje = /^https:\/\/pje\.tjmg\.jus\.br/.test(link) || (!link && /\.8\.13\./.test(p.number));
    window.open(pje ? PJE : link || PJE, "_blank", "noopener,noreferrer");
    try { await navigator.clipboard.writeText(p.number); notify(pje ? "Número copiado. Cole no campo Processo do PJe." : "Número do processo copiado."); } catch { notify(`Procure pelo processo ${p.number}.`); }
  }

  if (!ready) return <div className="flex items-center gap-3 py-16 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando buscas…</div>;
  if (failed) return <Card><CardContent className="space-y-3 p-4"><p className="font-bold">Não foi possível abrir as buscas.</p><Button variant="outline" onClick={load}>Tentar de novo</Button></CardContent></Card>;
  const prontos = lista.filter((b) => b.searched_at).length; const erros = lista.filter((b) => b.status === "erro").length; const semDados = lista.filter((b) => b.status === "sem_dados").length;

  return (
    <div className="space-y-4">
      {res && <p className="text-sm text-pm-muted">Processos em que o texto indica condenação, absolvição, denúncia rejeitada, arquivamento, prisão preventiva, soltura ou tornozeleira. Decisão nova de alvo com CPF igual, ou de processo que já está na ficha, avisa no sino.</p>}
      {!res && canEdit && <Card><CardContent className="space-y-3 p-4">
        <div>
          <h2 className="font-bold">Buscar processos dos alvos</h2>
          <p className="text-sm text-pm-muted">Procura pelo CPF e pelo nome completo no diário oficial da Justiça (CNJ). Com o CPF igual, o processo entra na ficha sozinho. Quando só o nome confere, você decide.</p>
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

      {!res && naFila > 0 && <Card><CardContent className="flex flex-wrap items-center gap-3 p-4" role="status">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-pm-gold-dark" />
        <p className="min-w-0 flex-1 text-sm"><b>Buscando.</b> {naFila === 1 ? "Falta 1 alvo." : `Faltam ${naFila} alvos.`} Começa em até 1 minuto e continua com o site fechado.</p>
        {canEdit && <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={parar}><Square />Parar</Button>}
      </CardContent></Card>}
      {busy.startsWith("Pondo") && <p role="status" className="flex items-center gap-2 text-sm font-bold"><Loader2 className="h-4 w-4 animate-spin text-pm-gold-dark" />{busy}</p>}
      {!res && <p className="text-xs text-pm-muted">Todos os alvos são consultados sozinhos, todo dia, às 5h.</p>}
      {!res && lista.length > 0 && <p className="text-xs text-pm-muted">{prontos} consultado(s){semDados ? `, ${semDados} sem CPF nem nome completo` : ""}{erros ? `, ${erros} com falha` : ""}. {paraConferir.length} processo(s) para conferir.</p>}
      {!res && canEdit && lista.length > 0 && <Card><CardContent className="flex flex-wrap items-center gap-3 p-4"><div className="min-w-0 flex-1 basis-60"><p className="font-bold">Baixou decisões no site do tribunal?</p><p className="text-sm text-pm-muted">Envie todos os PDFs de uma vez. O site lê o número do processo e indica a ficha certa.</p></div><SubirDecisoes data={data} notify={notify} vinculos={vinculos} /></CardContent></Card>}

      {(res ? comDesfecho.length : processos.length) > 0 && <>
        {res && <div role="group" aria-label="Resultado" className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
          {([["", "Todos"], ...Object.entries(TIPO_NOME), ...Object.entries(PRISAO_NOME), ["custodia", "Audiência de custódia"], ["registrar", "Falta registrar"]] as [Filtro, string][]).map(([k, l]) => [k, l, comDesfecho.filter((p) => doDesfecho(p, k)).length] as const).filter(([k, , n]) => n || !k).map(([k, l, n]) => (
            <button key={k} type="button" aria-pressed={desfecho === k} onClick={() => { setDesfecho(k); setFiltro(""); setLimite(30); }} className={`pm-tap min-h-10 rounded-sm border px-3 text-sm font-bold ${desfecho === k ? "border-pm-gold bg-pm-gold text-pm-black" : "border-pm-line bg-white text-pm-ink"}`}>{l} <span className="opacity-70">{n}</span></button>
          ))}
        </div>}
        {!res && <div role="group" aria-label="Tipo de publicação" className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
          {([["decisoes", "Decisões e sentenças"], ["falta", "Falta baixar"], ["outros", "Despachos e avisos"], ["", "Todos"]] as [Tipo, string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tipo === k} onClick={() => { setTipo(k); setFiltro(""); setLimite(30); }} className={`pm-tap min-h-10 rounded-sm border px-3 text-sm font-bold ${tipo === k ? "border-pm-gold bg-pm-gold text-pm-black" : "border-pm-line bg-white text-pm-ink"}`}>{l} <span className="opacity-70">{processos.filter((p) => doTipo(p, k)).length}</span></button>
          ))}
        </div>}
        <div className="flex flex-wrap items-center gap-1.5">
          {([["", `Qualquer ${deTipo.length}`], ...ORDEM.filter(conta).map((k) => [k, `${SELO[k][0]} ${conta(k)}`])] as [Match | "", string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filtro === k} onClick={() => { setFiltro(k); setLimite(30); }} className={`pm-tap rounded-sm border px-2.5 py-1.5 text-xs font-bold ${filtro === k ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white text-pm-ink"}`}>{l}</button>
          ))}
        </div>
        <div className="flex gap-2 rounded-sm border border-status-late/30 bg-status-late/5 p-3 text-xs"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-late" /><p><b>Cuidado com homônimos.</b> Quando só o nome confere, leia o texto antes de confirmar. Ser citado num processo não quer dizer condenação.</p></div>
        <div className="space-y-2">{vistos.slice(0, limite).map((p) => <Linha key={p.key} p={p} total={buscas[p.authorId]?.total_name ?? null} busy={busy} canEdit={canEdit} onConfirm={() => confirmar(p)} onDiscard={() => descartar(p)} onOpen={() => abrirTribunal(p)} onResult={() => setRegistro(registroDe(p))} upload={canEdit && p.falta.length > 0 ? <SubirDecisoes size="sm" label="Subir a decisão" data={data} notify={notify} vinculos={vinculos} fixo={{ number: p.number, authorId: p.authorId }} /> : null} />)}
          {!vistos.length && <p className="rounded-sm border border-pm-line bg-white p-5 text-center text-sm text-pm-muted">Nada nesta lista. Veja as outras acima.</p>}</div>
        {vistos.length > limite && <div className="flex justify-center"><Button variant="outline" onClick={() => setLimite((n) => n + 30)}>Mostrar mais ({vistos.length - limite})</Button></div>}
      </>}
      <ResultadoModal registro={registro} data={data} onClose={() => setRegistro(null)} onSaved={() => { notify("Resultado salvo na ficha do alvo."); load(); }} />
      {res ? !comDesfecho.length && <Card><CardContent className="p-6 text-center text-sm text-pm-muted">Nada encontrado até agora.</CardContent></Card> : !processos.length && !naFila && <Card><CardContent className="p-6 text-center text-sm text-pm-muted">{prontos ? "Nenhum processo esperando conferência." : "Nenhuma busca feita ainda. Escolha os alvos acima e toque em Buscar."}</CardContent></Card>}
      <p className="border-t border-pm-line pt-3 text-[11px] text-pm-muted">O diário traz só o que foi publicado; no TJMG, a cobertura é melhor de 2025 em diante. Processo em segredo de justiça não aparece. CPF de outra pessoa é descartado. O que não for conferido em 90 dias sai da lista.</p>
    </div>
  );
}

function Linha({ p, total, busy, canEdit, onConfirm, onDiscard, onOpen, onResult, upload }: { p: Processo; total: number | null; busy: string; canEdit: boolean; onConfirm: () => void; onDiscard: () => void; onOpen: () => void; onResult: () => void; upload: ReactNode }) {
  const [open, setOpen] = useState(false);
  const f = p.items[0]; const mine = busy === p.key;
  const outros = p.items.filter((i) => !p.decisoes.includes(i));
  return (
    <Card><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight [overflow-wrap:anywhere]">{p.name}</h3>
          <p className="text-sm">{frase(f.class_name)}</p>
          <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{p.number}, {f.tribunal}. {f.organ}</p>
        </div>
        <span className={`rounded-sm px-2 py-1 text-xs font-bold ${p.guardado ? "bg-pm-black text-white" : SELO[p.match][1]}`}>{p.guardado ? "Já na ficha" : SELO[p.match][0]}</span>
      </div>
      {!p.guardado && <p className="text-xs text-pm-muted">{p.notes.join(". ")}.{p.match === "nome" && total && total > 100 ? ` O diário tem ${total.toLocaleString("pt-BR")} publicações com esse nome; vieram as 100 mais recentes.` : ""}</p>}
      {p.resultado && <p className="text-sm"><b>Resultado registrado:</b> {DESFECHOS[p.resultado.outcome]}.</p>}
      {!p.resultado && p.desf.map((d) => <div key={d.tipo} className="rounded-sm border-2 border-pm-gold bg-pm-gold-light/40 p-3">
        <p className="flex items-center gap-2 font-bold"><TriangleAlert className="h-5 w-5 shrink-0" />{d.tipo === "condenacao" ? "Possível condenação criminal" : `O texto indica: ${TIPO_NOME[d.tipo].toLowerCase()}`}</p>
        <p className="mt-1 text-sm leading-relaxed [overflow-wrap:anywhere]">{d.trecho}</p>
        <p className="mt-1 text-xs font-bold">{d.perto ? "O nome do alvo aparece perto deste trecho." : "O nome do alvo não aparece perto. Pode ser de outro réu."}</p>
      </div>)}
      {p.pris.length > 0 && <ListaPrisoes eventos={p.pris} />}
      {!p.resultado && !p.desf.length && p.sinais.length > 0 && <p className="flex gap-2 rounded-sm border border-pm-gold bg-pm-gold-light/40 p-2.5 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span><b>O texto cita {p.sinais.join(", ")}.</b> Leia para saber o que foi decidido e sobre quem.</span></p>}
      {p.decisoes.map((i) => <Decisao key={i.id} i={i} />)}
      {outros.length > 0 && <>
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="pm-tap inline-flex items-center gap-1 text-sm font-bold underline-offset-2 hover:underline"><ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />{outros.length === 1 ? "Ver 1 despacho ou aviso" : `Ver ${outros.length} despachos e avisos`}</button>
        {open && <div className="space-y-2">{outros.map((i) => (
          <div key={i.id} className="rounded-sm border border-pm-line bg-pm-sand/40 p-3">
            <p className="text-sm font-bold">{dia(i.published_on)} {i.lido.ato === "despacho" ? "Despacho" : frase(i.doc_type)}</p>
            <Texto i={i} />
          </div>))}</div>}
      </>}
      <div className="flex flex-wrap gap-2">
        {canEdit && !p.guardado && <Button size="sm" variant="gold" disabled={Boolean(busy)} onClick={onConfirm}>{mine ? <Loader2 className="animate-spin" /> : <Check />}É este alvo, pôr na ficha</Button>}
        {canEdit && !p.guardado && <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={onDiscard}><Trash2 />Não é este alvo</Button>}
        <Button size="sm" variant="outline" onClick={onOpen}><ExternalLink />{p.falta.length ? "Baixar no tribunal" : "Conferir no tribunal"}</Button>
        {canEdit && p.guardado && p.desf.length > 0 && !p.resultado && <Button size="sm" variant="gold" onClick={onResult}><Gavel />Registrar o resultado</Button>}
        {upload}
      </div>
    </CardContent></Card>
  );
}

function Decisao({ i }: { i: Achado }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="overflow-hidden rounded-sm border border-pm-black">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-pm-black px-3 py-2 text-white">
        <Gavel className="h-4 w-4 shrink-0 text-pm-gold-light" /><b className="text-base">{ATO_NOME[i.lido.ato]}</b><span className="text-sm text-white/80">{dia(i.published_on)}</span>
        {i.lido.falta && <span className="ml-auto rounded-sm bg-pm-gold-light px-2 py-0.5 text-xs font-bold text-pm-black">Só o aviso</span>}
      </div>
      <div className="space-y-2 bg-white p-3">
        {i.lido.falta ? <p className="text-sm">O diário só avisou que ela existe. Baixe o documento no site do tribunal e envie aqui.</p>
          : <p className="text-sm leading-relaxed [overflow-wrap:anywhere]">{i.lido.trecho || `${i.body.slice(0, 260).trim()}…`}</p>}
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="pm-tap inline-flex items-center gap-1 text-sm font-bold underline-offset-2 hover:underline"><ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />{open ? "Fechar o texto" : i.lido.falta ? "Ler o aviso" : "Ler a decisão inteira"}</button>
        {open && <Texto i={i} />}
      </div>
    </div>
  );
}

function Texto({ i }: { i: Achado }) {
  return (
    <div>
      {i.parties.length > 0 && <p className="text-xs text-pm-muted">Partes: {i.parties.map((x) => x.nome).join("; ")}</p>}
      <div className="mt-2 max-h-96 overflow-y-auto whitespace-pre-line text-sm leading-relaxed [overflow-wrap:anywhere]">{i.body || "Publicação sem texto."}</div>
      {i.link && <a href={i.link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-xs font-bold underline"><ExternalLink className="h-3 w-3" />Endereço da publicação</a>}
    </div>
  );
}
