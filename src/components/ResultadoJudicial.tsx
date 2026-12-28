import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Edit3, Upload, ExternalLink, FileText, RefreshCw, Gavel, Lock, LockOpen, Radio, Loader2, Plus, Trash2, TriangleAlert } from "lucide-react";
import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import { formatBR } from "../lib/dates";
import { CNJ } from "../lib/atos";
import { DEFINITIVO, DESFECHOS, ehProcesso, lerResultados, numeroDe, titulo, PRISAO_NOME, prisoesEm, type EventoPrisao, type Definitivo, type Desfecho, type Resultado } from "../lib/resultados";
import type { Author } from "../lib/domain";
import { lerDocs, pdfDoDocumento, type DocFicha, descricaoBaixada, gerarPdfDoProcesso, guardarNovosDoAlvo, lerPdf, preencherPeloPdf } from "../lib/guardarProcesso";
import { ehCriminal, lerCasos, lerListaPje, lerPacote, type Caso } from "../lib/pje";
import { cpfDoAlvo, formataCpf } from "../../supabase/functions/processos/regras";
import ajudante from "../lib/ajudantePje.js?raw";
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
const espera = (ms: number) => new Promise((ok) => window.setTimeout(ok, ms));
/** Busca este alvo na Justiça agora, sem esperar a rodada das 5h, e põe na ficha o que tiver o CPF dele. */
function Consultar({ author, data, onDone }: { author: Author; data: AppData; onDone: () => void }) {
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false); const [ultima, setUltima] = useState<string | null | undefined>(undefined);
  const vivo = useRef(true);
  const busca = async () => (await supabase.from("court_searches").select("status,searched_at,all_courts").eq("author_id", author.id).maybeSingle()).data as { status: string; searched_at: string | null; all_courts: boolean } | null;
  useEffect(() => { vivo.current = true; setMsg(""); setBusy(false); busca().then((b) => vivo.current && setUltima(b?.searched_at || null)); return () => { vivo.current = false; }; }, [author.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function consultar() {
    setBusy(true); setMsg("Buscando no diário oficial. Leva cerca de 1 minuto; pode continuar usando a ficha.");
    const fim = (t: string) => { if (vivo.current) { setMsg(t); setBusy(false); } };
    const { data: n, error } = await supabase.rpc("courts_enqueue", { p_authors: [author.id], p_all_courts: Boolean((await busca())?.all_courts) });
    if (error) return fim("Não foi possível consultar. Tente de novo.");
    let b = await busca();
    if (!n && b && !["fila", "buscando"].includes(b.status)) return fim("Consultado há menos de 1 hora. Tente mais tarde.");
    if (n) data.addAudit("Busca de processos", `Consultou a Justiça para o card: ${author.name}.`);
    for (let i = 0; i < 60 && b && ["fila", "buscando"].includes(b.status); i += 1) { await espera(4000); if (!vivo.current) return undefined; b = await busca(); }
    if (!vivo.current) return undefined;
    if (!b || ["fila", "buscando"].includes(b.status)) return fim("Ainda na fila. Abra a ficha de novo daqui a alguns minutos.");
    if (b.status === "sem_dados") return fim("Falta o CPF ou o nome completo no cadastro para consultar.");
    if (b.status === "erro") return fim("A Justiça não respondeu agora. Tente mais tarde.");
    setUltima(b.searched_at);
    try {
      const { entrou, conferir } = await guardarNovosDoAlvo(data, author.id);
      const resto = conferir ? ` ${conferir === 1 ? "Há 1 processo em que só o nome confere" : `Há ${conferir} processos em que só o nome confere`}: veja em Osint, Processos.` : "";
      fim(entrou ? `${entrou === 1 ? "1 processo com novidade entrou" : `${entrou} processos com novidade entraram`} na ficha. O resumo aparece em até 1 minuto.${resto}` : `Nada novo no diário.${resto}`);
      for (let i = 0; entrou && i < 5; i += 1) { await espera(18000); if (!vivo.current) return undefined; onDone(); }
    } catch (e) { console.error(e); fim("A consulta terminou, mas não foi possível pôr na ficha. Abra Osint, Processos."); }
    return undefined;
  }
  return <>
    <Button size="sm" variant="gold" disabled={busy} onClick={consultar}>{busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}{busy ? "Consultando…" : "Buscar no diário"}</Button>
    {(msg || ultima !== undefined) && <p role="status" className="order-last w-full text-xs text-pm-muted">{msg || (ultima ? `Última busca no diário: ${new Date(ultima).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}. Refeita todo dia às 5h.` : "Ainda não buscado no diário.")}</p>}
  </>;
}

/** Se está preso hoje: só os sistemas oficiais dizem. Copia o dado que cada um pede e abre o site; nada vai no endereço. */
function OndeConsultar({ author, onColar }: { author: Author; onColar?: () => void }) {
  const [msg, setMsg] = useState("");
  const cpf = cpfDoAlvo({ name: author.name, document: author.document, notes: author.notes });
  const rg = author.document.match(/\bRG\D{0,14}([\d.]{5,12})/i)?.[1].replace(/\D/g, "") || "";
  async function abrir(url: string, valor: string, dica: string) {
    // Copia antes de abrir: com a outra aba na frente, o navegador recusa a cópia.
    const copia = navigator.clipboard?.writeText(valor); window.open(url, "_blank", "noopener,noreferrer");
    try { if (!copia) throw new Error("sem cópia"); await copia; setMsg(dica); } catch { setMsg(`Use este dado na consulta: ${valor}`); }
  }
  return (
    <div className="rounded-sm border border-pm-line bg-pm-cream/60 p-3">
      <p className="text-sm font-bold">Conferir nos sistemas oficiais</p>
      <p className="text-xs text-pm-muted">O PJe lista todos os processos públicos. SIGPRI e BNMP dizem se está preso hoje: o diário mostra a ordem de soltura, não a saída da unidade.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" onClick={() => abrir("https://pje-consulta-publica.tjmg.jus.br/", cpf ? formataCpf(cpf) : author.name, cpf ? "CPF do alvo copiado. Cole no campo CPF: assim não vem homônimo." : "Nome copiado. Cole em Nome da Parte; pode vir homônimo.")}><ExternalLink />Processos (PJe)</Button>
        {onColar && <Button size="sm" variant="gold" onClick={onColar}><ClipboardPaste />Colar lista do PJe</Button>}
        <Button size="sm" variant="outline" onClick={() => abrir("http://www.portalsigpri.mg.gov.br/servicos/pesquisar-individuo/", rg || author.name, rg ? "RG do alvo copiado. O portal também pede o seu RG e CPF." : "Nome copiado. O portal pede também o nome da mãe e o nascimento.")}><ExternalLink />Unidade prisional (SIGPRI)</Button>
        <Button size="sm" variant="outline" onClick={() => abrir("https://portalbnmp.cnj.jus.br/", cpf ? formataCpf(cpf) : author.name, cpf ? "CPF do alvo copiado. Cole na busca." : "Nome do alvo copiado. Cole na busca.")}><ExternalLink />Mandados (BNMP)</Button>
      </div>
      {msg && <p role="status" className="mt-2 text-xs font-bold">{msg}</p>}
    </div>
  );
}

/** Favorito do navegador que junta a lista e as decisões da tela do PJe. Instala uma vez. */
function Ajudante() {
  const link = useRef<HTMLAnchorElement>(null); const [aberto, setAberto] = useState(false); const [msg, setMsg] = useState("");
  const codigo = useMemo(() => `javascript:${encodeURIComponent(ajudante)}`, []);
  useEffect(() => { link.current?.setAttribute("href", codigo); }, [codigo, aberto]); // o React não aceita endereço "javascript:"
  return (
    <div className="rounded-sm border border-pm-gold bg-pm-gold-light/40 p-3 text-sm">
      <p className="font-bold">Traga também as sentenças e decisões</p>
      <p className="mt-1">Com o ajudante no navegador, um clique na tela do PJe junta tudo: processos, sentenças e decisões. No computador.</p>
      <button type="button" aria-expanded={aberto} onClick={() => setAberto((v) => !v)} className="pm-tap mt-2 font-bold underline underline-offset-2">{aberto ? "Fechar" : "Instalar o ajudante (uma vez só)"}</button>
      {aberto && <div className="mt-3 space-y-3">
        <ol className="list-decimal space-y-2 pl-5">
          <li>Mostre a barra de favoritos do Chrome: <b>Ctrl+Shift+B</b>.</li>
          <li>Arraste este botão para a barra: <a ref={link} draggable onClick={(e) => { e.preventDefault(); setMsg("Não clique aqui: arraste o botão para a barra de favoritos."); }} className="ml-1 inline-flex cursor-grab items-center rounded-sm bg-pm-black px-3 py-2 font-bold text-white">Trazer do PJe</a></li>
          <li>No PJe, pesquise pelo CPF do alvo. Com a lista na tela, clique em <b>Trazer do PJe</b> nos favoritos.</li>
          <li>Espere terminar, toque em <b>Copiar tudo</b>, volte aqui e cole.</li>
        </ol>
        {msg && <p role="status" className="font-bold">{msg}</p>}
        <p className="text-xs">Não conseguiu arrastar? <button type="button" className="font-bold underline" onClick={async () => { try { await navigator.clipboard.writeText(codigo); setMsg("Código copiado. Crie um favorito novo e cole no campo do endereço (URL)."); } catch { setMsg("Não foi possível copiar."); } }}>Copie o código</button> e crie um favorito com ele no lugar do endereço.</p>
      </div>}
    </div>
  );
}
/** Sentenças e decisões do PJe: abre em PDF na hora. */
function DocsPje({ docs, author, data }: { docs: DocFicha[]; author: Author; data: AppData }) {
  const [abrindo, setAbrindo] = useState("");
  async function abrir(d: DocFicha) {
    const aba = window.open("", "_blank"); setAbrindo(d.id); // abre já no toque: depois o navegador bloqueia
    try { const url = URL.createObjectURL(await pdfDoDocumento(data, author.name, d.id)); if (aba) aba.location.href = url; else window.location.assign(url); window.setTimeout(() => URL.revokeObjectURL(url), 600000); }
    catch (e) { console.error(e); aba?.close(); window.alert("Não foi possível abrir este documento. Tente de novo."); }
    setAbrindo("");
  }
  return <>{docs.map((d) => <button key={d.id} type="button" disabled={Boolean(abrindo)} onClick={() => abrir(d)} className={`pm-tap inline-flex min-h-9 items-center gap-1.5 rounded-sm border px-2.5 text-xs font-bold ${/^Senten|^Ac/.test(d.doc_type) ? "border-pm-black bg-pm-black text-white" : "border-pm-line bg-white hover:border-pm-gold"}`}>{abrindo === d.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4 shrink-0 text-pm-gold" />}{d.doc_type}{d.published_on ? ` ${formatBR(d.published_on)}` : ""}</button>)}</>;
}

/** A pessoa pesquisa no PJe (que barra robô), copia os resultados e cola aqui. */
function ColarPje({ author, data, open, onClose, onSaved }: { author: Author; data: AppData; open: boolean; onClose: () => void; onSaved: (n: number, decisoes: number) => void }) {
  const [texto, setTexto] = useState(""); const [porCpf, setPorCpf] = useState<boolean | null>(null); const [fora, setFora] = useState<Set<string>>(new Set()); const [erro, setErro] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setTexto(""); setPorCpf(null); setFora(new Set()); setErro(""); } }, [open]);
  const pacote = useMemo(() => lerPacote(texto), [texto]); const lidos = useMemo(() => pacote?.lista || lerListaPje(texto), [texto, pacote]); const crim = lidos.filter(ehCriminal); const civeis = lidos.length - crim.length;
  const cpfFicha = cpfDoAlvo({ name: author.name, document: author.document, notes: author.notes }); const cpfLista = (pacote?.cpf || "").replace(/\D/g, "");
  const outroCpf = Boolean(cpfFicha && cpfLista && cpfFicha !== cpfLista);
  useEffect(() => { if (cpfLista && !outroCpf) { setPorCpf(true); setFora(new Set()); } }, [cpfLista, outroCpf]);
  const decisoes = (pacote?.docs || []).filter((d) => d.type !== "Movimentação");
  // Pelo CPF, todos são dele. Pelo nome, a pessoa marca um por um.
  const como = (cpf: boolean) => { setPorCpf(cpf); setFora(cpf ? new Set() : new Set(crim.map((p) => p.number))); };
  const marcados = crim.filter((p) => !fora.has(p.number));
  async function salvar() {
    if (porCpf === null) { setErro("Diga como você pesquisou no PJe."); return; }
    setBusy(true); setErro("");
    const { data: n, error } = await supabase.rpc("courts_cases_save", { p_author: author.id, p_cases: marcados.map((p) => ({ number: p.number, class: p.class, subject: p.subject, parties: p.parties, move: p.move, moveOn: p.moveOn })), p_by_cpf: porCpf });
    setBusy(false);
    if (error) { setErro("Não foi possível guardar. Tente de novo."); return; }
    const sim = new Set(marcados.map((p) => p.number)); const docs = (pacote?.docs || []).filter((d) => sim.has(d.number));
    // Em partes: decisão é texto longo.
    for (let i = 0; i < docs.length; i += 15) { setBusy(true); const { error: e2 } = await supabase.rpc("courts_docs_save", { p_author: author.id, p_docs: docs.slice(i, i + 15) }); setBusy(false); if (e2) { setErro("Os processos entraram, mas parte das decisões não. Toque em Guardar de novo."); return; } }
    await data.addAudit("Processos do PJe", `Guardou ${n} processo(s) do PJe no card: ${author.name}.`);
    onSaved(Number(n) || 0, decisoes.filter((d) => sim.has(d.number)).length); onClose();
  }
  return (
    <Modal open={open} onClose={onClose} title={author.name} eyebrow="Colar lista do PJe"
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button><Button variant="gold" disabled={busy || !marcados.length || outroCpf} onClick={salvar}>{busy && <Loader2 className="animate-spin" />}{marcados.length === 1 ? "Guardar 1 processo" : `Guardar ${marcados.length} processos`}</Button></>}>
      <div className="space-y-4">
        {!lidos.length && <Ajudante />}
        <label className="block text-sm"><span className="mb-1 block font-bold">Resultados do PJe</span>
          <textarea value={texto} onChange={(e) => { setTexto(e.target.value); setPorCpf(null); setErro(""); }} rows={lidos.length ? 3 : 7} placeholder="Cole aqui (Ctrl+V) o que o ajudante copiou, ou só a lista de processos selecionada com o mouse." className="w-full rounded-sm border border-pm-line bg-white p-3 text-sm outline-none focus:border-pm-gold" /></label>
        {texto.trim() && !lidos.length && <p className="text-sm font-bold text-status-late">Nenhum número de processo neste texto. Copie a lista de resultados do PJe.</p>}
        {outroCpf && <p role="alert" className="text-sm font-bold text-status-late">Esta lista é do CPF {pacote!.cpf}, diferente do CPF desta ficha ({formataCpf(cpfFicha!)}). Abra a ficha certa ou corrija o cadastro.</p>}
        {pacote && !outroCpf && <p className="rounded-sm border border-pm-gold bg-pm-gold-light/40 p-3 text-sm font-bold">{crim.length} processos e {decisoes.length === 1 ? "1 decisão" : `${decisoes.length} decisões`}{cpfLista ? `, pesquisados pelo CPF ${cpfFicha ? "desta ficha" : pacote.cpf}` : ""}.{pacote.mais ? ` Outras ${pacote.mais} decisões ficaram de fora por serem muitas no mesmo processo.` : ""}</p>}
        {crim.length > 0 && !cpfLista && <div role="group" aria-label="Como pesquisou"><p className="mb-1 text-sm font-bold">Como você pesquisou no PJe?</p>
          <div className="flex flex-wrap gap-1.5">{([[true, "Pelo CPF"], [false, "Pelo nome"]] as [boolean, string][]).map(([v, l]) => <button key={l} type="button" aria-pressed={porCpf === v} onClick={() => como(v)} className={`pm-tap min-h-10 rounded-sm border px-3 text-sm font-bold ${porCpf === v ? "border-pm-gold bg-pm-gold text-pm-black" : "border-pm-line bg-white"}`}>{l}</button>)}</div>
          {porCpf === false && <p className="mt-2 flex gap-1.5 text-xs font-bold"><TriangleAlert className="h-4 w-4 shrink-0 text-pm-gold-dark" />Pode haver homônimo. Marque só os que você confirmou que são deste alvo.</p>}</div>}
        {porCpf !== null && !outroCpf && <ul className="divide-y divide-pm-line rounded-sm border border-pm-line bg-white">{crim.map((p) => <li key={p.number}><label className="flex cursor-pointer gap-3 p-2.5 text-sm">
          <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[#9B8A5C]" checked={!fora.has(p.number)} onChange={() => setFora((s) => { const n = new Set(s); if (!n.delete(p.number)) n.add(p.number); return n; })} />
          <span className="min-w-0"><b className="block [overflow-wrap:anywhere]">{p.subject || p.class}</b><span className="block text-xs text-pm-muted [overflow-wrap:anywhere]">{p.number}{p.subject && p.class ? `, ${p.class.toLocaleLowerCase("pt-BR")}` : ""}</span>{p.move && <span className="block text-xs">{p.move}{p.moveOn ? ` (${formatBR(p.moveOn)})` : ""}</span>}</span></label></li>)}</ul>}
        {civeis > 0 && <p className="text-xs text-pm-muted">{civeis === 1 ? "1 processo cível ficou de fora." : `${civeis} processos cíveis ficaram de fora.`}</p>}
        {erro && <p role="alert" className="text-sm font-bold text-status-late">{erro}</p>}
      </div>
    </Modal>
  );
}

/** Os processos na mesma disposição da consulta pública do TJMG, com o PDF e o resultado de cada um. */
function TabelaPje({ casos, resultados, author, data, podeEditar, onMudou, onTirar, pdf, docs: decis }: { docs: DocFicha[]; casos: Caso[]; resultados: Resultado[]; author: Author; data: AppData; podeEditar: boolean; onMudou: () => void; onTirar: (c: Caso) => void; pdf: (c: Caso) => React.ReactNode[] }) {
  const input = useRef<HTMLInputElement>(null); const alvo = useRef<Caso | null>(null);
  const [busy, setBusy] = useState(""); const [msg, setMsg] = useState<{ ok: boolean; t: string }[]>([]);
  const [soAndamento, setSo] = useState(false);
  const res = new Map(resultados.map((r) => [r.process_number, r])); const arquivado = (c: Caso) => /arquivado definitivamente/i.test(c.last_move);
  const lista = casos.filter((c) => !soAndamento || !arquivado(c));
  const escolher = (c: Caso | null) => { alvo.current = c; input.current?.click(); };
  async function subir(files: File[]) {
    const fixo = alvo.current; const out: { ok: boolean; t: string }[] = []; setMsg([]);
    for (const [i, file] of files.entries()) {
      setBusy(files.length > 1 ? `Lendo ${i + 1} de ${files.length}…` : "Lendo o PDF…");
      const lido = await lerPdf(file); const numero = lido.numero || fixo?.process_number || "";
      const caso = casos.find((c) => c.process_number === numero);
      if (!caso || (fixo && fixo.process_number !== numero)) { out.push({ ok: false, t: `${file.name}: ${numero ? `é do processo ${numero}, que não é ${fixo ? "este" : "desta lista"}` : "não achei o número do processo. Envie pelo botão do próprio processo"}.` }); continue; }
      const nome = `${lido.ato === "aviso" ? "Documento" : lido.ato} ${numero}.pdf`;
      const ok = await data.uploadAuthorFile(author, new File([file], nome.charAt(0).toUpperCase() + nome.slice(1), { type: "application/pdf" }), "report", { silent: true, noAudit: true, description: descricaoBaixada(lido.ato, numero) });
      if (!ok) { out.push({ ok: false, t: `${file.name}: não foi possível guardar. Tente de novo.` }); continue; }
      const leu = await preencherPeloPdf(author, numero, caso.class_name, lido).catch(() => "");
      out.push({ ok: Boolean(leu), t: `${numero}: ${leu ? `li "${leu}". Confira.` : lido.texto.length < 200 ? "PDF guardado. É imagem, sem texto para ler: preencha em Adicionar." : "PDF guardado. Não traz condenação, absolvição nem prisão clara deste alvo."}` });
    }
    if (out.length) await data.addAudit("Decisão anexada", `Anexou ${files.length} documento(s) judicial(is) no card: ${author.name}.`);
    setBusy(""); setMsg(out); onMudou();
  }
  async function abrir(numero: string) { const c = navigator.clipboard?.writeText(numero); window.open("https://pje-consulta-publica.tjmg.jus.br/", "_blank", "noopener,noreferrer"); try { await c; setMsg([{ ok: true, t: `Número ${numero} copiado. Cole no campo Processo do PJe.` }]); } catch { setMsg([{ ok: true, t: `Procure pelo processo ${numero}.` }]); } }
  return (
    <div className="overflow-hidden rounded-sm border border-pm-black">
      <div className="flex flex-wrap items-center gap-2 bg-pm-black px-3 py-2 text-white">
        <p className="min-w-0 flex-1 basis-40 text-sm font-bold">Processos no TJMG ({casos.length})</p>
        <button type="button" aria-pressed={soAndamento} onClick={() => setSo((v) => !v)} className="pm-tap rounded-sm border border-white/40 px-2 py-1 text-xs font-bold">{soAndamento ? "Mostrar arquivados" : "Esconder arquivados"}</button>
        {podeEditar && <Button size="sm" variant="gold" disabled={Boolean(busy)} onClick={() => escolher(null)}>{busy ? <Loader2 className="animate-spin" /> : <Upload />}{busy || "Subir decisões"}</Button>}
        <input ref={input} type="file" accept="application/pdf,.pdf" multiple className="hidden" onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ""; if (f.length) subir(f); }} />
      </div>
      {msg.length > 0 && <ul role="status" className="space-y-1 border-b border-pm-line bg-pm-gold-light/40 px-3 py-2 text-sm">{msg.map((m, i) => <li key={i} className={`[overflow-wrap:anywhere] ${m.ok ? "font-bold" : ""}`}>{m.t}</li>)}</ul>}
      <div className="hidden grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 border-b border-pm-line px-3 py-2 text-xs font-bold text-pm-muted sm:grid"><span>Processo</span><span>Última movimentação</span></div>
      <ul className="divide-y divide-pm-line">{lista.map((c, i) => { const r = res.get(c.process_number); const docs = pdf(c); return (
        <li key={c.id} className={`grid gap-x-4 gap-y-2 px-3 py-3 text-sm sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] ${i % 2 ? "" : "bg-pm-sand/30"}`}>
          <div className="min-w-0">
            <p className="text-xs [overflow-wrap:anywhere]">[CRIMINAL] {c.class_name}</p>
            <button type="button" title="Copiar o número e abrir o PJe" onClick={() => abrir(c.process_number)} className="pm-tap text-left font-bold underline decoration-pm-gold decoration-2 underline-offset-2 [overflow-wrap:anywhere]">{c.process_number}{c.subject ? ` - ${c.subject}` : ""}</button>
            {c.parties && <p className="text-xs text-pm-muted [overflow-wrap:anywhere]">{c.parties}</p>}
            {r && <p className={`mt-1.5 inline-block rounded-sm px-2 py-1 text-xs font-bold ${r.outcome === "condenado" ? "bg-pm-black text-white" : "bg-pm-gold-light text-pm-black"}`}>{r.outcome === "andamento" && r.prison ? r.prison : titulo(r)}</p>}
          </div>
          <div className="min-w-0">
            <p className="[overflow-wrap:anywhere]"><span className="font-bold text-pm-muted sm:hidden">Última movimentação: </span>{c.last_move || "Não informada"}{c.last_move_on ? ` (${formatBR(c.last_move_on)})` : ""}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5"><DocsPje docs={decis.filter((d) => d.process_number === c.process_number)} author={author} data={data} />{docs}
              {podeEditar && <button type="button" disabled={Boolean(busy)} onClick={() => escolher(c)} className="pm-tap inline-flex min-h-9 items-center gap-1.5 rounded-sm border border-dashed border-pm-line bg-white px-2.5 text-xs font-bold hover:border-pm-gold"><Upload className="h-4 w-4 text-pm-gold-dark" />{docs.length || decis.some((d) => d.process_number === c.process_number) ? "Subir outra" : "Subir decisão"}</button>}
              {podeEditar && <button type="button" aria-label="Tirar processo" title="Tirar da ficha" onClick={() => onTirar(c)} className="grid h-9 w-9 place-items-center rounded-sm text-pm-muted hover:bg-red-50 hover:text-status-late"><Trash2 className="h-4 w-4" /></button>}</div>
          </div>
        </li>); })}</ul>
      <p className="border-t border-pm-line px-3 py-2 text-xs text-pm-muted">Lista do PJe de {formatBR(casos.reduce((m, c) => (c.seen_at > m ? c.seen_at : m), "").slice(0, 10))}. Para atualizar a movimentação, cole a lista de novo.</p>
    </div>
  );
}

/** Os trechos das decisões de prisão e soltura, só quando a pessoa abre. */
function Historico({ author }: { author: Author }) {
  const [ev, setEv] = useState<PrisaoLida[] | null>(null); const [falhou, setFalhou] = useState(false);
  async function ler() {
    if (ev) return;
    const { data: rows, error } = await supabase.from("court_findings").select("process_number,class_name,organ,published_on,body").eq("author_id", author.id).eq("status", "confirmado");
    if (error) { setFalhou(true); return; }
    const vistos = new Set<string>(); setFalhou(false);
    setEv((rows || []).flatMap((r: any) => prisoesEm(author.name, r.class_name || "", r.organ || "", r.body || "").map((e) => ({ ...e, publicado: r.published_on || "", processo: r.process_number })))
      .sort((a, b) => (b.data || b.publicado).localeCompare(a.data || a.publicado))
      .filter((e) => { const k = `${e.processo}|${e.tipo}|${e.data || e.publicado}`; if (vistos.has(k)) return false; vistos.add(k); return true; }));
  }
  return <details className="group" onToggle={(e) => { if (e.currentTarget.open) ler(); }}>
    <summary className="cursor-pointer list-none rounded-sm border border-pm-line px-3 py-2 text-sm font-bold"><span className="mr-1 inline-block transition group-open:rotate-90">▸</span>Ver prisões e solturas nas decisões</summary>
    <div className="mt-2">{falhou ? <p className="text-sm">Não foi possível carregar. Feche e abra de novo.</p> : !ev ? <p className="text-sm text-pm-muted">Carregando…</p> : ev.length ? <ListaPrisoes eventos={ev} /> : <p className="text-sm text-pm-muted">Nenhuma decisão de prisão ou soltura publicada.</p>}</div>
  </details>;
}

/** Bloco da ficha: o resumo de cada processo e, embaixo, o PDF dele. */
export function SituacaoJudicial({ author, data }: { author: Author; data: AppData }) {
  const canEdit = data.permissions.edit;
  const [rs, setRs] = useState<Resultado[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [registro, setRegistro] = useState<Registro | null>(null);
  const [casos, setCasos] = useState<Caso[]>([]); const [docs, setDocs] = useState<DocFicha[]>([]); const [colar, setColar] = useState(false); const [aviso, setAviso] = useState("");
  const load = useCallback(() => Promise.all([lerResultados(author.id), lerCasos(author.id), lerDocs(author.id)]).then(([r, c, d]) => { setRs(r); setCasos(c); setDocs(d); setFalhou(false); }).catch(() => setFalhou(true)), [author.id]);
  useEffect(() => { setRs(null); setCasos([]); setDocs([]); setAviso(""); load(); }, [load]);
  // Depois de colar, o robô leva cerca de 1 minuto: atualiza sozinho.
  useEffect(() => { if (!aviso) return undefined; const t = window.setInterval(load, 25000); const f = window.setTimeout(() => window.clearInterval(t), 240000); return () => { window.clearInterval(t); window.clearTimeout(f); }; }, [aviso, load]);
  const pdfs = data.authorReports.filter((r) => r.authorId === author.id && ehProcesso(r));
  const lista = [...(rs || [])].sort((a, b) => PESO[a.outcome] - PESO[b.outcome] || (b.decided_on || "").localeCompare(a.decided_on || ""));
  const usados = new Set(lista.map((r) => r.process_number));
  const noPje = new Map(casos.map((c) => [c.process_number, c]));
  const outros = rs ? pdfs.filter((p) => !usados.has(numeroDe(p)) && !noPje.has(numeroDe(p))) : [];
  const [gerando, setGerando] = useState("");
  async function gerar(numero: string) {
    setGerando(numero); const ok = await gerarPdfDoProcesso(data, author.id, numero).catch(() => false); setGerando("");
    if (!ok) window.alert("O diário não tem o texto desta decisão. Baixe no PJe e use Subir.");
  }
  const podeColar = canEdit && data.canView("osint");
  async function tirar(c: Caso) {
    if (!window.confirm(`Tirar o processo ${c.process_number} desta ficha?`)) return;
    const { error } = await supabase.from("court_cases").delete().eq("id", c.id);
    if (error) { window.alert("Não foi possível tirar. Tente de novo."); return; }
    await data.addAudit("Processos do PJe", `Tirou o processo ${c.process_number} do card: ${author.name}.`); load();
  }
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
        {canEdit && data.canView("osint") && <Consultar key={author.id} author={author} data={data} onDone={load} />}
        {canEdit && <Button size="sm" onClick={() => setRegistro({ authorId: author.id, name: author.name })}><Plus />Adicionar</Button>}
      </div>
      {falhou ? <p className="text-sm">Não foi possível carregar. <button type="button" className="font-bold underline" onClick={load}>Tentar de novo</button></p>
        : !rs ? <p className="text-sm text-pm-muted">Carregando…</p>
        : <div className="space-y-2">
          {aviso && <p role="status" className="text-sm font-bold">{aviso}</p>}
          {!lista.length && !casos.length && <p className="text-sm text-pm-muted">O diário não publicou decisão deste alvo. <b className="text-pm-ink">Isso não quer dizer que ele não tenha processo:</b> réu atendido pela Defensoria ou citado só pelas iniciais não aparece. Confira no PJe.</p>}
          {lista.map((r) => { const meus = pdfs.filter((p) => numeroDe(p) === r.process_number); return (
            <div key={r.id} className={`flex items-start gap-1 rounded-sm border p-3 ${r.outcome === "condenado" ? "border-pm-black" : "border-pm-line"}`}>
              <div className="min-w-0 flex-1">
                <LinhasResultado r={r} />
                <p className="mt-1 text-xs text-pm-muted [overflow-wrap:anywhere]">Processo {r.process_number}{r.court ? `, ${r.court}` : ""}{r.decided_on ? `, ${formatBR(r.decided_on)}` : ""}{r.final === "sim" ? ". Transitou em julgado" : ""}</p>
                {meus.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{meus.map((p) => <Pdf key={p.id} p={p} label={meus.length > 1 ? `PDF de ${formatBR(p.createdAt.slice(0, 10))}` : "PDF da decisão"} />)}</div>}
                {docs.some((d) => d.process_number === r.process_number) && <div className="mt-2 flex flex-wrap gap-1.5"><DocsPje docs={docs.filter((d) => d.process_number === r.process_number)} author={author} data={data} /></div>}
                {!meus.length && !docs.some((d) => d.process_number === r.process_number) && r.auto && podeColar && <Button className="mt-2" size="sm" variant="outline" disabled={Boolean(gerando)} onClick={() => gerar(r.process_number)}>{gerando === r.process_number ? <Loader2 className="animate-spin" /> : <FileText />}Gerar PDF da decisão</Button>}
              </div>
              {canEdit && <button type="button" aria-label="Editar" title="Editar" onClick={() => setRegistro({ authorId: author.id, name: author.name, atual: r })} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-pm-line/40"><Edit3 className="h-4 w-4" /></button>}
              {canEdit && <button type="button" aria-label="Apagar" title="Apagar" onClick={() => apagar(r)} className="grid h-9 w-9 shrink-0 place-items-center rounded-sm text-pm-muted hover:bg-red-50 hover:text-status-late"><Trash2 className="h-4 w-4" /></button>}
            </div>); })}
          {data.canView("osint") && lista.length > 0 && <Historico key={`h${author.id}`} author={author} />}
          {casos.length > 0 && <TabelaPje casos={casos} resultados={rs} author={author} data={data} podeEditar={canEdit} onMudou={load} onTirar={tirar} docs={docs} pdf={(c) => pdfs.filter((p) => numeroDe(p) === c.process_number).map((p) => <Pdf key={p.id} p={p} label={/baixada/.test(p.description || "") ? (p.description || "").replace(/^Processo judicial:\s*/i, "").split(" baixada")[0] : "PDF do diário"} />)} />}
          <OndeConsultar key={`o${author.id}`} author={author} onColar={podeColar ? () => setColar(true) : undefined} />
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
      <ColarPje author={author} data={data} open={colar} onClose={() => setColar(false)} onSaved={(n, d) => { setAviso(d ? `${n} processos e ${d === 1 ? "1 decisão guardados" : `${d} decisões guardados`}. O resumo aparece aqui em até 1 minuto.` : `${n === 1 ? "1 processo guardado" : `${n} processos guardados`}. Para vir também as decisões, use o ajudante em "Colar lista do PJe".`); load(); }} />
    </div>
  );
}
