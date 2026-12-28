// Lê o texto da publicação e aponta condenação, absolvição e afins. Usado pelo servidor (avisos) e pelo site (tela).
const plano = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export type TipoDesfecho = "condenacao" | "absolvicao" | "rejeicao" | "punibilidade" | "arquivamento";
export const TIPO_NOME: Record<TipoDesfecho, string> = { condenacao: "Condenação", absolvicao: "Absolvição", rejeicao: "Denúncia rejeitada", punibilidade: "Punibilidade extinta", arquivamento: "Inquérito arquivado" };
export type Indicio = { tipo: TipoDesfecho; trecho: string; crime: string; pena: string; data: string; final: "sim" | "nao" | "nao_sei"; perto: boolean };
const CRIMINAL = /penal|criminal|\bjuri\b|antitoxico|inquerito|flagrante|maria da penha|medidas protetivas/;
const PENAL_TXT = /reclusao|detencao|dias.multa|pena privativa|pena concreta|codigo penal|\bdo cp\b|11\.?343|10\.?826/;
const MES: Record<string, string> = { janeiro: "01", fevereiro: "02", marco: "03", abril: "04", maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12" };

/** Procura sinal de condenação CRIMINAL. Ignora pedido da acusação, condenação em custas e trechos genéricos. */
function condenacao(nome: string, classe: string, texto: string): Indicio | null {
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
  const final: Indicio["final"] = /transitou em julgado|transitad[oa] em julgado|certidao de transito em julgado|transito em julgado (?:em|ocorrido|para (?:a defesa|as partes|o mp))/.test(t) ? "sim" : "nao_sei";
  const chave = plano(nome).trim();
  const ini = Math.max(0, at - 120);
  return { tipo: "condenacao", trecho: `${ini ? "…" : ""}${o.slice(ini, at + 330).replace(/\s+/g, " ").trim()}${o.length > at + 330 ? "…" : ""}`, crime: crime.replace(/\s+/g, " "), pena: pena.replace(/\s+/g, " "), data, final,
    perto: chave.length > 5 && t.slice(Math.max(0, at - 600), at + 420).replace(/\s+/g, " ").includes(chave) && !!jp };
}

const OUTROS: [TipoDesfecho, RegExp][] = [
  ["absolvicao", /\babsolv(?:o|endo|ido|ida|idos|idas|eu|eram)\b|\bjulg\w+ (?:totalmente )?improcedentes?[^.;]{0,60}(?:denuncia|pretensao punitiva|acusatori)/g],
  ["rejeicao", /\brejei(?:to|tou|tada|tando|cao)\b[^.;]{0,14}\bdenuncia\b/g],
  ["punibilidade", /\b(?:declar\w+|julg\w+|reconhe\w+)[^.;]{0,45}\bextint\w*[^.;]{0,25}punibilidade|\bextincao da punibilidade|\bextinta a punibilidade/g],
  ["arquivamento", /\b(?:determino|homologo|defiro|acolho|promovo|promocao de|ordeno)[^.;]{0,50}\barquivamento\b[^.;]{0,40}(?:inquerito|pecas|procedimento investigat|termo circunstanciado)|\bpromocao de arquivamento/g],
];
/** Pedido de parte, hipótese ou negativa: não é decisão. */
const NAO_E = /(?:\brequer\w*|pleite\w*|\bpede\w*|\bpugn\w*|busca\w*|pedido d[ea]|fins d[ea]|tese d[ea]|postul\w*|alega\w*|sustent\w*|em caso d[ea]|hipoteses? d[ea]|causas? d[ea]|\bou)[^.;]{0,50}$|\bnao (?:ha|houve|foi|e caso de|se trata de)[^.;]{0,25}$/;

function outro(nome: string, classe: string, texto: string, tipo: TipoDesfecho, re: RegExp): Indicio | null {
  const o = (texto || "").normalize("NFC"); const t0 = plano(o); const t = t0.length === o.length ? t0 : o.toLowerCase();
  if (!CRIMINAL.test(plano(classe)) && !PENAL_TXT.test(t)) return null;
  for (const m of t.matchAll(re)) {
    const at = m.index!;
    if (NAO_E.test(t.slice(Math.max(0, at - 80), at))) continue;
    const ini = Math.max(0, at - 140); const chave = plano(nome).trim();
    const crime = o.slice(Math.max(0, at - 200), at + 400).match(/art(?:igo|\.)?s?\.?\s*\d{1,3}[^;]{0,80}?(?:c[óo]digo\s+penal|\bCP\b|lei\s*(?:n[ºo°.]*\s*)?\d[\d./]*\d)/i)?.[0] || "";
    return { tipo, trecho: `${ini ? "…" : ""}${o.slice(ini, at + 300).replace(/\s+/g, " ").trim()}${o.length > at + 300 ? "…" : ""}`, crime: tipo === "absolvicao" ? crime.replace(/\s+/g, " ") : "", pena: "", data: "",
      final: /transitou em julgado|transitad[oa] em julgado|e o transito em julgado da/.test(t) ? "sim" : "nao_sei",
      perto: chave.length > 5 && t.slice(Math.max(0, at - 600), at + 420).replace(/\s+/g, " ").includes(chave) };
  }
  return null;
}
/** O que a publicação indica sobre o fim do processo criminal. É indício: quem confirma é a pessoa. */
export function desfechosEm(nome: string, classe: string, texto: string): Indicio[] {
  return [condenacao(nome, classe, texto), ...OUTROS.map(([tipo, re]) => outro(nome, classe, texto, tipo, re))].filter((x): x is Indicio => Boolean(x));
}

// ---------- Prisão, soltura e medidas ----------
export type TipoPrisao = "preventiva" | "solto" | "tornozeleira" | "retirada" | "domiciliar" | "descumpriu";
export const PRISAO_NOME: Record<TipoPrisao, string> = { preventiva: "Prisão preventiva", solto: "Soltura", tornozeleira: "Tornozeleira eletrônica", retirada: "Fim da tornozeleira", domiciliar: "Prisão domiciliar", descumpriu: "Descumprimento de medida" };
export type EventoPrisao = { tipo: TipoPrisao; trecho: string; data: string; custodia: boolean; perto: boolean };
const PRISOES: [TipoPrisao, RegExp][] = [
  ["preventiva", /\bconver(?:to|teu|tida|tidas|tendo)\b[^.;]{0,70}\bpreventivas?\b|\bdecret(?:o|ou|ada|ando)\b[^.;]{0,30}\bprisao preventiva|\bmant(?:enho|eve|ida)\b[^.;]{0,30}\b(?:prisao|custodia|preventiva)\b|\bprisao preventiva (?:foi |anteriormente )?decretada\b/g],
  ["solto", /\bconced(?:o|eu|ida|endo)\b[^.;]{0,30}\bliberdade provisoria|\bexpe\w+[^.;]{0,40}\balvara de soltura|\balvara de soltura (?:ja |clausulado |devidamente )?(?:foi|expedido|cumprido)|\brevog(?:o|ou|ada|ando)\b[^.;]{0,25}\b(?:prisao|custodia)\b|\brelax(?:o|ou|ada|ando)\b[^.;]{0,20}\b(?:prisao|flagrante)\b|\b(?:posto|colocad[oa]) em liberdade\b/g],
  ["retirada", /\b(?:expirad\w+|revog(?:o|ou|ada)|retirada|dispens(?:o|ou|ada)|cessad\w+)\b[^.;]{0,60}(?:monitora(?:cao|mento) eletronic|tornozeleira)/g],
  ["descumpriu", /\bdescumpr\w+[^.;]{0,70}(?:monitora(?:cao|mento)|tornozeleira|medidas? cautelar|medida protetiva)|\bincidentes? informad\w+[^.;]{0,80}monitoramento/g],
  ["tornozeleira", /\b(?:imp(?:onho|os|osta|ostas)|fix(?:o|ou|ada)|aplic(?:o|ou|ada)|determino|mediante|substitu\w+|cautelar\w*|seguintes medidas|cumprimento)\b[^.]{0,260}?(?:monitora(?:cao|mento) eletronic|tornozeleira)|\bmonitora(?:cao|mento) eletronic\w* pelo prazo|\bcentral de monitoramento eletronico/g],
  ["domiciliar", /\b(?:conced(?:o|eu|ida|endo)|substitu(?:o|iu|ida|indo)|convert(?:o|eu|ida)|encontra em|cumpr(?:e|indo) (?:em )?)\b[^.;]{0,50}\bprisao domiciliar/g],
];
const PEDIDO = /(?:\brequer\w*|pleite\w*|\bpede\w*|\bpedi(?:u|ram)\b|\bpugn\w*|postul\w*|pedido d[ea]|opin\w*|represent\w* pel|sob pena d[ea]|parecer|subsidiariamente|\bcaso\b|\bse for\b|\bpara que seja\b|\bindefir\w*|\bindeferi\w*|\bnega\w*)[^.;]{0,70}$|\bnao (?:foi|ha|houve|se)[^.;]{0,20}$/;

/** Prisão, soltura e tornozeleira citadas na publicação. Vale para a data do texto: a situação pode ter mudado depois. */
export function prisoesEm(nome: string, classe: string, orgao: string, texto: string): EventoPrisao[] {
  const o = (texto || "").normalize("NFC"); const t0 = plano(o); const t = t0.length === o.length ? t0 : o.toLowerCase();
  if (!CRIMINAL.test(plano(classe)) && !/prisao|flagrante/.test(t)) return [];
  if (/alimentos|execucao de alimentos/.test(plano(classe))) return [];
  const chave = plano(nome).trim(); const out: EventoPrisao[] = []; const orgCust = /custodia/.test(plano(orgao));
  for (const [tipo, re] of PRISOES) {
    if (tipo === "tornozeleira" && out.some((e) => e.tipo === "retirada")) continue;
    for (const m of t.matchAll(re)) {
      const at = m.index!; const fim = at + m[0].length;
      if (PEDIDO.test(t.slice(Math.max(0, at - 90), at))) continue;
      const ini = Math.max(0, at - 90); const volta = t.slice(Math.max(0, at - 220), fim + 160);
      const d = t.slice(fim, fim + 60).match(/(?:em|no dia|desde|de) (\d{2})\/(\d{2})\/(\d{4})/) || t.slice(Math.max(0, at - 90), at).match(/(\d{2})\/(\d{2})\/(\d{4}),?[^.;]{0,60}$/);
      out.push({ tipo, trecho: `${ini ? "…" : ""}${o.slice(ini, Math.min(o.length, Math.max(fim, at + 60) + 130)).replace(/\s+/g, " ").trim()}${o.length > Math.max(fim, at + 60) + 130 ? "…" : ""}`, data: d ? `${d[3]}-${d[2]}-${d[1]}` : "",
        custodia: orgCust || /audiencias? de custodia|juizo da custodia|central de custodias?|plantao[^.]{0,20}custodia/.test(volta), perto: chave.length > 5 && t.slice(Math.max(0, at - 600), fim + 420).replace(/\s+/g, " ").includes(chave) });
      break;
    }
  }
  return out;
}
