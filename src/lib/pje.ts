import { supabase } from "../supabase";

/** Processo trazido da consulta pública do PJe. */
export type ProcessoPje = { number: string; area: string; class: string; subject: string; parties: string; move: string; moveOn: string };
export type Caso = { id: string; author_id: string; process_number: string; class_name: string; subject: string; parties: string; last_move: string; last_move_on: string | null; by_cpf: boolean; seen_at: string; shared_from: string | null };
const NUM = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;
const limpo = (s: string) => s.replace(/\s+/g, " ").trim();

/** Lê a lista copiada da tela de resultados do PJe. Aceita com ou sem quebras de linha. */
export function lerListaPje(texto: string): ProcessoPje[] {
  const t = (texto || "").replace(/\r/g, "").replace(/\u00a0/g, " ");
  const ms = [...t.matchAll(NUM)]; const out = new Map<string, ProcessoPje>();
  // Cada item começa em "[CRIMINAL] CLASSE"; sem a etiqueta, logo depois da data do item anterior.
  const inicio = (k: number) => {
    const de = k ? ms[k - 1].index! + ms[k - 1][0].length : 0; const trecho = t.slice(de, ms[k].index!);
    const tag = trecho.lastIndexOf("["); if (tag >= 0) return de + tag;
    const data = [...trecho.matchAll(/\d{2}:\d{2}(?::\d{2})?\)/g)].pop(); return data ? de + data.index! + data[0].length : k ? ms[k].index! : 0;
  };
  ms.forEach((m, k) => {
    const cab = t.slice(inicio(k), m.index!); const resto = t.slice(m.index! + m[0].length, k + 1 < ms.length ? inicio(k + 1) : undefined);
    const area = cab.match(/\[([^\]]+)\]/)?.[1] || "";
    const classe = limpo(cab.replace(/\[[^\]]+\]/, "").replace(/\S+\s*$/, "")); // tira a sigla grudada no número
    const mv = [...resto.matchAll(/\(\s*(\d{2})\/(\d{2})\/(\d{4})\s+\d{2}:\d{2}(?::\d{2})?\s*\)/g)].pop();
    const corpo = mv ? resto.slice(0, mv.index!) : resto;
    const linhas = corpo.split(/[\n\t]+/).map(limpo).filter(Boolean);
    let subject = "", parties = "", move = "";
    if (linhas.length && /^[-–]/.test(linhas[0])) subject = linhas.shift()!.replace(/^[-–]\s*/, "");
    // Colado sem quebra de linha: separa o assunto do nome das partes.
    const junto = / X /.test(subject) ? subject.search(/\s(?:Minist[ée]rio P|PCMG|Pol[íi]cia|Justi[çc]a P|\d+ª\s)/i) : -1;
    if (junto > 0) { linhas.unshift(subject.slice(junto + 1)); subject = subject.slice(0, junto); }
    const ix = linhas.findIndex((l) => /\sX\s/.test(` ${l} `));
    if (ix >= 0) { // a parte pode ocupar mais de uma linha: a última linha é a movimentação
      const depois = linhas.slice(ix); move = mv && depois.length > 1 ? depois.pop()! : ""; parties = limpo(depois.join(" "));
    } else if (linhas.length) move = limpo(linhas.join(" "));
    if (!out.has(m[0])) out.set(m[0], { number: m[0], area, class: classe, subject, parties, move, moveOn: mv ? `${mv[3]}-${mv[2]}-${mv[1]}` : "" });
  });
  return [...out.values()];
}
/** O PJe marca a área: [CRIMINAL], [CÍVEL]... Sem marca, decide pela classe. */
export const ehCriminal = (p: ProcessoPje) => (p.area ? /crim|jespcrim|juri|infrac|execu.{0,12}pen/i.test(p.area.normalize("NFD").replace(/[\u0300-\u036f]/g, "")) || /penal|criminal|inqu[ée]rito|flagrante|antit[óo]x|protetiva/i.test(p.class) : !/c[íi]vel|alimentos|fam[íi]lia|invent[áa]rio|monit[óo]ria|despejo|t[íi]tulo extrajudicial/i.test(p.class));

export async function lerCasos(authorId: string): Promise<Caso[]> {
  const { data, error } = await supabase.from("court_cases").select("id,author_id,process_number,class_name,subject,parties,last_move,last_move_on,by_cpf,seen_at,shared_from").eq("author_id", authorId).order("last_move_on", { ascending: false, nullsFirst: false });
  if (error) throw error;
  return (data || []) as Caso[];
}

export type Origem = { diario: Set<string>; juntos: Map<string, { de: string; cpf: boolean }> };
/** Quais processos já saíram no diário (esses o robô acompanha) e quais vieram da ficha de outro réu. null: sem acesso à aba Osint. */
export async function lerOrigem(authorId: string): Promise<Origem | null> {
  const { data, error } = await supabase.from("court_findings").select("process_number,source_id,match,match_notes").eq("author_id", authorId).eq("status", "confirmado");
  if (error) return null;
  const diario = new Set<string>(); const juntos: Origem["juntos"] = new Map(); const certos = new Set<string>();
  for (const x of (data || []) as any[]) {
    if (!String(x.source_id || "").startsWith("pje-")) diario.add(x.process_number);
    const de = ((x.match_notes || []) as string[]).find((n) => n.startsWith("Mesmo processo de "));
    if (x.match === "cpf" || x.match === "dados") certos.add(x.process_number);
    if (de) juntos.set(x.process_number, { de: de.slice(18), cpf: false });
  }
  for (const [n, j] of juntos) j.cpf = certos.has(n);
  return { diario, juntos };
}
export const DIAS_PJE = 30;
export const encerrado = (c: Pick<Caso, "last_move">) => /arquivado definitivamente/i.test(c.last_move);

export type DocPje = { number: string; id: string; type: string; on: string; text: string; organ: string; parties: string[] };
/** O que o ajudante copiou: a mesma lista, com as decisões dentro. */
export function lerPacote(texto: string): { cpf: string; lista: ProcessoPje[]; docs: DocPje[]; mais: number } | null {
  const t = (texto || "").trim(); if (!t.startsWith("SI-PJE:")) return null;
  try {
    const p = JSON.parse(t.slice(7)); const lista: ProcessoPje[] = []; const docs: DocPje[] = []; let mais = 0;
    for (const c of p.casos || []) {
      const l = lerListaPje(String(c.linha || ""))[0]; if (!l) continue;
      lista.push(l); mais += Number(c.mais) || 0; const parties = (c.reus || []).map(String); const movs: string[] = (c.movs || []).map(String);
      for (const d of c.docs || []) docs.push({ number: l.number, id: String(d.id), type: String(d.tipo), on: String(d.quando || ""), text: String(d.texto || ""), organ: String(d.texto || "").match(/Comarca de [^/\n]{2,60}\/\s*([^\n]{4,120}?Comarca d[eao] [\p{L} ]{2,40}?)(?=\s+(?:RUA|AVENIDA|PRA[ÇC]A|AV\.|R\.|Rua|Avenida|Pra[çc]a|Av\.)|\n)/u)?.[1]?.trim() || "", parties });
      // Trânsito em julgado só aparece na movimentação. Com mais de um réu, só vale quando o processo já foi arquivado.
      const tj = movs.find((m) => /tr[âa]nsito em julgado/i.test(m)); const dt = tj?.match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (tj && dt && (parties.length <= 1 || movs.some((m) => /arquivado definitivamente/i.test(m)))) docs.push({ number: l.number, id: `tj-${l.number.replace(/\D/g, "")}`, type: "Movimentação", on: `${dt[3]}-${dt[2]}-${dt[1]}`, text: `Movimentação do PJe: juntada de certidão de trânsito em julgado em ${dt[0]}.`, organ: "", parties });
    }
    return { cpf: String(p.cpf || ""), lista, docs, mais };
  } catch { return null; }
}
