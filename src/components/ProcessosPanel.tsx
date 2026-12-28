import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ExternalLink, Gavel, Loader2, Search, ShieldAlert, Square, Trash2, TriangleAlert } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import type { ReportImage } from "../lib/report/model";
import { matchesText } from "../lib/domain";
import { ATO_NOME, ATO_ORDEM, ehDecisao, lerAto, type Leitura } from "../lib/atos";
import { avisoDeAcordao, avisoDeSentenca, decideAlgo, desfechosEm, lerResultados, PRISAO_NOME, prisoesEm, resumirProcesso, TIPO_NOME, type Desfecho, type Resumo, type TipoPrisao, type Resultado, type TipoDesfecho } from "../lib/resultados";
import { LinhasResultado, ListaPrisoes, type PrisaoLida } from "./ResultadoJudicial";
import { BAIXADA, SubirDecisoes, type Vinculo } from "./SubirDecisoes";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Input, Select } from "./ui/input";

type Busca = { author_id: string; status: "fila" | "buscando" | "pronto" | "erro" | "sem_dados"; all_courts: boolean; searched_at: string | null; used_cpf: boolean; used_name: boolean; total_name: number | null; found: number; error: string | null };
type Match = "cpf" | "dados" | "nome" | "diverge";
type Achado = { id: string; author_id: string; process_number: string; tribunal: string; organ: string; class_name: string; doc_type: string; published_on: string | null; parties: { nome: string; polo: string }[]; link: string | null; match: Match; match_notes: string[]; status: "novo" | "confirmado"; body: string; lido: Leitura };
type Processo = { key: string; authorId: string; name: string; number: string; match: Match; notes: string[]; items: Achado[]; decisoes: Achado[]; falta: Achado[]; sinais: string[]; guardado: boolean; mesmo: boolean; todos: Achado[]; resumo: Resumo | Resultado | null; talvez: string[]; pris: PrisaoLida[]; ultima: string; resultado?: Resultado };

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

/** Lê uma tabela inteira, mil linhas por vez. */
async function todas<T>(monta: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await monta().range(i, i + 999);
    if (error) throw error;
    out.push(...((data || []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}
const achadosDe = () => supabase.from("court_findings").select(`${COLS},body`).order("id");
const comLeitura = (l: Achado[]) => l.map((x) => ({ ...x, body: x.body || "", lido: lerAto(x.doc_type, x.body || "") }));
/** Publicação não muda: decide uma vez só se ela interessa. */
const uteis = new Map<string, boolean>();
function util(nome: string, x: Achado) { const k = `${x.id}|${nome}`; let u = uteis.get(k); if (u === undefined) { u = decideAlgo(nome, x); uteis.set(k, u); } return u; }
/** O que é certo: já na ficha, CPF igual ou dados iguais, e o que chegou de novo nesses mesmos processos. Poucas centenas. */
async function lerCertos() {
  const [conf, novos] = await Promise.all([todas<Achado>(() => achadosDe().eq("status", "confirmado")), todas<Achado>(() => achadosDe().eq("status", "novo").in("match", ["cpf", "dados"]))]);
  const nums = [...new Set([...conf, ...novos].map((x) => x.process_number))];
  const partes = Array.from({ length: Math.ceil(nums.length / 100) }, (_, i) => nums.slice(i * 100, i * 100 + 100));
  const mais = (await Promise.all(partes.map((n) => todas<Achado>(() => achadosDe().eq("status", "novo").eq("match", "nome").in("process_number", n))))).flat();
  const meus = new Set([...conf, ...novos].map((x) => `${x.author_id}|${x.process_number}`));
  return comLeitura([...conf, ...novos, ...mais.filter((x) => meus.has(`${x.author_id}|${x.process_number}`))]);
}
/** Só o nome confere: milhares de publicações, quase tudo homônimo. Só baixa quando a pessoa pede. */
async function lerHomonimos(total: number) {
  const pag = Array.from({ length: Math.max(1, Math.ceil(total / 1000)) }, (_, i) => i);
  const l = await Promise.all(pag.map(async (i) => { const { data, error } = await achadosDe().eq("status", "novo").eq("match", "nome").range(i * 1000, i * 1000 + 999); if (error) throw error; return (data || []) as unknown as Achado[]; }));
  return comLeitura(l.flat());
}
/** Guardado só na memória desta aba do navegador: trocar de aba no site não baixa tudo de novo. */
type Memoria = { user: string; buscas: Record<string, Busca>; certos: Achado[]; homonimos: Achado[] | null; nHomonimos: number; resultados: Resultado[] };
let memoria: Memoria | null = null;

type Filtro = TipoDesfecho | TipoPrisao | "custodia" | "ler" | "";
const DE: Record<TipoDesfecho, Desfecho> = { condenacao: "condenado", absolvicao: "absolvido", rejeicao: "rejeitada", punibilidade: "punibilidade", arquivamento: "arquivado" };
type Tipo = "decisoes" | "falta";
/** Busca os alvos no Diário de Justiça Eletrônico Nacional. O servidor trabalha sozinho; aqui se escolhe quem buscar e se confere o que achou. */
export function ProcessosPanel({ data, notify, modo, onOpenAuthor }: { onOpenAuthor: (id: string) => void; modo: "processos" | "resultados"; data: AppData; notify: (text: string, tone?: any) => void }) {
  const canEdit = data.permissions.edit;
  const user = data.currentUser?.id || "";
  const antes = memoria?.user === user ? memoria : null;
  const [buscas, setBuscas] = useState<Record<string, Busca>>(antes?.buscas || {});
  const [certos, setCertos] = useState<Achado[]>(antes?.certos || []);
  const [homonimos, setHomonimos] = useState<Achado[] | null>(antes?.homonimos || null);
  const [nHomonimos, setNHomonimos] = useState(antes?.nHomonimos || 0);
  const [ready, setReady] = useState(Boolean(antes));
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState(""); const [pasta, setPasta] = useState(""); const [situacao, setSituacao] = useState(""); const [quando, setQuando] = useState("nunca");
  const [todosTribunais, setTodosTribunais] = useState(false);
  const [filtro, setFiltro] = useState<Match | "">("");
  const [tipo, setTipo] = useState<Tipo>("decisoes");
  const [desfecho, setDesfecho] = useState<Filtro>("");
  const [resultados, setResultados] = useState<Resultado[]>(antes?.resultados || []);
  const resumos = useRef(new Map<string, { rz: Resumo | null; tipos: string[]; pris: PrisaoLida[] }>());
  const [limite, setLimite] = useState(30);
  const [busy, setBusy] = useState("");

  const res = modo === "resultados";
  // Tela de resultados: só o que é certo. Na de processos entram os homônimos, se a pessoa pediu.
  const achados = useMemo(() => { if (res || !homonimos) return certos; const ja = new Set(certos.map((x) => x.id)); return [...certos, ...homonimos.filter((x) => !ja.has(x.id))]; }, [res, certos, homonimos]);

  const load = useCallback(async () => {
    try {
      const [b, a, rs, n] = await Promise.all([
        todas<Busca>(() => supabase.from("court_searches").select("author_id,status,all_courts,searched_at,used_cpf,used_name,total_name,found,error").order("author_id")),
        lerCertos(), lerResultados(), supabase.from("court_findings").select("id", { count: "exact", head: true }).eq("status", "novo").eq("match", "nome")]);
      setBuscas(Object.fromEntries(b.map((x) => [x.author_id, x]))); setCertos(a); setResultados(rs); setNHomonimos(n.count || 0); setFailed(false);
    } catch (e) { console.error(e); setFailed(!memoria); } finally { setReady(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (ready && !failed) memoria = { user, buscas, certos, homonimos, nHomonimos, resultados }; }, [ready, failed, user, buscas, certos, homonimos, nHomonimos, resultados]);
  const muda = (f: (l: Achado[]) => Achado[]) => { setCertos(f); setHomonimos((l) => l && f(l)); };
  async function verHomonimos() {
    setBusy("homonimos");
    try { setHomonimos(await lerHomonimos(nHomonimos)); setTipo("decisoes"); setFiltro("nome"); setLimite(30); } catch (e) { console.error(e); notify("Não foi possível carregar a lista. Tente de novo.", "error"); }
    setBusy("");
  }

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
      const resultado = feitos.get(key);
      // Só vale baixar o que muda a ficha: sentença ou recurso julgado, de quem é certamente o alvo.
      const certo = novos.length < todos.length || best.match === "cpf";
      const falta = baixou || !certo ? [] : todos.filter((x) => (avisoDeSentenca(x) && (!resultado || resultado.outcome === "andamento")) || (avisoDeAcordao(x) && resultado?.outcome === "condenado" && !/Recurso julgado/.test(resultado.note)));
      // Já está na ficha e não falta nada: some da lista de conferir.
      if (!res && !novos.length && !falta.length) continue;
      out.push({ key, authorId: best.author_id, name: nome.get(best.author_id)!, number: best.process_number, match: best.match, notes: [...best.match_notes], items, falta, guardado: !novos.length, mesmo: certo, todos, resumo: resultado || null, talvez: [], pris: [], ultima: todos.reduce((m, x) => ((x.published_on || "") > m ? x.published_on! : m), ""), resultado,
        decisoes: items.filter((x) => util(nome.get(x.author_id)!, x)).sort((x, y) => ATO_ORDEM.indexOf(x.lido.ato) - ATO_ORDEM.indexOf(y.lido.ato) || (y.published_on || "").localeCompare(x.published_on || "")),
        sinais: [...new Set(items.flatMap((x) => x.lido.sinais))] });
    }
    return out.sort((x, y) => Number(x.guardado) - Number(y.guardado) || ORDEM.indexOf(x.match) - ORDEM.indexOf(y.match) || x.name.localeCompare(y.name, "pt-BR") || (y.items[0].published_on || "").localeCompare(x.items[0].published_on || ""));
  }, [achados, data.authors, data.authorReports, resultados, res]);
  /** Lê as decisões de um processo, uma vez só. Na lista de conferir, só dos que estão à vista. */
  const leia = (p: Processo): Processo => {
    const chave = `${p.name}|${p.todos.map((x) => x.id).join()}`;
    let l = resumos.current.get(chave);
    if (!l) {
      const rz = resumirProcesso(p.name, p.todos); const vistos = new Set<string>();
      const tipos = !rz || rz.outcome === "andamento" ? [...new Set(p.todos.flatMap((x) => desfechosEm(p.name, x.class_name, x.body).map((d) => TIPO_NOME[d.tipo].toLowerCase())))] : [];
      const pris = p.todos.flatMap((x) => prisoesEm(p.name, x.class_name, x.organ, x.body).map((e) => ({ ...e, publicado: x.published_on || "" })))
        .sort((x, y) => (y.data || y.publicado).localeCompare(x.data || x.publicado))
        .filter((e) => { const k = `${e.tipo}|${e.data || e.publicado}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
      l = { rz, tipos, pris }; resumos.current.set(chave, l);
    }
    return { ...p, resumo: p.resultado || l.rz, talvez: p.resultado && p.resultado.outcome !== "andamento" ? [] : l.tipos, pris: l.pris };
  };
  const doTipo = (p: Processo, t: Tipo) => (t === "falta" ? p.falta.length > 0 : !p.guardado && (p.decisoes.length > 0 || p.match === "dados"));
  const doDesfecho = (p: Processo, d: Filtro) => (!d || (d === "ler" ? p.talvez.length > 0 : d === "custodia" ? p.pris.some((e) => e.custodia) : d in PRISAO_NOME ? p.pris.some((e) => e.tipo === d) : p.resumo?.outcome === DE[d as TipoDesfecho]));
  // Aba de resultados: só quem é certamente o alvo (já na ficha ou CPF igual), o mais recente primeiro.
  const comDesfecho = useMemo(() => (res ? processos.filter((p) => p.guardado || p.mesmo).map(leia).filter((p) => p.resumo || p.talvez.length || p.pris.length).sort((x, y) => y.ultima.localeCompare(x.ultima)) : []), [res, processos]); // eslint-disable-line react-hooks/exhaustive-deps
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
      publications: (p.decisoes.length ? p.decisoes : avisos).map((i) => ({ date: dia(i.published_on), type: i.lido.ato === "aviso" ? frase(i.doc_type) : ATO_NOME[i.lido.ato], decision: ehDecisao(i.lido.ato), missing: i.lido.falta, organ: i.organ, body: i.body, link: i.link || "" })),
      generatedBy: data.currentUser?.warName || data.currentUser?.name || "", generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
    });
    const file = new File([bytes as BlobPart], `Processo ${p.number}.pdf`, { type: "application/pdf" });
    const ok = await data.uploadAuthorFile(author, file, "report", { silent: true, noAudit: true, description: `Processo judicial: ${frase(f.class_name)}, ${f.tribunal}, ${p.decisoes.length ? `${p.decisoes.length} decisão(ões)` : "sem decisão publicada"}` });
    if (!ok) return false;
    const { error: e2 } = await supabase.rpc("courts_decide", { p_ids: p.items.map((i) => i.id), p_confirm: true });
    if (e2) return false;
    const ids = new Set(p.items.map((i) => i.id));
    muda((l) => l.map((x) => (ids.has(x.id) ? { ...x, status: "confirmado" as const } : x)));
    return true;
  }
  async function confirmar(p: Processo) {
    setBusy(p.key);
    const ok = await guarda(p).catch((e) => { console.error(e); return false; });
    setBusy("");
    if (!ok) { notify("Não foi possível guardar. Tente de novo.", "error"); return; }
    await data.addAudit("Processo anexado", `Anexou o processo ${p.number} no card: ${p.name}.`);
    notify("Processo colocado na ficha. O resumo aparece lá em até 1 minuto.");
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
  async function descartar(p: Processo) {
    setBusy(p.key);
    const ids = new Set(p.items.map((i) => i.id));
    const { error } = await supabase.rpc("courts_decide", { p_ids: [...ids], p_confirm: false });
    if (error) notify("Não foi possível descartar.", "error"); else muda((l) => l.filter((x) => !ids.has(x.id)));
    setBusy("");
  }
  async function abrirTribunal(p: Processo) {
    const link = (p.falta[0] || p.decisoes[0] || p.items[0]).link || "";
    // 1º grau no PJe de Minas: a consulta pública mostra todos os documentos. Nos outros, o endereço da publicação.
    const pje = /^https:\/\/pje\.tjmg\.jus\.br/.test(link) || (!link && /\.8\.13\./.test(p.number));
    window.open(pje ? PJE : link || PJE, "_blank", "noopener,noreferrer");
    try { await navigator.clipboard.writeText(p.number); notify(pje ? "Número copiado. Cole no campo Processo do PJe." : "Número do processo copiado."); } catch { notify(`Procure pelo processo ${p.number}.`); }
  }

  const abrir = (p: Processo) => onOpenAuthor(p.authorId);
  if (!ready) return <div className="flex items-center gap-3 py-16 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Carregando buscas…</div>;
  if (failed) return <Card><CardContent className="space-y-3 p-4"><p className="font-bold">Não foi possível abrir as buscas.</p><Button variant="outline" onClick={load}>Tentar de novo</Button></CardContent></Card>;
  const prontos = lista.filter((b) => b.searched_at).length; const erros = lista.filter((b) => b.status === "erro").length; const semDados = lista.filter((b) => b.status === "sem_dados").length;

  return (
    <div className="space-y-4">
      {res && <p className="text-sm text-pm-muted">Condenação, absolvição e prisão lidas nas decisões. Só entra quem é certamente o alvo: CPF igual ou processo já confirmado na ficha. Toque no nome para abrir a ficha.</p>}
      {!res && canEdit && <Card><CardContent className="space-y-3 p-4">
        <div>
          <h2 className="font-bold">Buscar processos dos alvos</h2>
          <p className="text-sm text-pm-muted">Procura pelo CPF e pelo nome completo no diário oficial da Justiça (CNJ). Só processos criminais. Com o CPF igual, o processo entra na ficha sozinho. Quando só o nome confere, você decide.</p>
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

      {!res && !homonimos && nHomonimos > 0 && <Card><CardContent className="flex flex-wrap items-center gap-3 p-4"><div className="min-w-0 flex-1 basis-60"><p className="font-bold">Possíveis homônimos</p><p className="text-sm text-pm-muted">{nHomonimos.toLocaleString("pt-BR")} decisões em que só o nome confere. Podem ser de outra pessoa.</p></div><Button variant="outline" disabled={Boolean(busy)} onClick={verHomonimos}>{busy === "homonimos" && <Loader2 className="animate-spin" />}{busy === "homonimos" ? "Carregando…" : "Ver a lista"}</Button></CardContent></Card>}

      {(res ? comDesfecho.length : processos.length) > 0 && <>
        {res && <div role="group" aria-label="Resultado" className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
          {([["", "Todos"], ...Object.entries(TIPO_NOME), ...Object.entries(PRISAO_NOME), ["custodia", "Audiência de custódia"], ["ler", "Precisa ler"]] as [Filtro, string][]).map(([k, l]) => [k, l, comDesfecho.filter((p) => doDesfecho(p, k)).length] as const).filter(([k, , n]) => n || !k).map(([k, l, n]) => (
            <button key={k} type="button" aria-pressed={desfecho === k} onClick={() => { setDesfecho(k); setFiltro(""); setLimite(30); }} className={`pm-tap min-h-10 rounded-sm border px-3 text-sm font-bold ${desfecho === k ? "border-pm-gold bg-pm-gold text-pm-black" : "border-pm-line bg-white text-pm-ink"}`}>{l} <span className="opacity-70">{n}</span></button>
          ))}
        </div>}
        {!res && <div role="group" aria-label="Tipo de publicação" className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
          {([["decisoes", "Decisões e sentenças"], ["falta", "Falta baixar"]] as [Tipo, string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tipo === k} onClick={() => { setTipo(k); setFiltro(""); setLimite(30); }} className={`pm-tap min-h-10 rounded-sm border px-3 text-sm font-bold ${tipo === k ? "border-pm-gold bg-pm-gold text-pm-black" : "border-pm-line bg-white text-pm-ink"}`}>{l} <span className="opacity-70">{processos.filter((p) => doTipo(p, k)).length}</span></button>
          ))}
        </div>}
        {!res && <div className="flex flex-wrap items-center gap-1.5">
          {([["", `Qualquer ${deTipo.length}`], ...ORDEM.filter(conta).map((k) => [k, `${SELO[k][0]} ${conta(k)}`])] as [Match | "", string][]).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={filtro === k} onClick={() => { setFiltro(k); setLimite(30); }} className={`pm-tap rounded-sm border px-2.5 py-1.5 text-xs font-bold ${filtro === k ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white text-pm-ink"}`}>{l}</button>
          ))}
        </div>}
        {!res && homonimos && <div className="flex gap-2 rounded-sm border border-status-late/30 bg-status-late/5 p-3 text-xs"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-late" /><p><b>Cuidado com homônimos.</b> Quando só o nome confere, leia o texto antes de confirmar. Ser citado num processo não quer dizer condenação.</p></div>}
        <div className="space-y-2">{vistos.slice(0, limite).map((p) => (res ? p : leia(p))).map((p) => <Linha key={p.key} p={p} onName={() => abrir(p)} total={buscas[p.authorId]?.total_name ?? null} busy={busy} canEdit={canEdit} onConfirm={() => confirmar(p)} onDiscard={() => descartar(p)} onOpen={() => abrirTribunal(p)} upload={canEdit && p.falta.length > 0 ? <SubirDecisoes size="sm" label="Subir a decisão" data={data} notify={notify} vinculos={vinculos} fixo={{ number: p.number, authorId: p.authorId }} /> : null} />)}
          {!vistos.length && <p className="rounded-sm border border-pm-line bg-white p-5 text-center text-sm text-pm-muted">Nada nesta lista. Veja as outras acima.</p>}</div>
        {vistos.length > limite && <div className="flex justify-center"><Button variant="outline" onClick={() => setLimite((n) => n + 30)}>Mostrar mais ({vistos.length - limite})</Button></div>}
      </>}
      {res ? !comDesfecho.length && <Card><CardContent className="p-6 text-center text-sm text-pm-muted">Nada encontrado até agora.</CardContent></Card> : !processos.length && !naFila && <Card><CardContent className="p-6 text-center text-sm text-pm-muted">{prontos ? "Nenhum processo esperando conferência." : "Nenhuma busca feita ainda. Escolha os alvos acima e toque em Buscar."}</CardContent></Card>}
      <p className="border-t border-pm-line pt-3 text-[11px] text-pm-muted">O diário traz só o que foi publicado; no TJMG, a cobertura é melhor de 2025 em diante. Processo cível, trâmite e aviso sem decisão não entram. Processo em segredo de justiça não aparece. CPF de outra pessoa é descartado. O que não for conferido em 90 dias sai da lista.</p>
    </div>
  );
}

function Linha({ p, onName, total, busy, canEdit, onConfirm, onDiscard, onOpen, upload }: { p: Processo; onName: () => void; total: number | null; busy: string; canEdit: boolean; onConfirm: () => void; onDiscard: () => void; onOpen: () => void; upload: ReactNode }) {
  const f = p.items[0]; const mine = busy === p.key;
  return (
    <Card><CardContent className="space-y-3 p-4">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <h3 className="font-bold leading-tight [overflow-wrap:anywhere]"><button type="button" title="Abrir a ficha" onClick={onName} className="pm-tap text-left underline decoration-pm-gold decoration-2 underline-offset-4 hover:text-pm-gold-dark">{p.name}</button></h3>
          <p className="text-sm">{frase(f.class_name)}</p>
          <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{p.number}, {f.tribunal}. {f.organ}</p>
        </div>
        <span className={`rounded-sm px-2 py-1 text-xs font-bold ${p.guardado ? "bg-pm-black text-white" : SELO[p.match][1]}`}>{p.guardado ? (p.match === "cpf" ? "CPF igual, na ficha" : "Confirmado na ficha") : SELO[p.match][0]}</span>
      </div>
      {!p.guardado && <p className="text-xs text-pm-muted">{p.notes.join(". ")}.{p.match === "nome" && total && total > 100 ? ` O diário tem ${total.toLocaleString("pt-BR")} publicações com esse nome; vieram as 100 mais recentes.` : ""}</p>}
      {p.resumo && <div className="rounded-sm border border-pm-gold bg-pm-gold-light/40 p-3"><LinhasResultado r={{ note: "", ...p.resumo }} /></div>}
      {p.talvez.length > 0 && <p className="flex gap-2 rounded-sm border border-pm-line p-2.5 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-pm-gold-dark" /><span>O texto cita {p.talvez.join(", ")}, mas não deixa claro se é deste alvo. Leia a decisão.</span></p>}
      {!p.guardado && p.pris.length > 0 && <ListaPrisoes eventos={p.pris} />}
      {!p.resumo && !p.talvez.length && p.sinais.length > 0 && <p className="flex gap-2 rounded-sm border border-pm-gold bg-pm-gold-light/40 p-2.5 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span><b>O texto cita {p.sinais.join(", ")}.</b> Leia para saber o que foi decidido e sobre quem.</span></p>}
      {p.decisoes.map((i) => <Decisao key={i.id} i={i} />)}
      {p.falta.length > 0 && <p className="flex gap-2 rounded-sm border border-pm-line p-2.5 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-pm-gold-dark" /><span>{avisoDeSentenca(p.falta[0]) ? `Saiu sentença (aviso de ${dia(p.falta[0].published_on)})` : `O tribunal julgou um recurso (aviso de ${dia(p.falta[0].published_on)})`}, mas o texto só está no site do tribunal. Baixe e envie aqui.</span></p>}
      <div className="flex flex-wrap gap-2">
        {canEdit && !p.guardado && <Button size="sm" variant="gold" disabled={Boolean(busy)} onClick={onConfirm}>{mine ? <Loader2 className="animate-spin" /> : <Check />}É este alvo, pôr na ficha</Button>}
        {canEdit && !p.guardado && <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={onDiscard}><Trash2 />Não é este alvo</Button>}
        <Button size="sm" variant="outline" onClick={onOpen}><ExternalLink />{p.falta.length ? "Baixar no tribunal" : "Conferir no tribunal"}</Button>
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
        <Gavel className="h-4 w-4 shrink-0 text-pm-gold-light" /><b className="text-base">{i.lido.ato === "aviso" || i.lido.ato === "despacho" ? "Publicação" : ATO_NOME[i.lido.ato]}</b><span className="text-sm text-white/80">{dia(i.published_on)}</span>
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
