import { supabase } from "../supabase";
import { formatBR } from "./dates";

/** Resultado de um processo, conferido por uma pessoa. É o que pode ser citado num BO. */
export type Desfecho = "condenado" | "absolvido" | "rejeitada" | "punibilidade" | "arquivado" | "andamento";
export type Definitivo = "sim" | "nao" | "nao_sei";
// A regra que lê o texto é a mesma do servidor (que avisa quando sai decisão nova).
export { desfechosEm, TIPO_NOME, prisoesEm, PRISAO_NOME, type Indicio, type TipoDesfecho, type EventoPrisao, type TipoPrisao } from "../../supabase/functions/processos/desfecho";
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
