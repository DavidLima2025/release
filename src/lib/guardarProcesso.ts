import { supabase } from "../supabase";
import type { AppData } from "../hooks/useAppData";
import type { ReportImage } from "./report/model";
import { ATO_NOME, ATO_ORDEM, CNJ, ehDecisao, lerAto, type Leitura } from "./atos";
import { DESFECHOS, decideAlgo, resumirDecisao, resumirProcesso, soAviso, titulo } from "./resultados";

export type Publicado = { id: string; author_id: string; process_number: string; tribunal: string; organ: string; class_name: string; doc_type: string; published_on: string | null; parties: { nome: string; polo: string }[]; link: string | null; match: "cpf" | "dados" | "nome" | "diverge"; match_notes: string[]; body: string; lido: Leitura };
const COLS = "id,author_id,process_number,tribunal,organ,class_name,doc_type,published_on,parties,link,match,match_notes,body";
const lido = (x: any): Publicado => ({ ...x, parties: x.parties || [], match_notes: x.match_notes || [], body: x.body || "", lido: lerAto(x.doc_type || "", x.body || "") });
const dia = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "sem data");
/** O diário manda classes em caixa alta com acento quebrado ("INQUéRITO"). */
export const frase = (s: string) => { const t = (s || "").toLocaleLowerCase("pt-BR"); return t.charAt(0).toLocaleUpperCase("pt-BR") + t.slice(1); };

/** Gera o PDF do processo, anexa na ficha e só então marca as publicações como deste alvo. */
export async function guardarProcesso(data: AppData, authorId: string, items: Publicado[]): Promise<boolean> {
  const author = data.authors.find((a) => a.id === authorId);
  if (!author || !items.length) return false;
  const [{ renderProcesso }, { loadImage }] = await Promise.all([import("./report/processo"), import("../hooks/useInvestigations")]);
  const decisoes = items.filter((x) => decideAlgo(author.name, x)).sort((x, y) => ATO_ORDEM.indexOf(x.lido.ato) - ATO_ORDEM.indexOf(y.lido.ato) || (y.published_on || "").localeCompare(x.published_on || ""));
  const f = items[0]; const melhor = items.find((x) => x.match === "cpf") || items.find((x) => x.match === "dados") || f;
  const bytes = await renderProcesso({
    logo: (await loadImage("/logo-si.png", true)) as ReportImage | undefined, target: author.name, number: f.process_number, tribunal: f.tribunal, className: frase(f.class_name), organ: f.organ, check: [...melhor.match_notes],
    parties: [...new Set(items.flatMap((i) => i.parties.map((x) => x.nome)).filter(Boolean))].slice(0, 20),
    signals: [...new Set(items.flatMap((x) => x.lido.sinais))],
    publications: (decisoes.length ? decisoes : items).map((i) => ({ date: dia(i.published_on), type: i.lido.ato === "aviso" ? frase(i.doc_type) : ATO_NOME[i.lido.ato], decision: ehDecisao(i.lido.ato), missing: i.lido.falta, organ: i.organ, body: i.body, link: i.link || "" })),
    generatedBy: data.currentUser?.warName || data.currentUser?.name || "", generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
  });
  const file = new File([bytes as BlobPart], `Processo ${f.process_number}.pdf`, { type: "application/pdf" });
  const ok = await data.uploadAuthorFile(author, file, "report", { silent: true, noAudit: true, description: `Processo judicial: ${frase(f.class_name)}, ${f.tribunal}, ${decisoes.length ? `${decisoes.length} decisão(ões)` : "sem decisão publicada"}` });
  if (!ok) return false;
  const { error } = await supabase.rpc("courts_decide", { p_ids: items.map((i) => i.id), p_confirm: true });
  return !error;
}

/** Depois da busca de um alvo: põe na ficha os processos com CPF igual (ou que já eram dele). Devolve quantos entraram e quantos dependem de conferência. */
export async function guardarNovosDoAlvo(data: AppData, authorId: string) {
  const [novos, conf] = await Promise.all([
    supabase.from("court_findings").select(COLS).eq("author_id", authorId).eq("status", "novo").limit(1000),
    supabase.from("court_findings").select("process_number").eq("author_id", authorId).eq("status", "confirmado").limit(1000)]);
  if (novos.error || conf.error) throw novos.error || conf.error;
  const dele = new Set((conf.data || []).map((x: any) => x.process_number as string));
  const grupos = new Map<string, Publicado[]>();
  for (const x of (novos.data || []) as any[]) grupos.set(x.process_number, [...(grupos.get(x.process_number) || []), lido(x)]);
  let entrou = 0; let conferir = 0;
  for (const [num, items] of grupos) {
    if (!dele.has(num) && !items.some((x) => x.match === "cpf")) { conferir += 1; continue; }
    if (!(await guardarProcesso(data, authorId, items))) throw new Error("não guardou");
    entrou += 1;
  }
  return { entrou, conferir };
}

/** Decisão que chegou pelo número do processo ainda não tem PDF na ficha: gera na hora. */
export async function gerarPdfDoProcesso(data: AppData, authorId: string, numero: string) {
  const { data: rows, error } = await supabase.from("court_findings").select(COLS).eq("author_id", authorId).eq("process_number", numero).eq("status", "confirmado").order("published_on", { ascending: false });
  if (error || !rows?.length) return false;
  return guardarProcesso(data, authorId, (rows as any[]).map(lido));
}

/** Texto de um PDF do tribunal, com o número do processo e a data da assinatura. */
export async function lerPdf(file: File) {
  const { extractPdfItems } = await import("./pdf");
  let texto = "";
  try { texto = (await extractPdfItems(file)).map((x) => x.str).join(" ").replace(/\s+/g, " ").trim(); } catch { /* protegido ou digitalizado */ }
  const d = texto.match(/(\d{2})\/(\d{2})\/(\d{4}) \d{2}:\d{2}(?::\d{2})?/);
  return { texto, numero: texto.match(CNJ)?.[0] || file.name.match(CNJ)?.[0] || "", assinado: d ? `${d[3]}-${d[2]}-${d[1]}` : "", ato: lerAto(file.name, texto).ato };
}
/** Lê a decisão enviada e preenche a Situação judicial. Devolve o que entendeu, ou vazio. */
export async function preencherPeloPdf(author: { id: string; name: string }, numero: string, classe: string, pdf: { texto: string; assinado: string }): Promise<string> {
  if (pdf.texto.length < 200) return "";
  const lido = resumirProcesso(author.name, [{ class_name: classe || "AÇÃO PENAL", organ: "", published_on: pdf.assinado || null, body: pdf.texto }]); const r = soAviso(lido) ? null : lido; // "segue em anexo" não é o resultado
  if (!r) return "";
  const { data: tem } = await supabase.from("court_outcomes").select("id,outcome,crime,penalty,regime,prison,decided_on,court,hidden").eq("author_id", author.id).eq("process_number", numero).maybeSingle();
  const v = tem as any;
  // Decisão sobre prisão não apaga a sentença que já está na ficha; sentença nova vale mais.
  if (v && !v.hidden && v.outcome !== "andamento" && r.outcome === "andamento") {
    if (!r.prison || (r.decided_on || pdf.assinado || "") < (v.decided_on || "")) return "";
    const { error } = await supabase.from("court_outcomes").update({ prison: r.prison }).eq("id", v.id);
    return error ? "" : r.prison;
  }
  const row = { author_id: author.id, process_number: numero, outcome: r.outcome, final: r.final, crime: r.crime || v?.crime || "", penalty: r.outcome === "condenado" ? r.penalty : "", regime: r.outcome === "condenado" ? r.regime : "", prison: r.prison || v?.prison || "", note: r.note, decided_on: r.decided_on || pdf.assinado || null, court: r.court || v?.court || "", auto: false, hidden: false };
  const { error } = await supabase.from("court_outcomes").upsert(row, { onConflict: "author_id,process_number" });
  return error ? "" : [r.outcome === "andamento" ? r.prison || DESFECHOS.andamento : titulo(r), r.crime].filter(Boolean).join(", ");
}
export const descricaoBaixada = (ato: Leitura["ato"], numero: string) => `Processo judicial: ${ato === "aviso" ? "Documento" : ATO_NOME[ato]} baixada do tribunal${numero ? `, ${numero}` : ""}`;

export type DocFicha = { id: string; process_number: string; doc_type: string; published_on: string | null; organ: string; class_name: string; resumo: string };
const lidas = new Map<string, string>(); // a decisão não muda: lê uma vez só
/** Documentos do PJe deste alvo, cada um com o que o juiz decidiu em uma linha. */
export async function lerDocs(authorId: string, nome: string): Promise<DocFicha[]> {
  const { data, error } = await supabase.from("court_findings").select("id,process_number,doc_type,published_on,organ,class_name,parties,body").eq("author_id", authorId).eq("status", "confirmado").like("source_id", "pje-%").neq("doc_type", "Movimentação").order("published_on", { ascending: false });
  if (error) return []; // sem a aba Osint não vê as decisões
  return ((data || []) as any[]).map(({ body, parties, ...d }) => {
    let resumo = lidas.get(`${d.id}|${nome}`);
    if (resumo === undefined) { try { resumo = resumirDecisao(nome, { ...d, body: body || "", parties }); } catch (e) { console.error(e); resumo = ""; } lidas.set(`${d.id}|${nome}`, resumo); }
    return { ...d, resumo };
  });
}
/** Monta o PDF de uma decisão na hora, a partir do texto guardado. */
export async function pdfDoDocumento(data: AppData, alvo: string, id: string): Promise<Blob> {
  const { data: x, error } = await supabase.from("court_findings").select(COLS).eq("id", id).single();
  if (error || !x) throw error || new Error("sem documento");
  const i = lido(x);
  const [{ renderProcesso }, { loadImage }] = await Promise.all([import("./report/processo"), import("../hooks/useInvestigations")]);
  const bytes = await renderProcesso({
    logo: (await loadImage("/logo-si.png", true)) as ReportImage | undefined, target: alvo, number: i.process_number, tribunal: i.tribunal, className: frase(i.class_name), organ: i.organ, check: [], parties: i.parties.map((p) => p.nome).slice(0, 20), signals: [],
    source: "Fonte: consulta pública do PJe do TJMG. Texto do documento publicado pelo tribunal; não substitui a cópia assinada. Confira a situação atual no tribunal.",
    publications: [{ date: dia(i.published_on), type: i.doc_type, decision: true, missing: false, organ: "", body: i.body, link: "" }],
    generatedBy: data.currentUser?.warName || data.currentUser?.name || "", generatedAt: new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
  });
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}
