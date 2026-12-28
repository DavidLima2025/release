// Lê o texto da publicação e aponta condenação, absolvição e afins. Usado pelo servidor (avisos) e pelo site (tela).
const plano = (s: string) => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Texto pronto para ler: minúsculo, sem acento, na mesma posição do original e com a jurisprudência citada apagada (é caso de outra pessoa). */
export function preparar(texto: string) {
  const o = (texto || "").normalize("NFC"); const t0 = plano(o); let t = t0.length === o.length ? t0 : o.toLowerCase();
  let fim = 0;
  // Citação de julgado termina entre parênteses com o tribunal/relator; começa no "neste sentido", "ementa:" etc. que vem antes.
  for (const m of t.matchAll(/\((?:tj[a-z]{2}|trf|stf|stj|are|re|hc|rhc|resp|aresp|agrg|apelacao|habeas)\b[^)]{0,60}(?:\([^)]*\)[^)]{0,40}){0,3}[^)]{0,420}\)/g)) {
    if (!/rel(?:ator|atora|\.)|julg|dje|sumula|turma|camara/.test(m[0])) continue;
    const trecho = t.slice(fim, m.index!);
    const ini = trecho.search(/ementa\s*:|colacionad|in verbis|seguintes? (?:julgado|aresto|precedente)|(?:nesse|neste|no mesmo) sentido|trago a colacao|jurisprudencia|penal\. processo penal|habeas corpus\s*[-–.]/);
    const de = ini >= 0 ? fim + ini : Math.max(fim, m.index! - 60); const ate = m.index! + m[0].length;
    t = t.slice(0, de) + "~".repeat(ate - de) + t.slice(ate); fim = ate;
  }
  return { o, t };
}
/** Mais de um réu no texto: só vale o que está ligado ao nome do alvo. */
const variosReus = (t: string) => /\be outros\b|\b(?:autuad|flagrantead|acusad|denunciad|investigad|sentenciad|conduzid)[oa]s\b|\breus\b/.test(t);
/** O nome (inteiro, ou primeiro e último) aparece no trecho? */
export function citaNome(nome: string, trecho: string) {
  const p = plano(nome).replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !/^(de|da|do|das|dos)$/.test(w));
  if (p.length < 2) return false;
  const liga = "(?:\\s+(?:de|da|do|das|dos|e))*\\s+";
  return new RegExp(`\\b${p.join(liga)}\\b|\\b${p[0]}${liga}${p[1]}\\b|\\b${p[0]}${liga}${p[p.length - 1]}\\b`).test(trecho);
}
/** A frase cita alguém pelo nome (duas palavras ou mais com maiúscula, fora nomes de órgão e de lei)? */
const ORGAO = /^(?:c[óo]digo|processo|penal|minist[ée]rio|p[úu]blico|justi[çc]a|comarca|belo|horizonte|estado|minas|gerais|vara|tribunal|ju[íi]z[ao]?|poder|pol[íi]cia|lei|defensoria|constitui[çc][ãa]o|federal|central|unidade|monitora\w*|pris[ãa]o|pris[õo]es|preventivas?|domiciliar|alvar[áa]s?|soltura|expe[çc]a\w*|mandado|diante|ante|exposto|liberdade|provis[óo]ria|medidas?|cautela\w*|custodia\w*|flagrante|por|se|salvo|outro|motivo|n[ãa]o|em|no|na|os|as|id|cpp|cp)$/i;
export function citaPessoa(frase: string) {
  return [...frase.matchAll(/\p{Lu}[\p{L}]+(?:\s+(?:(?:d[aeo]s?|D[AEO]S?|e|E)\s+)?\p{Lu}[\p{L}]+)+/gu)].some((m) => m[0].split(/\s+/).filter((w) => w.length > 2 && !/^d[aeo]s$/i.test(w) && !ORGAO.test(w)).length >= 2);
}
export type TipoDesfecho = "condenacao" | "absolvicao" | "rejeicao" | "punibilidade" | "arquivamento";
export const TIPO_NOME: Record<TipoDesfecho, string> = { condenacao: "Condenação", absolvicao: "Absolvição", rejeicao: "Denúncia rejeitada", punibilidade: "Punibilidade extinta", arquivamento: "Inquérito arquivado" };
export type Indicio = { tipo: TipoDesfecho; trecho: string; crime: string; pena: string; data: string; final: "sim" | "nao" | "nao_sei"; perto: boolean };
const CRIMINAL = /penal|criminal|\bjuri\b|antitoxico|inquerito|flagrante|maria da penha|medidas protetivas/;
const PENAL_TXT = /reclusao|detencao|dias.multa|pena privativa|pena concreta|codigo penal|\bdo cp\b|11\.?343|10\.?826/;
const MES: Record<string, string> = { janeiro: "01", fevereiro: "02", marco: "03", abril: "04", maio: "05", junho: "06", julho: "07", agosto: "08", setembro: "09", outubro: "10", novembro: "11", dezembro: "12" };

/** Procura sinal de condenação CRIMINAL. Ignora pedido da acusação, condenação em custas e trechos genéricos. */
function condenacao(nome: string, classe: string, texto: string): Indicio | null {
  const { o, t } = preparar(texto); const varios = variosReus(t);
  const c = plano(classe);
  if (!CRIMINAL.test(c) && !PENAL_TXT.test(t)) return null;
  let at = -1;
  for (const m of t.matchAll(/\b(condenad[oa]s?|condenando|condeno|condenou|sentenciad[oa] (?:a|como)|sentenca condenatoria,? (?:datada|proferida|de \d)|reeducand[oa]|guia de (?:execucao|recolhimento))\b/g)) {
    const i = m.index!; const antes = t.slice(Math.max(0, i - 60), i); const depois = t.slice(i, i + 420);
    if (/(se|caso|eventual\w*|vier\w* a ser|seja\w*|venha\w* a ser|deixo de|nao foi|sem ter sido|tiver\w* sido|houver\w* sido|possam? vir a ser) $|requer\w*[^.]{0,50}$|pedido de $/.test(antes)) continue;
    if (/^conden\w+[^.]{0,60}(custas|honorarios|ao pagamento|litigancia|indeniz|danos)/.test(depois) && !/reclusao|detencao/.test(depois.slice(0, 250))) continue;
    if (/^(reeducand|guia de)/.test(m[0]) || PENAL_TXT.test(depois) || /incurs|pratica d/.test(depois)) {
      if (varios && !citaNome(nome, t.slice(Math.max(0, i - 260), i + 420))) continue; // outro réu
      at = i; break;
    }
  }
  if (at < 0) return null;
  const janela = o.slice(at, at + 520);
  const crime = janela.match(/art(?:igo|\.)?s?\.?\s*\d{1,3}[^;]{0,110}?(?:c[óo]digo\s+penal|\bCP\b|lei\s*(?:n[ºo°.]*\s*)?\d[\d./]*\d)/i)?.[0] || "";
  const pena = janela.match(/\d{1,2}\s*(?:\([^)]{2,25}\)\s*)?(?:anos?|m[eê]s(?:es)?)\b[^;.]{0,130}?(?:reclus[ãa]o|deten[çc][ãa]o)/i)?.[0] || "";
  const perto = t.slice(Math.max(0, at - 160), at + 320);
  const d1 = perto.match(/(\d{2})\/(\d{2})\/(\d{4})/); const d2 = perto.match(/(\d{1,2})[ºo]? de ([a-z]+) de (\d{4})/);
  const data = d1 ? `${d1[3]}-${d1[2]}-${d1[1]}` : d2 && MES[d2[2]] ? `${d2[3]}-${MES[d2[2]]}-${d2[1].padStart(2, "0")}` : "";
  const final: Indicio["final"] = /transitou em julgado|transitad[oa] em julgado|certidao de transito em julgado|transito em julgado (?:em|ocorrido|para (?:a defesa|as partes|o mp))/.test(t) ? "sim" : "nao_sei";
  const ini = Math.max(0, at - 120);
  return { tipo: "condenacao", trecho: `${ini ? "…" : ""}${o.slice(ini, at + 330).replace(/\s+/g, " ").trim()}${o.length > at + 330 ? "…" : ""}`, crime: crime.replace(/\s+/g, " "), pena: pena.replace(/\s+/g, " "), data, final,
    perto: citaNome(nome, t.slice(Math.max(0, at - 260), at + 420)) };
}

const OUTROS: [TipoDesfecho, RegExp][] = [
  ["absolvicao", /\babsolv(?:o|endo|ido|ida|idos|idas|eu|eram)\b|\bjulg\w+ (?:totalmente )?improcedentes?[^.;]{0,60}(?:denuncia|pretensao punitiva|acusatori)/g],
  ["rejeicao", /\brejeit(?:o|ou|ada|ando)\b[^.;]{0,14}\bdenuncia\b|\bdenuncia (?:foi |restou )?rejeitada\b|\b(?:considerando|diante d|em razao d|ante|decisao d)[ae]? ?(?:a |e )?rejeicao da denuncia\b/g],
  ["punibilidade", /\b(?:declar(?:o|ou|ada|ado|ando)|julg(?:o|ou|ada|ado|ando)|reconhec(?:o|eu|ida|ido)|decret(?:o|ou|ada))\b[^.;]{0,45}\bextint\w*[^.;]{0,25}punibilidade|\b(?:declararam|julgaram)[^.;]{0,30}extint\w*[^.;]{0,25}punibilidade|\bextinta a punibilidade/g],
  ["arquivamento", /\b(?:determino|homologo|defiro|acolho|promovo|ordeno)\b[^.;]{0,50}\barquivamento\b[^.;]{0,40}(?:inquerito|pecas|procedimento investigat|termo circunstanciado)|\bhomologo[^.;]{0,30}promocao de arquivamento/g],
];
/** Pedido de parte, hipótese ou negativa: não é decisão. */
const NAO_E = /\bse (?:o |a |os |as )?(?:\w+ )?(?:for|forem|fosse) $|(?:\brequer\w*|pleite\w*|\bpede\w*|\bpugn\w*|busca\w*|pedido d[ea]|fins d[ea]|tese d[ea]|postul\w*|alega\w*|sustent\w*|em caso d[ea]|hipoteses? d[ea]|causas? d[ea]|\bou)[^.;]{0,50}$|\bnao (?:ha|houve|foi|e caso de|se trata de)[^.;]{0,25}$/;

function outro(nome: string, classe: string, texto: string, tipo: TipoDesfecho, re: RegExp): Indicio | null {
  const { o, t } = preparar(texto); const varios = variosReus(t);
  if (!CRIMINAL.test(plano(classe)) && !PENAL_TXT.test(t)) return null;
  for (const m of t.matchAll(re)) {
    const at = m.index!;
    if (NAO_E.test(t.slice(Math.max(0, at - 80), at))) continue;
    const perto = citaNome(nome, t.slice(Math.max(0, at - 260), at + 420));
    if (varios && !perto && tipo !== "rejeicao" && tipo !== "arquivamento") continue; // outro réu
    const ini = Math.max(0, at - 140);
    const crime = o.slice(Math.max(0, at - 200), at + 400).match(/art(?:igo|\.)?s?\.?\s*\d{1,3}[^;]{0,80}?(?:c[óo]digo\s+penal|\bCP\b|lei\s*(?:n[ºo°.]*\s*)?\d[\d./]*\d)/i)?.[0] || "";
    return { tipo, trecho: `${ini ? "…" : ""}${o.slice(ini, at + 300).replace(/\s+/g, " ").trim()}${o.length > at + 300 ? "…" : ""}`, crime: tipo === "absolvicao" ? crime.replace(/\s+/g, " ") : "", pena: "", data: "",
      final: /transitou em julgado|transitad[oa] em julgado|e o transito em julgado da/.test(t) ? "sim" : "nao_sei",
      perto };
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
export type EventoPrisao = { tipo: TipoPrisao; trecho: string; data: string; custodia: boolean; perto: boolean; historico: boolean };
const PRISOES: [TipoPrisao, RegExp][] = [
  ["preventiva", /\bconver(?:to|teu|tida|tidas|tendo)\b[^.;]{0,70}\bpreventivas?\b|\bdecret(?:o(?! de)|ou|ada|ando)\b[^.;]{0,30}\b(?:prisao preventiva|prisoes preventivas)|\bmant(?:enho|eve|ida)\b[^.;]{0,30}\b(?:prisao|prisoes|custodias?|preventivas?|segregac(?:ao|oes)|cautelar(?:es)? (?:pessoal|extrema))\b|\bprisao preventiva (?:foi |anteriormente )?decretada\b|\bindefiro\b[^.;]{0,50}\b(?:revogacao|relaxamento)\b[^.;]{0,25}\b(?:prisao|prisoes|custodias?|preventivas?)\b/g],
  ["solto", /\bconced(?:o|eu|ida|endo)\b[^.;]{0,30}\bliberdade provisoria|\bexp(?:eca|eco|edid|ediu|edi-se)[^.;]{0,120}\balvara(?:s|\(s\))? de soltura|\balvara de soltura (?:ja |clausulado |devidamente )?(?:foi|expedido|cumprido)|\brevog(?:o|ou|ada|ando)\b[^.;]{0,25}\b(?:prisao|custodia)\b|\brelax(?:o|ou|ada|ando)\b[^.;]{0,20}\b(?:prisao|flagrante)\b|\b(?:posto|colocad[oa]) em liberdade\b/g],
  ["retirada", /\b(?:expirad\w+|revog(?:o|ou|ada)|retirada|dispens(?:o|ou|ada)|cessad\w+)\b[^.;]{0,60}(?:monitora(?:cao|mento) eletronic|tornozeleira)/g],
  ["descumpriu", /\bdescumpr\w+[^.;]{0,70}(?:monitora(?:cao|mento)|tornozeleira|medidas? cautelar|medida protetiva)|\bincidentes? informad\w+[^.;]{0,80}monitoramento/g],
  ["tornozeleira", /\b(?:imp(?:onho|os|osta|ostas)|fix(?:o|ou|ada)|aplic(?:o|ou|ada)|determino|mediante|substitu\w+|cautelar\w*|seguintes medidas|cumprimento)\b[^.]{0,260}?(?:monitora(?:cao|mento) eletronic|tornozeleira)|\bmonitora(?:cao|mento) eletronic\w* pelo prazo|\bcentral de monitoramento eletronico/g],
  ["domiciliar", /\b(?:conced(?:o|eu|ida|endo)|substitu(?:o|iu|ida|indo)|convert(?:o|eu|ida)|encontra em|cumpr(?:e|indo) (?:em )?)\b[^.;]{0,50}\bprisao domiciliar/g],
];
const PEDIDO = /(?:\brequer\w*|pleite\w*|\bpede\w*|\bpedi(?:u|ram)\b|\bpugn\w*|postul\w*|pedido d[ea]|opin\w*|represent\w* pel|sob pena d[ea]|parecer|subsidiariamente|\bcaso\b|\bse for\b|\bpara que seja\b|\bindefir\w*|\bindeferi\w*|\bnega\w*)[^.;]{0,70}$|\bnao (?:foi|ha|houve|se)[^.;]{0,20}$/;

/** Quem fala é o juiz, agora ("converto", "imponho"), e não o relato do que já houve. */
const DECIDE = /^(?:indefiro|converto|decreto|mantenho|concedo|revogo|relaxo|imponho|fixo|aplico|determino|substituo|dispenso|expeca)/;
const PASSADO = /(?:beneficiad\w+|oportunidade em que|anteriormente|em outr[oa]|registros? anterior|utilizava|\bja (?:foi|havia|teve)|quando foi pres|ostenta|passagen\w*)[^.;]{0,260}$/;
const EXPOSTO = /(?:ante|diante|pelo|em face|a vista|face|por todo) (?:do |ao |de todo |d[oe] )?(?:o )?(?:exposto|acima)|iss?o posto|isto posto|posto iss?o|com ess?as consideracoes|por tais (?:razoes|fundamentos)|assim sendo/g;

/**
 * Prisão, soltura e tornozeleira DECIDIDAS na publicação. Lê a parte final (o "diante do exposto") e as ordens do juiz;
 * ignora jurisprudência, pedido, histórico e o que é de outro réu. Fato anterior só entra com data, marcado como histórico.
 */
export function prisoesEm(nome: string, classe: string, orgao: string, texto: string): EventoPrisao[] {
  const { o, t } = preparar(texto);
  if (!CRIMINAL.test(plano(classe)) && !/flagrante|codigo de processo penal|\bcpp\b/.test(t)) return [];
  if (/alimentos/.test(plano(classe))) return [];
  const varios = variosReus(t); const orgCust = /custodia/.test(plano(orgao));
  // Última parte decisória que fala de prisão.
  const marcas = [...t.matchAll(EXPOSTO)].map((m) => m.index!);
  const fala = (x: string) => PRISOES.some(([, re]) => new RegExp(re.source).test(x));
  const disp = [...marcas].reverse().find((i) => fala(t.slice(i, i + 3500))) ?? -1;
  const out: EventoPrisao[] = [];
  for (const [tipo, re] of PRISOES) {
    let melhor: { ev: EventoPrisao; peso: number } | null = null;
    for (const m of t.matchAll(re)) {
      const at = m.index!; const fim = at + m[0].length; const antes = t.slice(Math.max(0, at - 280), at);
      // "INDEFIRO os pedidos e MANTENHO a custódia": o indefiro é do pedido da defesa; quem fala agora é o juiz.
      const manda = /^(?:indefiro|decreto|converto|mantenho|concedo|revogo|relaxo|substituo|imponho)/.test(m[0]);
      if (manda ? /\b(?:nao|deixo de)\s*$/.test(antes) : PEDIDO.test(antes.slice(-90))) continue;
      if (tipo === "descumpriu" && (/\bacolho (?:a|as) justificativas?\b|justificativas?[^.;]{0,60}\bacolhid/.test(t) || /\b(?:podera|poderao|ensejar\w*|implicar\w*|acarretar\w*|importar\w*|resultar\w*)/.test(t.slice(fim, fim + 140)) || /(?:advert\w*|ciente\w*|em caso d[eo]|hipotese d[eo])[^.;]{0,60}$/.test(antes))) continue; // advertência padrão
      const decide = DECIDE.test(m[0]); const noFim = disp >= 0 && at >= disp && at < disp + 3500;
      const d = t.slice(fim, fim + 60).split(/[.;]/)[0].match(/(?:em|no dia|desde|de) (\d{2})\/(\d{2})\/(\d{4})/) || t.slice(Math.max(0, at - 90), at).match(/(\d{2})\/(\d{2})\/(\d{4}),?[^.;]{0,60}$/);
      const passado = PASSADO.test(antes);
      // Vale quem a própria frase da ordem cita. Se ela cita só outra pessoa ("alvará em favor de BELTRANA. Quanto a FULANA…"), não é do alvo.
      const de = Math.max(0, at - 200) + (t.slice(Math.max(0, at - 200), at).match(/^[\s\S]*[.;]\s/)?.[0].length || 0); const ate = fim + t.slice(fim, fim + 320).split(/[.;]\s/)[0].length;
      const perto = citaNome(nome, t.slice(de, ate)) || (!citaPessoa(o.slice(de, ate)) && citaNome(nome, t.slice(Math.max(0, at - 200), fim + (/^(?:mantenho|indefiro)/.test(m[0]) ? ate - fim : 320))));
      const todos = /\bas prisoes\b[^.;]{0,60}$/.test(antes); // "as prisões em flagrante foram convertidas": de todos os réus
      if (varios && !perto && !todos) continue; // fala de outro réu
      let peso = 0;
      if (!passado && (noFim || decide)) peso = noFim && decide ? 3 : 2;
      else if (!passado && t.length < 3000 && tipo !== "preventiva" && tipo !== "solto") peso = 2; // aviso curto, sem parte final marcada
      else if (!passado && t.length < 3000) peso = 1;
      else if (d && !passado && (tipo === "preventiva" || tipo === "solto")) peso = 1; // relato do próprio processo, com data
      if (!peso || (melhor && melhor.peso >= peso)) continue;
      const historico = peso === 1; const ini = historico ? Math.max(0, at - 90) : at;
      const volta = t.slice(Math.max(0, at - 220), fim + 60);
      melhor = { peso, ev: { tipo, historico, trecho: `${ini ? "…" : ""}${o.slice(ini, Math.max(fim, at + 60) + 230).replace(/\s+/g, " ").trim()}${o.length > Math.max(fim, at + 60) + 230 ? "…" : ""}`,
        data: d && (historico || tipo !== "tornozeleira") && !/nascid/.test(t.slice(fim, fim + 60)) ? `${d[3]}-${d[2]}-${d[1]}` : "", custodia: orgCust || /juizo da custodia|audiencias? de custodia|central de custodias?/.test(volta), perto } };
    }
    if (melhor) out.push(melhor.ev);
  }
  // Fim da tornozeleira e tornozeleira no mesmo texto: vale o fim. Decisão nova sobre a prisão derruba o relato antigo do mesmo tipo.
  return out.filter((e) => !(e.tipo === "tornozeleira" && out.some((x) => x.tipo === "retirada")));
}
