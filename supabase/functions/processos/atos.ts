/** Reconhece o que cada publicação da Justiça é: a decisão em si, só o aviso de que ela existe, ou andamento comum. */
export type Ato = "sentenca" | "acordao" | "decisao" | "despacho" | "aviso";
export type Leitura = { ato: Ato; falta: boolean; trecho: string; sinais: string[] };

export const ATO_NOME: Record<Ato, string> = { sentenca: "Sentença", acordao: "Acórdão", decisao: "Decisão", despacho: "Despacho", aviso: "Aviso" };
export const ATO_ORDEM: Ato[] = ["sentenca", "acordao", "decisao", "despacho", "aviso"];
export const ehDecisao = (a: Ato) => a === "sentenca" || a === "acordao" || a === "decisao";
export const CNJ = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/;

const semAcento = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Nomes de classe que têm "sentença" no meio e não são sentença. */
const CLASSES = /(cumprimento( provisorio)? de|execucao de|liquidacao de) sentenca/gi;
const TIPO = "(sentenca|acordao|decisao|despacho)";
const SO_AVISO = [
  new RegExp(`segue (?:a |o )?${TIPO}`, "i"), new RegExp(`${TIPO}(?: que segue| proferid[oa])? (?:em|no) anexo`, "i"),
  new RegExp(`integra d[oa] (?:despacho\\/)?${TIPO}`, "i"),
  new RegExp(`(?:ciencia|intimad[oa]s?|intimacao|intimo|teor|remessa)[^.;]{0,60}?\\b(?:despacho\\/)?${TIPO}\\b`, "i"),
];
const COMANDO = /\b(defiro|indefiro|determino|julgo|homologo|rejeito|decreto|condeno|absolvo|mantenho|revogo|relaxo|concedo|converto|extingo|declaro|acolho|recebo a denuncia|nego (?:o )?provimento|dou (?:parcial )?provimento|(?:negaram|deram)(?: parcial)? provimento|recurso (?:nao )?provido|ordem (?:denegada|concedida)|nao conhec\w+)\b/i;
const tipoDe = (s: string): Ato => (/senten/i.test(s) ? "sentenca" : /acord/i.test(s) ? "acordao" : /decis/i.test(s) ? "decisao" : "despacho");

/** Só avisa que o texto CITA a palavra; o sentido (se é este alvo, se foi negado) quem confere é a pessoa. */
const SINAIS: [string, RegExp][] = [
  ["rejeição da denúncia", /rejei\w+ (?:d?a )?denuncia/i], ["absolvição", /\babsolv/i], ["extinção da punibilidade", /extin\w+[^.]{0,30}punibilidade/i],
  ["arquivamento do inquérito", /arquivamento d[oa]s? (?:presentes? )?(?:inquerito|autos|procedimento|feito)/i], ["trancamento da ação", /trancamento d[oa]/i], ["condenação", /\bconden(?:o|ou|ad[oa]s?|acao criminal)\b/i],
];

export function lerAto(tipo: string, texto: string): Leitura {
  const original = texto || "";
  const c = semAcento(original).replace(CLASSES, (m) => "_".repeat(m.length));
  const t = semAcento(tipo).replace(CLASSES, "");
  const cmd = COMANDO.exec(c);
  const aviso = SO_AVISO.map((r) => r.exec(c)).find(Boolean);
  let ato: Ato = "aviso";
  if (/senten|acordao|decis|despacho/i.test(t) && !/recurso|agravo/i.test(t)) ato = tipoDe(t);
  else if (/\b(ACORDAO|EMENTA)\b/.test(c)) ato = "acordao";
  else if (/\bSENTENCA\b/.test(c)) ato = "sentenca";
  else if (/\bDECISAO\b/.test(c)) ato = "decisao";
  else if (/\bDESPACHO\b/.test(c)) ato = "despacho";
  else if (cmd) ato = "decisao";
  else if (aviso) ato = /despacho\/decisao/i.test(aviso[0]) ? "decisao" : tipoDe(aviso[aviso.length - 1]);
  const falta = ato !== "aviso" && !cmd && (Boolean(aviso) || c.length < 700);
  let trecho = "";
  if (cmd && ato !== "aviso") {
    // semAcento pode mudar o tamanho do texto; aproxima pela proporção e procura o começo da frase.
    const alvo = semAcento(original).length === original.length ? cmd.index : Math.round((cmd.index / c.length) * original.length);
    const antes = Math.max(original.lastIndexOf(". ", alvo), original.lastIndexOf("\n", alvo)) + 1;
    const ini = alvo - antes > 160 ? alvo : antes;
    trecho = original.slice(ini, ini + 280).replace(/\s+/g, " ").trim();
    if (original.length > ini + 280) trecho = `${trecho.replace(/\s+\S*$/, "")}…`;
    if (ini === alvo && antes !== alvo) trecho = `…${trecho}`;
  }
  return { ato, falta, trecho, sinais: ato === "aviso" ? [] : SINAIS.filter(([, r]) => r.test(c)).map(([n]) => n) };
}
