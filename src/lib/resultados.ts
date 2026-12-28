import { supabase } from "../supabase";
import { CNJ } from "./atos";
import { soAviso } from "../../supabase/functions/processos/resumo";

/** Resultado de um processo: o site lê das decisões; a pessoa pode editar ou apagar. */
export type Desfecho = "condenado" | "absolvido" | "rejeitada" | "punibilidade" | "arquivado" | "andamento";
export type Definitivo = "sim" | "nao" | "nao_sei";
// A regra que lê o texto é a mesma do servidor (que avisa quando sai decisão nova).
export { desfechosEm, TIPO_NOME, prisoesEm, PRISAO_NOME, type Indicio, type TipoDesfecho, type EventoPrisao, type TipoPrisao } from "../../supabase/functions/processos/desfecho";
export { avisoDeAcordao, avisoDeSentenca, decideAlgo, resumirDecisao, resumirProcesso, soAviso, type Resumo } from "../../supabase/functions/processos/resumo";
export type Resultado = {
  regime: string; prison: string; auto: boolean;
  id: string; author_id: string; process_number: string; outcome: Desfecho; final: Definitivo; crime: string; penalty: string;
  decided_on: string | null; court: string; note: string; checked_by_name: string; checked_at: string;
};
export const DESFECHOS: Record<Desfecho, string> = {
  condenado: "Condenado", absolvido: "Absolvido", rejeitada: "Denúncia rejeitada", punibilidade: "Punibilidade extinta", arquivado: "Arquivado", andamento: "Em andamento, sem sentença",
};
export const DEFINITIVO: Record<Definitivo, string> = { sim: "Sim, transitou em julgado", nao: "Não, ainda cabe recurso", nao_sei: "Não verifiquei" };
const COLS = "id,author_id,process_number,outcome,final,crime,penalty,decided_on,court,note,checked_by_name,checked_at,regime,prison,auto";

export async function lerResultados(authorId?: string): Promise<Resultado[]> {
  let q = supabase.from("court_outcomes").select(COLS).eq("hidden", false).order("decided_on", { ascending: false, nullsFirst: false });
  if (authorId) q = q.eq("author_id", authorId);
  const { data, error } = await q;
  if (error) throw error;
  return (data || []) as Resultado[];
}
const semPonto = (s: string) => s.trim().replace(/[.;,\s]+$/, "");
const REGIME: Record<string, string> = { fechado: "regime fechado", semiaberto: "regime semiaberto", aberto: "regime aberto" };
type Dados = Pick<Resultado, "outcome" | "penalty" | "regime" | "crime" | "prison"> & { note?: string };
/** "Condenado a 9 anos de reclusão, regime fechado" */
export const titulo = (r: Dados) => (soAviso(r) ? "Saiu sentença, resultado só no PJe" : r.outcome === "andamento" ? r.prison && !/^Pode/.test(r.prison) ? "Ainda sem sentença" : DESFECHOS.andamento
  : [r.outcome === "condenado" && r.penalty ? `Condenado a ${semPonto(r.penalty)}` : DESFECHOS[r.outcome], r.outcome === "condenado" ? REGIME[r.regime] || r.regime : ""].filter(Boolean).join(", "));
/** Uma linha só, para o PDF da ficha. */
export const resumo = (r: Resultado) => [titulo(r), r.crime && semPonto(r.crime), r.prison && semPonto(r.prison)].filter(Boolean).join(". ");

/** PDFs de processo ficam na Situação judicial, e não na lista de relatórios e BOs. */
export const ehProcesso = (f: { description?: string }) => /^Processo judicial/i.test(f.description || "");
export const numeroDe = (f: { fileName: string; description?: string }) => `${f.fileName} ${f.description || ""}`.match(CNJ)?.[0] || "";
