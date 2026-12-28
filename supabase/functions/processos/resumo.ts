// Resume cada processo que está na ficha: condenado ou absolvido, crime, pena, regime e situação da prisão.
// Só preenche o que o texto diz sobre ESTE alvo; na dúvida, deixa em branco.
import { lerAto } from "./atos.ts";
import { citaNome, desfechosEm, preparar, prisoesEm, type EventoPrisao } from "./desfecho.ts";

export type Publicacao = { class_name?: string | null; organ?: string | null; doc_type?: string | null; published_on?: string | null; body: string; parties?: { nome?: string; polo?: string }[] | null };
export type ResultadoLido = "condenado" | "absolvido" | "rejeitada" | "punibilidade" | "arquivado" | "andamento";
export type Resumo = { outcome: ResultadoLido; crime: string; penalty: string; regime: string; prison: string; final: "sim" | "nao_sei"; decided_on: string | null; court: string; note: string };

const plano = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const MES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const br = (d: string) => d.split("-").reverse().join("/");
const dataEm = (s: string) => {
  const a = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (a) return `${a[3]}-${a[2].padStart(2, "0")}-${a[1].padStart(2, "0")}`;
  const b = s.match(/(\d{1,2})[ºo]? de ([a-z]+) de (\d{4})/); const m = b ? MES.indexOf(b[2]) + 1 : 0;
  return b && m ? `${b[3]}-${String(m).padStart(2, "0")}-${b[1].padStart(2, "0")}` : "";
};

// ---------- Crime ----------
const CP: Record<string, string> = { "121": "Homicídio", "129": "Lesão corporal", "138": "Calúnia", "139": "Difamação", "140": "Injúria", "146": "Constrangimento ilegal", "147": "Ameaça", "147-a": "Perseguição", "147-b": "Violência psicológica", "148": "Sequestro e cárcere privado", "150": "Violação de domicílio", "155": "Furto", "157": "Roubo", "158": "Extorsão", "159": "Extorsão mediante sequestro", "163": "Dano", "168": "Apropriação indébita", "169": "Apropriação de coisa achada", "154-a": "Invasão de dispositivo", "184": "Violação de direito autoral", "228": "Favorecimento da prostituição", "268": "Infração de medida sanitária", "273": "Falsificação de medicamento", "312": "Peculato", "348": "Favorecimento pessoal", "349": "Favorecimento real", "171": "Estelionato", "180": "Receptação", "213": "Estupro", "215-a": "Importunação sexual", "217-a": "Estupro de vulnerável", "250": "Incêndio", "288": "Associação criminosa", "289": "Moeda falsa", "296": "Falsificação de selo ou sinal público", "297": "Falsificação de documento público", "298": "Falsificação de documento particular", "299": "Falsidade ideológica", "304": "Uso de documento falso", "307": "Falsa identidade", "311": "Adulteração de sinal de veículo", "329": "Resistência", "330": "Desobediência", "331": "Desacato", "333": "Corrupção ativa", "339": "Denunciação caluniosa", "340": "Comunicação falsa de crime", "344": "Coação no curso do processo", "349-a": "Entrada de celular em presídio", "351": "Fuga de pessoa presa", "359": "Desobediência a decisão judicial" };
const LEIS: Record<string, Record<string, string>> = {
  "11343": { "28": "Posse de droga para uso", "33": "Tráfico de drogas", "34": "Maquinário para o tráfico", "35": "Associação para o tráfico", "37": "Informante do tráfico" },
  "10826": { "12": "Posse de arma de fogo", "14": "Porte ilegal de arma de fogo", "15": "Disparo de arma de fogo", "16": "Posse ou porte de arma de uso restrito", "17": "Comércio ilegal de arma" },
  "8069": { "244-b": "Corrupção de menores" }, "11340": { "24-a": "Descumprimento de medida protetiva" },
  "9503": { "302": "Homicídio no trânsito", "303": "Lesão corporal no trânsito", "306": "Embriaguez ao volante", "308": "Racha", "309": "Dirigir sem habilitação", "310": "Entregar veículo a pessoa não habilitada", "311": "Velocidade incompatível" },
  "12850": { "2": "Organização criminosa" }, "9613": { "1": "Lavagem de dinheiro" }, "3688": { "19": "Porte de arma branca", "21": "Vias de fato", "42": "Perturbação do sossego" },
};
const LEI_NOME: Record<string, string> = { cp: "CP", "11343": "Lei 11.343/06", "10826": "Lei 10.826/03", "8069": "ECA", "11340": "Lei Maria da Penha", "9503": "CTB", "12850": "Lei 12.850/13", "9613": "Lei 9.613/98", "3688": "Lei das Contravenções" };
const LEI = /lei de drogas|estatuto do desarmamento|\bld\b|\bed\b|codigo de processo penal|\bcpp\b|codigo penal|\bcpb?\b|codigo de transito|\bctb\b|estatuto da crianca|\beca\b|lei(?: federal)?\s*(?:n[ºo°.]*\s*)*(\d{1,2}\.?\d{3})|\b(11\.?343|10\.?826)\b/g;
/** "Roubo (art. 157 do CP) e corrupção de menores (art. 244-B do ECA)". Artigo de cálculo de pena não é crime. */
export function crimesEm(trecho: string): string {
  const t = plano(trecho); const leis = [...t.matchAll(LEI)].map((m) => ({ i: m.index!, l: /drogas|^ld$/.test(m[0]) ? "11343" : /desarm|^ed$/.test(m[0]) ? "10826" : m[1] || m[2] ? (m[1] || m[2]).replace(".", "") : /processo|cpp/.test(m[0]) ? "cpp" : /transito|ctb/.test(m[0]) ? "9503" : /eca|estatuto/.test(m[0]) ? "8069" : "cp" }));
  const out = new Map<string, string>(); let tentado = false;
  for (const m of t.matchAll(/\b(?:arts?\.?|artigos?|previst[oa]s? n[oa]s?|c\.?\/?c\.?)\s*(\d{1,3}(?:\s?-\s?[a-z]\b)?)[º°o]?((?:[^;.]|\.(?=\d)){0,40}?\b(?:e|,)\s*(\d{3}(?:-[a-z]\b)?)\b(?=\s*(?:,|do|da|c\/c)))?/g)) {
    const lei = leis.find((x) => x.i > m.index!); if (!lei || lei.i - m.index! > 170 || lei.l === "cpp") continue;
    const nums = [m[1], m[3]].filter(Boolean).map((n) => n.replace(/\s/g, ""));
    for (const n of nums) {
      if (lei.l === "cp" && n === "14") { tentado = true; continue; }
      const nome = lei.l === "cp" ? CP[n] || (Number(n.slice(0, 3)) >= 121 ? "Crime" : "") : LEIS[lei.l]?.[n]; if (!nome) continue;
      const resto = t.slice(m.index!, Math.min(lei.i, m.index! + 70)).split(/c\/c|\bart/)[1] || "";
      const extra = n === "155" && lei.l === "cp" && /§\s*4/.test(resto) ? " qualificado" : n === "180" && /§\s*1/.test(resto) ? " qualificada" : n === "157" && /§\s*2/.test(resto) ? " majorado" : n === "121" && /§\s*2/.test(resto) ? " qualificado" : "";
      if (!out.has(nome) || extra) out.set(nome, `${nome}${extra} (art. ${n.toUpperCase()} ${lei.l === "9503" || lei.l === "cp" || lei.l === "8069" ? "do" : "da"} ${LEI_NOME[lei.l]})`);
    }
  }
  const l = [...out.values()].map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x));
  return l.length ? (l.length > 1 ? `${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}` : l[0]) + (tentado ? ", tentativa" : "") : "";
}

// ---------- Pena ----------
const PENA = /(\d{1,2})\s*(?:\([^)]{2,25}\)\s*)?(anos?|m[eê]s(?:es)?)\b((?:\s*,?\s*(?:e\s*)?(?:de\s*)?\d{1,2}\s*(?:\([^)]{2,25}\)\s*)?(?:m[eê]s(?:es)?|dias?)(?!\s*-?\s*multa)\b){0,2})\s*,?\s*(?:de\s+)?(?:pena\s+(?:privativa\s+de\s+liberdade|de)\s+)?(?:(reclus[ãa]o|deten[çc][ãa]o|pris[ãa]o simples)|(?=[^.;]{0,40}(?:regime|dias-multa)))/gi;
function escrevePena(m: RegExpMatchArray) {
  const partes = [...`${m[1]} ${m[2]} ${m[3] || ""}`.replace(/\([^)]*\)/g, " ").matchAll(/(\d{1,2})\s*(ano|m[eê]s|dia)/gi)].map((x) => { const n = Number(x[1]); const u = plano(x[2]); return { n, txt: `${n} ${u === "ano" ? (n === 1 ? "ano" : "anos") : u === "mes" ? (n === 1 ? "mês" : "meses") : n === 1 ? "dia" : "dias"}` }; }).filter((x) => x.n);
  const tipo = plano(m[4] || ""); const l = partes.map((p) => p.txt);
  return `${l.length > 1 ? `${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}` : l[0] || ""}${tipo ? ` de ${tipo.startsWith("recl") ? "reclusão" : tipo.startsWith("det") ? "detenção" : "prisão simples"}` : ""}`;
}
const REGIME = /regime\s*(?:prisional\s*)?(?:inicial(?:mente)?\s*)?(?:de cumprimento (?:da|de) pena\s*)?(?:sera |sendo )?(?:o |e o |no |inicialmente )*[“"']?(fechado|semi-?\s?aberto|aberto)/g;

// ---------- De quem o juiz fala ----------
const NAO_NOME = /^(?:c[óo]digo|lei|minist[ée]rio|estado|poder|justi[çc]a|comarca|vara|belo|minas|tribunal|r[ée]us?|acusad|denunciad|sentenciad|autor|juiz|ju[íi]zo|art|an[uú]ncia|diante|pena|constitui|cumpr|public|intim|central|direito|ordem|ap[oó]s|em |na |no |pris|deten|reclus|regime|santa|rua|dje|supremo|superior|esp[íi]rito)/i;
const NOME = /\b[A-ZÀ-Ý][A-Za-zÀ-ÿ']+(?:\s+(?:d[aeo]s?|e|[A-ZÀ-Ý][A-Za-zÀ-ÿ']+)){1,7}/g;
type Quem = "alvo" | "outro" | "ninguem";
function quem(nome: string, original: string, outros: string[]): Quem {
  if (citaNome(nome, plano(original))) return "alvo";
  if (outros.some((o) => citaNome(o, plano(original)))) return "outro";
  for (const m of original.matchAll(NOME)) { const w = m[0].split(/\s+/).filter((x) => /^[A-ZÀ-Ý]/.test(x)); if (w.length >= 3 && !w.some((x) => NAO_NOME.test(x)) ) return "outro"; }
  return "ninguem";
}
const VERBO = /\b(condenar|condeno|condenando|condenou|condenad[oa]s?|absolver|absolvo|absolvendo|absolveu|absolvid[oa]s?)\b/g;
const HIPOTESE = /(?:\brequer\w*|pleite\w*|\bpede\w*|\bpediu|\bpugn\w*|busca\w*|pedido d[ea]|postul\w*|alega\w*|sustent\w*|\bcaso|\bse for|eventual\w*|venha a ser|tese\w*|hipotese\w*|nao ha falar|para que seja|opin\w*|manifest\w*|anteriormente|reincid\w*|antecedent\w*|ja foi|ostenta|outr[oa] processo|execucao n|motivos? (?:para|de)|incapa\w+)[^.;]{0,120}$/;

/** De quem fala um "foi condenado": o último réu citado antes. */
function ultimoCitado(nome: string, antes: string, outros: string[]): Quem {
  const fim = (n: string) => { const w = plano(n).replace(/[^a-z ]/g, " ").split(/\s+/).filter((x) => x.length > 2); let f = -1; if (w.length < 2) return f; for (const m of antes.matchAll(new RegExp(`\\b${w[0]}\\s+(?:d[aeo]s?\\s+)?${w[1]}\\b`, "g"))) f = m.index!; return f; };
  const a = fim(nome); const b = Math.max(-1, ...outros.map(fim)); return a < 0 && b < 0 ? "ninguem" : a > b ? "alvo" : "outro";
}
type Sentenca = { em: string; note?: string; outcome: ResultadoLido; crime: string; penalty: string; regime: string; data: string; peso: number; livre: boolean };
function sentenca(nome: string, p: Publicacao): Sentenca | null {
  const { o, t } = preparar(p.body); const longo = t.length > 6000; const classe = plano(p.class_name || "");
  if (!/penal|criminal|juri|flagrante|maria da penha|inquerito|toxico|apelacao|recurso|embargos|crime|habeas/.test(classe) && !/codigo penal|reclusao|detencao/.test(t)) return null;
  const outros = (p.parties || []).filter((x) => x.nome && x.polo !== "A" && !citaNome(nome, plano(x.nome!)) && !/minist|defensoria|estado|policia|advog/i.test(x.nome!)).map((x) => x.nome!);
  const varios = outros.length > 0 || /\b(?:reus|acusados|denunciados|sentenciados)\b/.test(t);
  const vs = [...t.matchAll(VERBO)].map((m) => ({ i: m.index!, v: m[1] }));
  const disp = Math.max(...[...t.matchAll(/\bjulg(?:o|ando|ou|aram)\b[^.;]{0,60}\bprocedentes?\b|\bimprocedentes?\b/g)].map((m) => m.index!), -1);
  let cond: { i: number; peso: number } | null = null; let abs: { i: number; peso: number } | null = null;
  vs.forEach(({ i, v }, k) => {
    const antes = t.slice(Math.max(0, i - 140), i); const fim = Math.min(vs[k + 1]?.i ?? Infinity, i + 340); const oDepois = o.slice(i + v.length, fim); const depois = t.slice(i + v.length, fim);
    if (/custas|honorarios|indeniza|multa por|litigancia/.test(depois.slice(0, 70)) && !/reclusao|detencao/.test(depois.slice(0, 120))) return;
    if (/^ (?:sumari|criminal|penal|transitad|anterior|definitiv|posterior)/.test(depois)) return;
    const manda = /^(?:condeno|condenando|absolvo|absolvendo)$/.test(v) || disp >= 0 && i > disp && i - disp < 400;
    if (!manda && HIPOTESE.test(antes)) return;
    if (longo && !manda) return; // na sentença inteira só vale o dispositivo
    const penal = /art|crime|delito|pena|sancoes|incurso|pratica|imputa|denuncia|acusacao|386|falta de prova|insufici/.test(depois) || /penal|denuncia|punitiva/.test(antes);
    if (!penal) return;
    let q = quem(nome, oDepois.slice(0, 200), outros);
    if (/^condenad|^absolvid/.test(v) || (/^condenou|^absolveu/.test(v) && q !== "alvo")) { const qa = ultimoCitado(nome, t.slice(longo ? Math.max(0, i - 400) : 0, i), outros); if (qa !== "ninguem") q = qa; }
    if (q === "outro" || (q === "ninguem" && varios && !citaNome(nome, t.slice(Math.max(0, i - 700), i)))) return;
    const peso = (manda ? 2 : 1) + (q === "alvo" ? 2 : 0);
    if (v.startsWith("cond")) { if (!cond || peso > cond.peso) cond = { i, peso }; } else if (!abs || peso > abs.peso) abs = { i, peso };
  });
  const c = cond as { i: number; peso: number } | null; const a = abs as { i: number; peso: number } | null;
  const dataDe = (i: number) => {
    const j = t.slice(Math.max(0, i - 170), i + 330).replace(/(?:nascid[oa]|nasc|data de nascimento|\bdn\b|fatos?|filh[oa])[^.;]{0,70}?(?:\d{2}\/\d{2}\/\d{4}|\d{1,2} de [a-z]+ de \d{4})/g, " ");
    const m = j.match(/(?:condenad[oa]|absolvid[oa]|sentenca|juizo|proferid[oa]|datada|penal|lei[^,;]{0,25})[.,]?[^.;]{0,30}?\b(?:em|de|no dia|aos)\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2}[ºo]? de [a-z]+ de \d{4})/);
    const d = m ? dataEm(m[1]) : ""; return d && d > "1995" && (!p.published_on || d <= p.published_on) ? d : longo && p.published_on ? p.published_on : "";
  };
  if (c) {
    const fimFrase = o.slice(c.i, c.i + 420); const corte = plano(fimFrase).search(/passo a|fixacao da pena|diretrizes|as penas? de|a pena|absolv|atento/);
    let crime = crimesEm(corte > 25 ? fimFrase.slice(0, corte) : fimFrase); if (!crime) crime = crimesEm(o.slice(Math.max(0, c.i - 260), c.i + 420));
    // Pena: no aviso curto, a primeira depois de "condenado"; na sentença inteira, a última "definitiva" do trecho que trata deste alvo.
    const ate = longo ? o.length : c.i + 900; const alvoOuNada = (i: number) => {
      if (!varios) return true;
      let mais = -1; let dele = true; const seg = t.slice(c.i, i); // ninguém citado depois: segue sendo o alvo
      const pos = (n: string) => { const ps = plano(n).split(/\s+/).filter((w) => w.length > 2); return Math.max(seg.lastIndexOf(ps.join(" ")), seg.lastIndexOf(`${ps[0]} ${ps[1] || ""}`.trim())); };
      mais = pos(nome); for (const x of outros) if (pos(x) > mais) { mais = pos(x); dele = false; } return dele;
    };
    const penas = [...o.slice(c.i, ate).matchAll(PENA)].map((m) => ({ m, i: c.i + m.index! })).filter((x) => alvoOuNada(x.i));
    let pena = "", pi = -1, note = "";
    if (longo) {
      const def = penas.filter((x) => /(?:definitiv\w*|concretiz\w*|torno|totaliz\w*|pena (?:final|total)|somatorio|unificad\w*|perfaz\w*|condenad[oa] a)[^.;]{0,110}$/.test(t.slice(Math.max(0, x.i - 150), x.i)) && !/(?:cominad|abstrat|minim|maxim|detra)[^.;]{0,60}$/.test(t.slice(Math.max(0, x.i - 90), x.i)));
      let u: (typeof def)[number] | undefined = def[def.length - 1];
      const soma = (x: { i: number }) => /(?:som[ao]\w*|total\w*|concretiz\w*|unific\w*|concurso (?:material|formal)|continuidade)/.test(t.slice(Math.max(0, x.i - 330), x.i));
      const difs = new Set(def.map((x) => escrevePena(x.m)));
      if (u && difs.size > 1 && !soma(u)) { // uma pena por crime e nenhuma soma: procura a frase que junta tudo
        const depois = penas.filter((x) => x.i > u!.i && /penas?:? privativas? de liberdade[^.;]{0,40}$/.test(t.slice(Math.max(0, x.i - 80), x.i)));
        if (depois.length) { u = depois[0]; const y = penas.find((x) => x.i > u!.i + u!.m[0].length - 1 && x.i < u!.i + u!.m[0].length + 8 && plano(x.m[4] || "") !== plano(u!.m[4] || "")); pena = escrevePena(u.m) + (y ? ` e ${escrevePena(y.m)}` : ""); pi = u.i; }
        else { note = "A sentença traz mais de uma pena. Veja no PDF."; pi = u.i; }
      } else if (u) { pena = escrevePena(u.m); pi = u.i; }
    } else {
      // Mais de uma pena no aviso: a "total"/"definitiva" ganha da primeira.
      const u = penas.find((x) => /(?:total|definitiv|unificad|final)\w*[^.;]{0,60}$/.test(t.slice(Math.max(0, x.i - 80), x.i))) || penas[0]; if (u) { pena = escrevePena(u.m); pi = u.i; }
    }
    let regime = "";
    if (pi >= 0) {
      const seg = t.slice(pi, pi + (longo ? 6000 : 500));
      const rs = [...seg.matchAll(REGIME)].filter((m) => alvoOuNada(pi + m.index!) && !/(?:requer|pleit|pugn|sumula|imposicao|progress)[^.;]{0,60}$/.test(seg.slice(Math.max(0, m.index! - 90), m.index!)));
      const f = rs.find((m) => /(?:fixo|estabelec\w*|inicial|cumpri\w*|determino)[^.;]{0,90}$/.test(seg.slice(Math.max(0, m.index! - 110), m.index! + 18))) || rs[0];
      const r = f?.[1].replace(/[-\s]/g, "") || ""; regime = r;
    }
    const livre = /(?:conced\w*|defiro|direito|podera|faculto|permito|assegur\w*)[^.;]{0,50}recorrer em liberdade/.test(t.slice(c.i)) && !/(?:nego|nao (?:conced|faculto|podera)|indefiro)[^.;]{0,50}recorrer em liberdade/.test(t.slice(c.i));
    if (!crime && !pena) return null;
    return { em: p.published_on || "", outcome: "condenado", crime, penalty: pena, note, regime, data: dataDe(c.i), peso: c.peso, livre };
  }
  if (a) return { em: p.published_on || "", outcome: "absolvido", crime: crimesEm(o.slice(Math.max(0, a.i - 200), a.i + 330)), penalty: "", regime: "", data: dataDe(a.i), peso: a.peso, livre: false };
  const de = (re: RegExp) => [...t.matchAll(re)].find((m) => !HIPOTESE.test(t.slice(Math.max(0, m.index! - 120), m.index!)) && !/\bnao (?:e caso|ha|houve|foi|se)[^.;]{0,40}$|causas? d[ea][^.;]{0,20}$/.test(t.slice(Math.max(0, m.index! - 60), m.index!)) && (!varios || quem(nome, o.slice(Math.max(0, m.index! - 200), m.index! + 260), []) === "alvo"));
  const pu = de(/\b(?:declar(?:o|ou|ada|ando)|julg(?:o|ou|ada|ando)|reconheco|decret(?:o|ou|ada))\b[^.;]{0,60}\bextint\w*[^.;]{0,30}punibilidade/g);
  if (pu) return { em: p.published_on || "", outcome: "punibilidade", crime: "", penalty: "", regime: "", data: dataDe(pu.index!), peso: 2, livre: false };
  const re = de(/\brejeit(?:o|ou|ada)\b[^.;]{0,14}\bdenuncia\b/g); if (re) return { em: p.published_on || "", outcome: "rejeitada", crime: "", penalty: "", regime: "", data: dataDe(re.index!), peso: 2, livre: false };
  const ar = de(/\b(?:determino|homologo|defiro|acolho|promovo|ordeno)\b[^.;]{0,50}\barquivamento\b[^.;]{0,40}(?:inquerito|pecas|procedimento investigat|termo circunstanciado)/g);
  if (ar) return { em: p.published_on || "", outcome: "arquivado", crime: "", penalty: "", regime: "", data: dataDe(ar.index!), peso: 2, livre: false };
  return null;
}

const dias = (de: string, ate: string) => Math.round((Date.parse(ate) - Date.parse(de)) / 864e5);
/** Situação da prisão em uma linha, pela publicação mais recente que decide algo. */
function prisao(nome: string, pubs: Publicacao[], s: Sentenca | null): string {
  const evs = pubs.flatMap((p, k) => prisoesEm(nome, p.class_name || "", p.organ || "", p.body).map((e) => ({ e, em: p.published_on || "", k }))).filter((x) => !x.e.historico || ["preventiva", "solto"].includes(x.e.tipo));
  let desde = ""; let ditos = 0;
  for (const p of pubs) {
    const { t } = preparar(p.body); const m = t.match(/(?:pres[oa]|custodiad[oa]|segregad[oa])\s*(?:cautelarmente|preventivamente|provisoriamente)?[^.;]{0,50}\bdesde\s*(?:o dia\s*)?(\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2} de [a-z]+ de \d{4})/);
    const so = !(p.parties || []).some((x) => x.polo === "P" && x.nome && !citaNome(nome, plano(x.nome)));
    // "As prisões em flagrante foram convertidas em preventivas, em 13/09/2026"
    const cv = t.match(/\b(a prisao|as prisoes|flagrante)\b[^.;]{0,60}convertid[ao]s? em (?:prisao |prisoes )?preventivas?,? (?:em|no dia|aos) (\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2} de [a-z]+ de \d{4})/);
    if (!m && cv && !desde && (so || cv[1] === "as prisoes" || citaNome(nome, t.slice(Math.max(0, cv.index! - 200), cv.index! + 160)))) { desde = dataEm(cv[2]); continue; }
    if (!m || !(so || citaNome(nome, t.slice(Math.max(0, m.index! - 200), m.index! + 60)))) continue;
    desde = dataEm(m[1]); ditos = Number(t.slice(m.index!, m.index! + 260).match(/totaliz\w*[^.;]{0,50}?(\d{1,4}) (?:\([^)]*\) )?dias/)?.[1] || 0);
  }
  const condenado = s?.outcome === "condenado";
  if (!evs.length) return desde ? `Prisão desde ${br(desde)}` : s?.livre ? "Pode recorrer em liberdade" : "";
  evs.sort((a, b) => a.k - b.k || Number(!a.e.historico) - Number(!b.e.historico) || (a.e.data || a.em).localeCompare(b.e.data || b.em));
  const u = evs[evs.length - 1]; const junto = evs.filter((x) => x.k === u.k && !x.e.historico).map((x) => x.e.tipo); const quando = br(u.e.data || u.em);
  const tem = (x: EventoPrisao["tipo"]) => junto.includes(x) || u.e.tipo === x;
  const prev = evs.find((x) => x.e.tipo === "preventiva"); const cust = evs.some((x) => x.e.custodia && x.e.tipo === u.e.tipo) ? ", na audiência de custódia" : "";
  const torn = tem("tornozeleira") ? ", com tornozeleira" : "";
  if (evs.some((x) => x.k === u.k && x.e.tipo === "solto" && /prisao domiciliar/.test(plano(x.e.trecho)))) return `Prisão domiciliar em ${quando}${torn}`; // alvará só para ir para casa
  if (tem("solto")) { const d = prev && prev.k < u.k && /^…?conver/i.test(prev.e.trecho) ? /* só da conversão do flagrante: decreto pode demorar a ser cumprido */ dias(prev.e.data || prev.em, u.e.data || u.em) : 0; return `Soltura em ${quando}${cust}${torn}${d > 0 ? `, após cerca de ${d} dias de preventiva` : ""}`; }
  // Prisão anterior a uma sentença que a encerrou ou deixou recorrer solto não é a situação de hoje.
  if (s && u.em < s.em) { if (condenado && s.livre) return "Pode recorrer em liberdade"; if (!condenado) return tem("preventiva") ? `Teve preventiva em ${br(u.e.data || u.em)}, antes desta decisão` : ""; }
  if (tem("domiciliar")) return `Prisão domiciliar em ${quando}${torn}`;
  if (tem("preventiva")) {
    const ini = desde || prev!.e.data || ""; const d = ditos || (ini && condenado && s!.data > ini ? dias(ini, s!.data) : 0);
    const manteve = /^…?(?:mant|indefiro)/i.test(u.e.trecho) && u.em && u.em !== ini && !(condenado && u.em === s!.em);
    if (manteve) return ini ? `Prisão preventiva desde ${br(ini)}, mantida em ${br(u.em)}` : `Preventiva mantida em ${br(u.em)}`;
    return `${condenado && u.em === s!.em ? "Preventiva mantida na sentença" : "Prisão preventiva"}${ini ? `, desde ${br(ini)}${condenado && d ? ` (${d} dias até a sentença)` : ""}` : condenado && u.em === s!.em ? "" : ` em ${br(prev!.em)}${cust}`}`;
  }
  return tem("retirada") ? `Tornozeleira retirada em ${quando}` : tem("descumpriu") ? `Descumpriu medida, segundo decisão de ${quando}` : `Tornozeleira em ${quando}`;
}

/** "M.P.E." num processo que é dele: o diário escondeu o nome. Troca pelas iniciais do alvo só para ler. */
function semIniciais(nome: string, p: Publicacao): Publicacao {
  const l = nome.trim().split(/\s+/).filter((w) => !/^(d[aeo]s?|e)$/i.test(w)).map((w) => w[0].toUpperCase()); if (l.length < 3) return p;
  const re = new RegExp(`(?<![A-Za-z.])${l.join("\\.\\s?(?:[DE]\\.\\s?)?")}\\.?(?![A-Za-z])`, "g");
  return { ...p, body: (p.body || "").replace(re, nome.toUpperCase()), parties: (p.parties || []).map((x) => ({ ...x, nome: (x.nome || "").replace(re, nome.toUpperCase()) })) };
}
/** Um processo, várias publicações: vale a decisão mais recente; dados que ela não repete vêm das anteriores. */
export function resumirProcesso(nome: string, publicacoes: Publicacao[]): Resumo | null {
  const pubs = publicacoes.map((p) => semIniciais(nome, p)).filter((p) => p.body).sort((a, b) => (a.published_on || "").localeCompare(b.published_on || ""));
  let s: Sentenca | null = null; let final: Resumo["final"] = "nao_sei"; let court = ""; const penas = new Set<string>();
  for (const p of pubs) {
    const n = sentenca(nome, p);
    if (n) {
      if (n.outcome === "condenado" && n.penalty) penas.add(n.penalty);
      if (s && s.outcome === n.outcome) s = { ...n, crime: n.crime || s.crime, penalty: n.penalty || s.penalty, regime: n.regime || (n.penalty && n.penalty !== s.penalty ? "" : s.regime), data: s.data || n.data, livre: n.livre || s.livre };
      else if (!s || n.peso >= 2) s = n;
      if (s.data === n.data || !court) court = p.organ || court;
    }
    if (s && p.body.length < 6000 && /(?:sentenca|acordao|condenacao|decisao|feito|autos)[^.;]{0,60}transit(?:ou|ad[oa]) em julgado|certidao de transito em julgado|transitou em julgado/.test(plano(p.body))) final = "sim";
  }
  const prison = prisao(nome, pubs, s);
  // Saiu sentença, mas o diário só trouxe o aviso: "sem sentença" seria errado.
  const so = s ? undefined : pubs.filter(avisoDeSentenca).pop();
  const lida = so && pubs.some((p) => { const l = lerAto(p.doc_type || "", p.body); return !l.falta && l.ato === "sentenca" && dias(p.published_on || "", so.published_on || "") < 45; }); // a sentença veio do PJe
  const aviso = so && !lida ? `${AVISO} neste processo (aviso de ${br(so.published_on || "")}), mas o diário não traz o texto. Veja no PJe.` : "";
  if (!s && !prison && !aviso) return null;
  // O diário avisa que o recurso foi julgado, mas não diz o resultado: a pena pode ter mudado.
  const depois = s ? pubs.map((p) => ({ p, d: dispositivoDe(p.body) })).filter((x) => x.d && x.d.em > (s!.data || s!.em)).pop()?.d : null;
  const recurso = !depois && (s?.outcome === "condenado" || s?.outcome === "absolvido") ? pubs.filter((p) => (p.published_on || "") > (s!.data || s!.em) && avisoDeAcordao(p)).pop() : undefined;
  return { outcome: s?.outcome || "andamento", crime: s?.crime || "", penalty: s?.penalty || "", regime: s?.regime || "", prison, final, decided_on: s?.data || null, court: court || pubs[pubs.length - 1]?.organ || "",
    note: aviso || (depois ? `Recurso julgado em ${br(depois.em)}: ${depois.texto}. ${depois.manteve ? "A sentença foi mantida." : "A sentença pode ter mudado; confira no tribunal."}` : recurso ? `O tribunal julgou um recurso (aviso de ${br(recurso.published_on!)}), mas o diário não diz o resultado. Confira no tribunal.` : s?.outcome === "condenado" ? (penas.size > 1 ? `As publicações trazem penas diferentes: ${[...penas].join("; ")}. Confira no PDF.` : s.penalty ? "" : s.note || "") : "") };
}

/** 'Publicado o dispositivo do acórdão em 05/10/2022 : "NEGARAM PROVIMENTO"': o resultado do recurso em uma frase. */
export function dispositivoDe(texto: string) {
  const m = (texto || "").match(/dispositivo do ac[óo]rd[ãa]o em (\d{2})\/(\d{2})\/(\d{4})\s*:\s*["“']+([^"”]{4,400})/i); if (!m) return null;
  const t = m[4].replace(/\s+/g, " ").replace(/[.\s]+$/, "").toLowerCase(); const p = plano(t);
  return { em: `${m[3]}-${m[2]}-${m[1]}`, texto: t, manteve: /neg(?:aram|ou|ado)[^.]{0,30}provimento|nao provido|desprov/.test(p) && !/\bder(?:am|ou)\b|\bdeu\b|parcial|\bprovido em parte|reduz|absolv|decot|de oficio|alter/.test(p) };
}
/** Aviso de que uma apelação foi julgada, sem dizer como. Habeas corpus não muda a sentença. */
export const avisoDeAcordao = (p: Publicacao) => { const l = lerAto(p.doc_type || "", p.body); return l.falta && (l.ato === "acordao" || /remessa para ciencia do acordao/.test(plano(p.body))) && /apelacao|embargos infringentes/.test(plano(p.class_name || "")); };
/** Aviso de que saiu sentença, com o texto só no tribunal. */
export const avisoDeSentenca = (p: Publicacao) => { const l = lerAto(p.doc_type || "", p.body); return l.falta && l.ato === "sentenca" && !/conclus\w*[^.;]{0,30}sentenca/.test(plano(p.body)); };
const AVISO = "Saiu sentença";
/** Só se sabe que saiu sentença; o resultado não está no diário. */
export const soAviso = (r: { outcome: string; note?: string } | null | undefined) => Boolean(r && r.outcome === "andamento" && r.note?.startsWith(AVISO));
const RELEVANTE = /denuncia|28-a|nulidade|liberdade|\bpris(?:ao|oes)\b|\bpres[oa]\b|regime|protetiva|busca e apreensao|sigilo|punibilidade|persecucao|monitora|\bpenas?\b|soltura|custodia|absolv|conden|pronunci/;
/** A publicação decide algo que interessa? Trâmite, vista, pauta, remessa e "caráter informativo" não. */
export function decideAlgo(nome: string, p: Publicacao): boolean {
  const l = lerAto(p.doc_type || "", p.body);
  if (dispositivoDe(p.body)) return true;
  if (!l.falta && (l.ato === "sentenca" || l.ato === "acordao")) return true;
  if (!l.falta && l.ato === "decisao" && RELEVANTE.test(plano(l.trecho))) return true;
  const r = resumirProcesso(nome, [p]);
  return (r !== null && !(soAviso(r) && !r.prison)) || desfechosEm(nome, p.class_name || "", p.body).length > 0; // na dúvida, a pessoa lê
}

const corta = (t: string, n: number) => { const x = t.replace(/\s+/g, " ").trim(); return x.length <= n ? x : `${x.slice(0, n).replace(/\s+\S*$/, "")}…`; };
const PRISAO_FRASE: Record<EventoPrisao["tipo"], string> = { preventiva: "Decretou a preventiva", solto: "Mandou soltar", tornozeleira: "Impôs tornozeleira", retirada: "Tirou a tornozeleira", domiciliar: "Deu prisão domiciliar", descumpriu: "Apontou descumprimento de medida" };
/** O que o juiz decidiu neste documento, em uma linha. */
export function resumirDecisao(nome: string, pub: Publicacao): string {
  const p = { ...semIniciais(nome, pub) }; p.body = p.body.split(/Assinado eletronicamente por/i)[0];
  const { o, t } = preparar(p.body); const f: string[] = [];
  const s = sentenca(nome, p);
  if (s) f.push(s.outcome === "condenado" ? `Condenou${s.penalty ? ` a ${s.penalty}` : ""}${s.regime ? `, regime ${s.regime}` : ""}` : s.outcome === "absolvido" ? "Absolveu" : s.outcome === "rejeitada" ? "Rejeitou a denúncia" : s.outcome === "punibilidade" ? "Declarou extinta a punibilidade" : "Mandou arquivar");
  for (const e of prisoesEm(nome, p.class_name || "", p.organ || "", p.body)) if (!e.historico) f.push(e.tipo === "preventiva" && /^…?(?:mant|indefiro)/i.test(e.trecho) ? "Manteve a preventiva" : PRISAO_FRASE[e.tipo]);
  if (/\brecebo (?:integralmente )?a (?:presente )?denuncia\b/.test(t)) f.push("Recebeu a denúncia: virou réu");
  if (/\bdesmembramento\b/.test(t) && /\b(?:defiro|determino|acolho)\b[^.;]{0,90}\bdesmembramento\b/.test(t)) f.push(`Separou parte do caso em outro inquérito${/desmembramento[^.;]{0,160}organizacao criminosa/.test(t) ? ", para apurar organização criminosa" : ""}`);
  if (/\b(?:defiro|autorizo|decreto|determino)\b[^.;]{0,110}\bbusca e apreensao\b/.test(t)) f.push("Autorizou busca e apreensão");
  if (/\b(?:defiro|autorizo|decreto|determino)\b[^.;]{0,110}\b(?:quebra|afastamento)\b[^.;]{0,30}\bsigilo\b/.test(t)) f.push("Autorizou quebra de sigilo");
  const aud = t.match(/\b(?:designo|redesigno|remarco)\b[^.;]{0,120}\baudiencia\b[^.;]{0,120}?(\d{1,2}\/\d{1,2}\/\d{4}|\d{1,2} de [a-z]+ de \d{4})/) || t.match(/\b(?:designo|redesigno|remarco)\b[^.;]{0,60}?(\d{1,2}\/\d{1,2}\/\d{4})[^.;]{0,80}\baudiencia\b/);
  if (aud) f.push(`Marcou audiência para ${br(dataEm(aud[1]))}`);
  if (!f.length && /oferec\w+ (?:a |de )?denuncia/.test(t) && /\bremessa\b[^.;]{0,80}\bju[ií]zo competente|\bcessada a competencia/.test(t)) f.push("Ministério Público denunciou; caso enviado à vara criminal");
  if (!f.length) {
    const m = [...t.matchAll(/\b(indefiro|defiro|autorizo|acolho|rejeito|julgo prejudicad[oa])\b,?\s/g)].pop();
    if (m) { const v: Record<string, string> = { indefiro: "Negou", defiro: "Aceitou", autorizo: "Autorizou", acolho: "Acolheu", rejeito: "Rejeitou" }; f.push(`${v[m[1]] || "Julgou prejudicado"} ${corta(o.slice(m.index! + m[0].length).split(/[.;]|, (?:agora|uma vez|tendo|nos termos|por |pois|determinando|eis|haja)/)[0], 90)}`); }
  }
  // O juiz diz que ELE é reincidente (e não outro réu).
  const pn = plano(nome).split(/\s+/)[0]; const outros = (p.parties || []).map((x) => plano(x.nome || "").split(/\s+/)[0]).filter((x) => x && x !== pn);
  const re = [...t.matchAll(new RegExp(`\\b${pn}\\b([^.]{0,220}?)\\breincidente\\b`, "g"))].find((m) => !outros.some((x) => m[1].includes(x)) && !/\bnao\b|primari/.test(m[1]));
  if (re) f.push("cita que é reincidente");
  if (!f.length) { const l = lerAto(p.doc_type || "", p.body); return corta(l.trecho.replace(/^…/, "") || "Andamento do processo", 110); }
  const u = [...new Set(f)].slice(0, 4); return u.map((x, i) => (i ? x.charAt(0).toLowerCase() + x.slice(1) : x)).join("; ");
}
