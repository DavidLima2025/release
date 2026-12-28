/** Qual parte do Osint abrir. Fica fora da tela para o aviso do sino poder escolher antes de ela carregar. */
export type AbaOsint = "fontes" | "processos" | "resultados";
const KEY = "si6_osint_aba"; export const EVENTO_ABA = "si-osint-aba";
export function lerAba(): AbaOsint { try { const v = sessionStorage.getItem(KEY); return v === "processos" || v === "resultados" ? v : "fontes"; } catch { return "fontes"; } }
export function gravarAba(a: AbaOsint) { try { sessionStorage.setItem(KEY, a); } catch { /* sem armazenamento */ } }
export function abrirResultados() { gravarAba("resultados"); window.dispatchEvent(new Event(EVENTO_ABA)); }
