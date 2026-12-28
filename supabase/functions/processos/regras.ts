// Regras de conferência: decide o quanto uma publicação combina com o alvo.
export type Alvo = { name: string; document?: string; notes?: string; mother?: string; birth?: string };
export type Item = { texto?: string; destinatarios?: { nome?: string; polo?: string }[] };

export const norm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const PARTICULAS = new Set(["DE", "DA", "DO", "DAS", "DOS", "E"]);
export const palavras = (s: string) => norm(s).split(" ").filter((w) => w && !PARTICULAS.has(w));
const mesmoNome = (a: string, b: string) => { const x = palavras(a), y = palavras(b); return x.length > 0 && x.join(" ") === y.join(" "); };

export function cpfValido(d: string) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += Number(d[i]) * (n + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(d[n])) return false;
  }
  return true;
}
const CPF = /(?<!\d)(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})[-\s]?(\d{2})(?!\d)/g;
/** CPFs válidos num texto. Nº de RG, telefone e REDS não passam no dígito verificador (quase sempre). */
export const cpfsEm = (t: string) => [...new Set([...(t || "").matchAll(CPF)].map((m) => m.slice(1, 5).join("")).filter(cpfValido))];
/** CPF do cadastro: o campo de documento vale; nas observações, só quando está escrito "CPF" antes. */
export function cpfDoAlvo(a: Alvo) {
  const doc = cpfsEm(a.document || "");
  if (doc.length === 1) return doc[0];
  const nota = [...(`${a.document || ""}\n${a.notes || ""}`).matchAll(/CPF\D{0,12}(\d{3}\.?\s?\d{3}\.?\s?\d{3}-?\s?\d{2})(?!\d)/gi)].map((m) => m[1].replace(/\D/g, "")).filter(cpfValido);
  const unicos = [...new Set(nota)];
  return unicos.length === 1 ? unicos[0] : null; // dois CPFs diferentes no cadastro: não adivinha
}
export const formataCpf = (d: string) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
/** Nome completo o bastante para pesquisar sem trazer meio mundo. */
export const nomePesquisavel = (n: string) => palavras(n).filter((w) => w.length > 1 && !/\d/.test(w)).length >= 3;

const ENT: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", ordm: "º", ordf: "ª", ndash: "–", mdash: "—", sect: "§",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", atilde: "ã", otilde: "õ", acirc: "â", ecirc: "ê", ocirc: "ô", agrave: "à", ccedil: "ç",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Atilde: "Ã", Otilde: "Õ", Acirc: "Â", Ecirc: "Ê", Ocirc: "Ô", Agrave: "À", Ccedil: "Ç" };
export function textoPuro(html: string) {
  return (html || "")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|section|article)>/gi, "\n").replace(/<\/t[dh]>/gi, "  ").replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m)
    .replace(/[ \t\u00a0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export type Conferencia = { match: "cpf" | "dados" | "nome" | "diverge"; notes: string[] };
/** null = a publicação não cita o alvo (a busca do CNJ é aproximada). */
export function confere(alvo: Alvo, cpf: string | null, item: Item, texto: string): Conferencia | null {
  const partes = (item.destinatarios || []).map((d) => d.nome || "");
  const corrido = ` ${palavras(texto).join(" ")} `;
  const chave = ` ${palavras(alvo.name).join(" ")} `;
  const naParte = partes.some((p) => mesmoNome(p, alvo.name));
  const noTexto = chave.trim().split(" ").length >= 2 && corrido.includes(chave);
  const notes: string[] = [];
  const noDoc = cpfsEm(texto);
  if (cpf && noDoc.includes(cpf)) {
    notes.push("CPF igual ao do cadastro");
    if (!naParte && !noTexto) notes.push("Nome escrito diferente do cadastro");
    return { match: "cpf", notes };
  }
  if (!naParte && !noTexto) return null;
  notes.push(naParte ? "Nome igual, como parte" : "Nome citado no texto");
  // CPF logo depois do nome do alvo e diferente do dele: é outra pessoa.
  if (cpf) {
    const t = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const nome = palavras(alvo.name).join("(?:\\s+(?:DE|DA|DO|DAS|DOS|E))*\\s+");
    for (const m of t.matchAll(new RegExp(nome, "g"))) {
      const perto = t.slice(m.index! + m[0].length, m.index! + m[0].length + 90);
      const c = perto.match(/^[^\d.;]{0,45}CPF[^\d]{0,14}(\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?!\d)/);
      const n = c?.[1].replace(/\D/g, "");
      if (n && cpfValido(n) && n !== cpf) return { match: "diverge", notes: [...notes, "CPF ao lado do nome é de outra pessoa"] };
    }
  }
  const fortes: string[] = [];
  if (alvo.mother && palavras(alvo.mother).length >= 2 && corrido.includes(` ${palavras(alvo.mother).join(" ")} `)) fortes.push("Nome da mãe confere");
  const b = (alvo.birth || "").match(/^(\d{4})-(\d{2})-(\d{2})/) || (alvo.birth || "").match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (b) { const br = b[1].length === 4 ? `${b[3]}/${b[2]}/${b[1]}` : `${b[1]}/${b[2]}/${b[3]}`; if (texto.includes(br)) fortes.push("Data de nascimento confere"); }
  return fortes.length ? { match: "dados", notes: [...notes, ...fortes] } : { match: "nome", notes: [...notes, "Pode ser homônimo"] };
}

const CRIME = /penal|criminal|\bjuri\b|antitoxico|inquerito|flagrante|prisao|habeas|sentido estrito|infringentes e de nulidade|circunstanciado|insanidade|apreendidas|liberdade provisoria|persecu|noticia de crime|maria da penha|protetiva|infracional/;
/** Classes que existem nos dois lados: quem decide é a vara, o texto ou as outras publicações do processo. */
const NEUTRA = /^(recurso especial|recurso extraord|agravo em recurso|agravo de instrumento em recurso|procedimento comum$|processo especial de leis|medidas cautelares|excecao|tutela cautelar)/;
export function areaDe(classe: string, orgao: string, texto: string): "crime" | "civel" | "neutra" {
  const p = (x: string) => (x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const c = p(classe); const o = p(orgao);
  if (!c || CRIME.test(c) || (/crimina|\bjuri\b|toxico|custodia/.test(o) && !/civel/.test(o)) || /\[criminal\]|medidas? protetivas?|maria da penha|ato infracional/.test(p(texto.slice(0, 3000)))) return "crime";
  return NEUTRA.test(c) ? "neutra" : "civel";
}
/** Processos cíveis (cobrança, família, despejo, inventário...) não interessam: alguma publicação cível e nenhuma criminal. */
export function processosCiveis(l: { numero: string; classe: string; orgao: string; texto: string }[]) {
  const civel = new Set<string>(); const crime = new Set<string>();
  for (const i of l) { const a = areaDe(i.classe, i.orgao, i.texto); if (a === "civel") civel.add(i.numero); else if (a === "crime") crime.add(i.numero); }
  return new Set([...civel].filter((n) => !crime.has(n)));
}
