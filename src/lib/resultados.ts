import { supabase } from "../supabase";
import { formatBR } from "./dates";

/** Resultado de um processo, conferido por uma pessoa. É o que pode ser citado num BO. */
export type Desfecho = "condenado" | "absolvido" | "rejeitada" | "punibilidade" | "arquivado" | "andamento";
export type Definitivo = "sim" | "nao" | "nao_sei";
export type Resultado = {
  id: string; author_id: string; process_number: string; outcome: Desfecho; final: Definitivo; crime: string; penalty: string;
  decided_on: string | null; court: string; note: string; checked_by_name: string; checked_at: string;
};
export const DESFECHOS: Record<Desfecho, string> = {
  condenado: "Condenado", absolvido: "Absolvido", rejeitada: "Denúncia rejeitada", punibilidade: "Punibilidade extinta", arquivado: "Arquivado", andamento: "Em andamento, sem sentença",
};
export const DEFINITIVO: Record<Definitivo, string> = { sim: "Sim, transitou em julgado", nao: "Não, ainda cabe recurso", nao_sei: "Não verifiquei" };
const COLS = "id,author_id,process_number,outcome,final,crime,penalty,decided_on,court,note,checked_by_name,checked_at";

export async function lerResultados(authorId?: string): Promise<Resultado[]> {
  let q = supabase.from("court_outcomes").select(COLS).order("decided_on", { ascending: false, nullsFirst: false });
  if (authorId) q = q.eq("author_id", authorId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as Resultado[];
}
const semPonto = (s: string) => s.trim().replace(/[.;,\s]+$/, "");
export const resumo = (r: Resultado) => [DESFECHOS[r.outcome], r.crime && semPonto(r.crime), r.penalty && semPonto(r.penalty)].filter(Boolean).join(", ");

/** Frase pronta para o histórico do BO. Só entram condenações registradas, sempre com a situação do recurso. */
export function textoParaBO(nome: string, rs: Resultado[]) {
  return rs.filter((r) => r.outcome === "condenado").map((r) => {
    const fim = r.final === "sim" ? ", com trânsito em julgado." : r.final === "nao" ? ". Decisão ainda sujeita a recurso." : ". O trânsito em julgado não foi verificado.";
    return `Consta que ${nome.trim().toUpperCase()} foi condenado(a)${r.crime ? ` ${/^art/i.test(r.crime.trim()) ? "com base no" : "por"} ${semPonto(r.crime)}` : ""}${r.penalty ? `, à pena de ${semPonto(r.penalty)}` : ""}, no processo nº ${r.process_number}${r.court ? ` (${semPonto(r.court)})` : ""}${r.decided_on ? `, em decisão de ${formatBR(r.decided_on)}` : ""}${fim} Consulta de ${formatBR(r.checked_at.slice(0, 10))}.`;
  }).join("\n");
}

const plano = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export type Indicio = { trecho: string; crime: string; pena: string; data: string; final: Definitivo; perto: boolean };
const CRIMINAL = /penal|criminal|\bjuri\b|antitoxico|inquerito|flagrante|maria da penha|medidas protetivas/;
const PENAL_TXT = /reclusao|detencao|dias.multa|pena privativa|pena concreta|codigo penal|\bdo cp\b|11\.?343|10\.?826/;
const MES: Record<string, string> = { janeiro: "01", fevereiro: "02", marco: "03", abril: "04", maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12" };

/** Procura sinal de condenação CRIMINAL. Ignora pedido da acusação, condenação em custas e trechos genéricos. */
export function indicioDeCondenacao(nome: string, classe: string, texto: string): Indicio | null {
  const o = (texto || "").normalize("NFC"); const t0 = plano(o);
  const t = t0.length === o.length ? t0 : o.toLowerCase(); // mantém as posições iguais às do original
  const c = plano(classe);
  if (!CRIMINAL.test(c) && !PENAL_TXT.test(t)) return null;
  let at = -1;
  for (const m of t.matchAll(/\b(condenad[oa]s?|condenando|condeno|condenou|sentenciad[oa] (?:a|como)|sentenca condenatoria,? (?:datada|proferida|de \d)|reeducand[oa]|guia de (?:execucao|recolhimento))\b/g)) {
    const i = m.index!; const antes = t.slice(Math.max(0, i - 60), i); const depois = t.slice(i, i + 420);
    if (/(se|caso|eventual\w*|vier\w* a ser|seja\w*|venha\w* a ser|deixo de|nao foi|sem ter sido|possam? vir a ser) $|requer\w*[^.]{0,50}$|pedido de $/.test(antes)) continue;
    if (/^conden\w+[^.]{0,60}(custas|honorarios|ao pagamento|litigancia|indeniz|danos)/.test(depois) && !/reclusao|detencao/.test(depois.slice(0, 250))) continue;
    if (/^(reeducand|guia de)/.test(m[0]) || PENAL_TXT.test(depois) || /incurs|pratica d/.test(depois)) { at = i; break; }
  }
  if (at < 0) {
    if (!/execucao penal|execucao da pena/.test(c)) return null;
    at = 0; // execução penal: normalmente já há condenação
  }
  const janela = o.slice(at, at + 520); const jp = t.slice(at, at + 520);
  const crime = janela.match(/art(?:igo|\.)?s?\.?\s*\d{1,3}[^;]{0,110}?(?:c[óo]digo\s+penal|\bCP\b|lei\s*(?:n[ºo°.]*\s*)?\d[\d./]*\d)/i)?.[0] || "";
  const pena = janela.match(/\d{1,2}\s*(?:\([^)]{2,25}\)\s*)?(?:anos?|m[eê]s(?:es)?)\b[^;.]{0,130}?(?:reclus[ãa]o|deten[çc][ãa]o)/i)?.[0] || "";
  const perto = t.slice(Math.max(0, at - 160), at + 320);
  const d1 = perto.match(/(\d{2})\/(\d{2})\/(\d{4})/); const d2 = perto.match(/(\d{1,2})[ºo]? de ([a-z]+) de (\d{4})/);
  const data = d1 ? `${d1[3]}-${d1[2]}-${d1[1]}` : d2 && MES[d2[2]] ? `${d2[3]}-${MES[d2[2]]}-${d2[1].padStart(2, "0")}` : "";
  const final: Definitivo = /transitou em julgado|transitad[oa] em julgado|certidao de transito em julgado|transito em julgado (?:em|ocorrido|para (?:a defesa|as partes|o mp))/.test(t) ? "sim" : "nao_sei";
  const chave = plano(nome).trim();
  const ini = Math.max(0, at - 120);
  return { trecho: `${ini ? "…" : ""}${o.slice(ini, at + 330).replace(/\s+/g, " ").trim()}${o.length > at + 330 ? "…" : ""}`, crime: crime.replace(/\s+/g, " "), pena: pena.replace(/\s+/g, " "), data, final,
    perto: chave.length > 5 && t.slice(Math.max(0, at - 600), at + 420).replace(/\s+/g, " ").includes(chave) && !!jp };
}
