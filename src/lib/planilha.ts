/** Leitura de planilha de REDS (.xlsx, .csv/.txt e .xls em HTML) sem dependências, e conversão das linhas em fatos do mapa. */
import { parseCoordinates } from "./geo";
import { unzip } from "./zip";

export type Sheet = { name: string; rows: string[][] };

// ---------- Leitura do arquivo ----------
const byTag = (node: Document | Element, tag: string) => Array.from(node.getElementsByTagNameNS("*", tag));
const xml = (text: string) => new DOMParser().parseFromString(text, "application/xml");
const colIndex = (ref: string) => { let n = 0; for (const c of ref) { const k = c.charCodeAt(0) - 64; if (k < 1 || k > 26) break; n = n * 26 + k; } return n - 1; };
/** Texto de uma célula, sem a transcrição fonética (rPh). */
const textOf = (el: Element) => byTag(el, "t").filter((t) => t.parentElement?.localName !== "rPh").map((t) => t.textContent || "").join("");

async function readXlsx(file: File): Promise<Sheet[]> {
  const parts = await unzip(file, (n) => /^(workbook\.xml|workbook\.xml\.rels|sharedStrings\.xml|sheet\d+\.xml)$/i.test(n));
  const get = async (name: string) => { const f = parts.find((p) => p.name.toLowerCase() === name.toLowerCase()); return f ? f.text() : ""; };
  const shared = byTag(xml((await get("sharedStrings.xml")) || "<sst/>"), "si").map(textOf);
  const rels = new Map(byTag(xml((await get("workbook.xml.rels")) || "<r/>"), "Relationship").map((r) => [r.getAttribute("Id"), (r.getAttribute("Target") || "").split("/").pop() || ""]));
  const list = byTag(xml((await get("workbook.xml")) || "<w/>"), "sheet")
    .map((s) => ({ name: s.getAttribute("name") || "Planilha", file: rels.get(s.getAttribute("r:id")) || "" })).filter((s) => /^sheet\d+\.xml$/i.test(s.file));
  const sources = list.length ? list : parts.filter((p) => /^sheet\d+\.xml$/i.test(p.name)).map((p) => ({ name: p.name, file: p.name }));
  const sheets: Sheet[] = [];
  for (const s of sources) {
    const rows: string[][] = [];
    for (const row of byTag(xml(await get(s.file)), "row")) {
      const out: string[] = [];
      let next = 0;
      for (const c of byTag(row, "c")) {
        const ref = c.getAttribute("r");
        const i = ref ? colIndex(ref) : next;
        next = i + 1;
        const type = c.getAttribute("t");
        const v = byTag(c, "v")[0]?.textContent ?? "";
        while (out.length < i) out.push("");
        out[i] = (type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? textOf(c) : type === "e" ? "" : v).trim();
      }
      if (!out.some(Boolean)) continue;
      // Mantém as linhas em branco do meio, para o nº da linha bater com o do Excel.
      const n = Number(row.getAttribute("r")) || rows.length + 1;
      while (rows.length < n - 1 && n - rows.length < 1000) rows.push([]);
      rows.push(out);
    }
    if (rows.length) sheets.push({ name: s.name, rows });
  }
  return sheets;
}

function decodeText(buf: Uint8Array) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { return new TextDecoder("windows-1252").decode(buf); }
}

export function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "").replace(/^sep=(.)\r?\n/i, "");
  const head = clean.split(/\r?\n/).slice(0, 10).join("\n").replace(/"[^"]*"/g, "");
  const sep = [";", "\t", "|", ","].map((s) => [s, head.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = []; let cell = ""; let quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ""; };
  const endRow = () => { endCell(); rows.push(row.some(Boolean) ? row : []); row = []; };
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) { if (ch === '"') { if (clean[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += ch; }
    else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (ch === sep) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  endRow();
  while (rows.length && !rows[rows.length - 1].length) rows.pop();
  return rows;
}

export async function readSpreadsheet(file: File): Promise<Sheet[]> {
  if (file.size > 40 * 1024 * 1024) throw new Error("Arquivo acima de 40 MB. Divida a planilha por período.");
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const sheets = await readXlsx(file);
    if (!sheets.length) throw new Error("Não encontrei dados nesta planilha.");
    return sheets;
  }
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new Error("Este é o formato antigo do Excel (.xls) ou um arquivo com senha. Abra no Excel, use “Salvar como” → “Pasta de Trabalho do Excel (.xlsx)” e importe de novo.");
  const text = decodeText(new Uint8Array(await file.arrayBuffer()));
  // Alguns sistemas exportam ".xls" que por dentro é uma página com tabela.
  if (/^\s*</.test(text.replace(/^\uFEFF/, ""))) {
    const doc = new DOMParser().parseFromString(text, "text/html");
    const sheets = Array.from(doc.querySelectorAll("table")).map((t, i) => ({
      name: `Tabela ${i + 1}`, rows: Array.from(t.rows).map((r) => Array.from(r.cells).map((c) => (c.textContent || "").replace(/\s+/g, " ").trim())).filter((r) => r.some(Boolean)),
    })).filter((s) => s.rows.length > 1).sort((a, b) => b.rows.length - a.rows.length);
    if (sheets.length) return sheets;
    throw new Error("Não reconheci uma tabela neste arquivo. Salve como .xlsx ou .csv e tente de novo.");
  }
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("O arquivo não tem linhas para importar.");
  return [{ name: file.name, rows }];
}

// ---------- Reconhecimento das colunas ----------
export type FieldKey = "reds" | "date" | "time" | "crime" | "street" | "number" | "district" | "city" | "lat" | "lng" | "coord";
export type Mapping = Partial<Record<FieldKey, number>>;

export const FIELDS: { key: FieldKey; label: string; hint?: string }[] = [
  { key: "reds", label: "Nº do REDS", hint: "evita duplicar" },
  { key: "date", label: "Data do fato" },
  { key: "time", label: "Hora do fato" },
  { key: "crime", label: "Natureza" },
  { key: "street", label: "Endereço" },
  { key: "number", label: "Número" },
  { key: "district", label: "Bairro" },
  { key: "city", label: "Município" },
  { key: "lat", label: "Latitude" },
  { key: "lng", label: "Longitude" },
  { key: "coord", label: "Coordenada (coluna única)", hint: "só se lat/long vierem juntas" },
];

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
// Do nome mais específico para o mais genérico: o primeiro que casar leva a coluna.
const PATTERNS: Record<FieldKey, RegExp[]> = {
  reds: [/^(n|no|nr|num|numero|n do|numero do)? ?(reds|bo|boletim)( numero)?$/, /(numero|num|nr|cod\w*).*(reds|ocorrencia|boletim|\bbo\b)/, /(reds|ocorrencia|boletim).*(numero|num|nr)$/, /\breds\b/],
  date: [/^data( hora)?( do| da| de)? (fato|ocorrencia|crime|inicio)/, /data.*fato/, /dt.*fato/, /data.*ocorr/, /^(data|dt)$/, /data/],
  time: [/^(hora|horario)( do| da| de)? (fato|ocorrencia|crime|inicio)/, /(hora|horario|hr).*fato/, /^(hora|horario|hr)$/, /^(hora|horario)\b/],
  crime: [/^(descricao |desc |nome )?(da )?natureza( principal)?$/, /desc.*(natureza|subclasse|classe).*princ/, /natureza.*(princ|desc)/, /^(crime|delito|tipificacao|tipo penal|tipo( de| do)? (crime|delito|fato|ocorrencia))$/, /natureza/, /crime|delito/],
  street: [/^(endereco|logradouro)( completo)?( do| da| de)?( fato| ocorrencia)?$/, /(nome|desc\w*).*logradouro/, /logradouro/, /endereco/, /^(rua|local|local do fato)$/],
  number: [/^(numero|num|n|nr|no)( do)? (endereco|logradouro|imovel|local)/, /(logradouro|endereco).*(numero|num|nr)$/, /^(n|no|nr|num|numero)$/],
  district: [/^(nome |desc\w* )?(do )?bairro( oficial)?( do| da)?( fato| ocorrencia)?$/, /bairro/],
  city: [/^(nome |desc\w* )?(do )?(municipio|cidade)( do| da)?( fato| ocorrencia)?$/, /municipio|cidade/],
  lat: [/^(lat|latitude)$/, /latitude|^lat\b|\blat$|coord\w* y$/],
  lng: [/^(lng|long|lon|longitude)$/, /longitude|^lon(g)?\b|\blon(g)?$|coord\w* x$/],
  coord: [/coordenada|lat.*long|georref|geolocal/],
};
/** Colunas que parecem servir, mas trazem outra coisa. */
const AVOID: Partial<Record<FieldKey, RegExp>> = {
  reds: /natureza|tipo|qtd|quant|data|hora|unidade|municipio|bairro/, date: /registro|nasc|encerr|cadastr|extra|valid|comunic/, time: /registro|encerr|comunic|faixa|data/,
  crime: /cod|secund|qtd|tent|consum/, street: /tipo|numero|num$|compl|cep|refer/, district: /cod/, city: /cod|ibge|natural|unid|respons/,
};

export function guessColumns(header: string[]): Mapping {
  const names = header.map(norm);
  const used = new Set<number>();
  const map: Mapping = {};
  const order: FieldKey[] = ["lat", "lng", "coord", "reds", "date", "time", "crime", "district", "city", "number", "street"];
  for (const key of order) {
    if (key === "coord" && map.lat !== undefined && map.lng !== undefined) continue;
    for (const re of PATTERNS[key]) {
      const i = names.findIndex((n, k) => n && !used.has(k) && re.test(n) && !AVOID[key]?.test(n));
      if (i >= 0) { map[key] = i; used.add(i); break; }
    }
  }
  return map;
}

/** Linha do cabeçalho: a que mais tem nomes de coluna conhecidos (relatórios trazem título e filtros antes). */
export function findHeader(rows: string[][]) {
  let best = { index: 0, score: 0 };
  rows.slice(0, 25).forEach((r, index) => { const score = Object.keys(guessColumns(r)).length; if (score > best.score) best = { index, score }; });
  return best.index;
}

// ---------- Conversão das linhas ----------
const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (y: number, m: number, d: number) => {
  const year = y < 100 ? 2000 + y : y;
  const t = new Date(Date.UTC(year, m - 1, d));
  return year >= 1950 && year <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? `${year}-${pad(m)}-${pad(d)}` : "";
};
/** Número de série do Excel → data e hora. */
const fromSerial = (n: number) => { const t = new Date(Math.round((n - 25569) * 86400) * 1000); return { date: isoDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()), time: n % 1 ? `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` : "" }; };

export function parseTime(v: string): string {
  const t = v.trim();
  const n = Number(t.replace(",", "."));
  if (t && Number.isFinite(n)) {
    if (n > 0 && n < 1) { const m = Math.round(n * 1440) % 1440; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; }
    if (n > 20000 && n < 80000) return fromSerial(n).time;
    if (Number.isInteger(n) && /^\d{3,4}$/.test(t)) { const h = Math.floor(n / 100); return h < 24 && n % 100 < 60 ? `${pad(h)}:${pad(n % 100)}` : ""; }
    return Number.isInteger(n) && n >= 0 && n < 24 && /^\d{1,2}$/.test(t) ? `${pad(n)}:00` : "";
  }
  const m = t.match(/(\d{1,2})\s*(?::|h)\s*(\d{2})?(?!\d)/i);
  if (!m) return "";
  const pm = /p\.?m/i.test(t) && +m[1] < 12 ? 12 : 0;
  const h = +m[1] + pm; const min = +(m[2] || 0);
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : "";
}

export function parseDate(v: string): { date: string; time: string } {
  const t = v.trim();
  if (/^\d{5}([.,]\d+)?$/.test(t)) return fromSerial(Number(t.replace(",", ".")));
  const iso = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  const brd = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/);
  const date = iso ? isoDate(+iso[1], +iso[2], +iso[3]) : brd ? isoDate(+brd[3], +brd[2], +brd[1]) : "";
  const rest = t.slice((iso || brd)?.[0].length || 0);
  return { date, time: rest.includes(":") ? parseTime(rest) : "" };
}

/** Caixa folgada de Minas Gerais: fora dela a coordenada é tratada como erro e o fato vai para "Localizar". */
const inMG = (lat: number, lng: number) => lat > -23.2 && lat < -13.9 && lng > -51.4 && lng < -39.5;
function oneCoord(v: string): number | null {
  const t = v.trim();
  if (!t) return null;
  const dms = t.match(/(-?\d{1,3})\s*[º°ᵒo]\s*(\d{1,2})\s*['’′]\s*(\d{1,2}(?:[.,]\d+)?)?/i);
  if (dms) return -(Math.abs(+dms[1]) + +dms[2] / 60 + parseFloat((dms[3] || "0").replace(",", ".")) / 3600);
  const parts = t.replace(/[^\d.,-]/g, "").split(/[.,]/);
  let n = parts.length > 1 ? Number(`${parts[0]}.${parts.slice(1).join("")}`) : Number(parts[0]);
  if (!Number.isFinite(n) || n === 0) return null;
  // A vírgula decimal às vezes se perde na exportação: -19917578 → -19,917578.
  while (Math.abs(n) >= 100) n /= 10;
  return -Math.abs(n);
}
export function parseLatLng(lat: string, lng: string): { lat: number; lng: number } | null {
  const a = oneCoord(lat); const b = oneCoord(lng);
  if (a === null || b === null) return null;
  if (inMG(a, b)) return { lat: a, lng: b };
  return inMG(b, a) ? { lat: b, lng: a } : null; // colunas trocadas
}

/** 2026012345678001 → 2026-012345678-001 (formato usado no resto do sistema). */
export function formatReds(v: string) {
  const d = v.replace(/\D/g, "");
  return /^(19|20)\d{14}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 13)}-${d.slice(13)}` : v.trim();
}

export type RedsRow = { dedupKey: string; reds: string; date: string; time: string; crime: string; place: string; lat: number | null; lng: number | null };
export type ParseResult = { rows: RedsRow[]; repeated: number; empty: number; badDate: number; badCoord: number; noCoord: number; samples: { line: number; problem: string }[] };

export function parseRows(sheet: Sheet, header: number, map: Mapping): ParseResult {
  const res: ParseResult = { rows: [], repeated: 0, empty: 0, badDate: 0, badCoord: 0, noCoord: 0, samples: [] };
  const seen = new Map<string, RedsRow>();
  const note = (line: number, problem: string) => { if (res.samples.length < 8) res.samples.push({ line, problem }); };
  sheet.rows.slice(header + 1).forEach((r, k) => {
    if (!r.length) return;
    const line = header + k + 2;
    const get = (f: FieldKey) => (map[f] === undefined ? "" : (r[map[f]!] || "").trim());
    const rawDate = get("date");
    const d = parseDate(rawDate);
    const time = parseTime(get("time")) || d.time;
    const street = [get("street"), get("number").replace(/^0+$|^s\/?n$/i, "")].filter(Boolean).join(", ");
    const place = [street, get("district"), get("city")].filter(Boolean).join(" — ").replace(/\s+/g, " ");
    // Tira o código da natureza ("C01155 - FURTO" → "FURTO").
    const crime = get("crime").replace(/^[A-Z]?\s?\d[\d. ]{2,}\s*[-–—:]\s*/i, "").replace(/\s+/g, " ").toUpperCase();
    const reds = formatReds(get("reds"));
    const digits = reds.replace(/\D/g, "");
    const rawCoord = [get("lat"), get("lng"), get("coord")].filter(Boolean).join(" ");
    let geo = parseLatLng(get("lat"), get("lng"));
    if (!geo && get("coord")) { const c = parseCoordinates(get("coord")); geo = c ? parseLatLng(String(c.lat), String(c.lng)) : null; }
    // Sem data, sem local e sem coordenada: total, rodapé ou linha solta.
    if (!d.date && !place && !geo) { res.empty += 1; return; }
    const dedupKey = digits.length >= 6 ? `R${digits}` : `F${[d.date, time, norm(crime), norm(place), geo ? `${geo.lat.toFixed(5)},${geo.lng.toFixed(5)}` : ""].join("|")}`;
    const prev = seen.get(dedupKey);
    if (prev) { // mesmo REDS em várias linhas (uma por envolvido): completa o que faltar
      res.repeated += 1;
      if (prev.lat === null && geo) { prev.lat = geo.lat; prev.lng = geo.lng; }
      prev.date ||= d.date; prev.time ||= time; prev.crime ||= crime; prev.place ||= place;
      return;
    }
    if (rawDate && !d.date) { res.badDate += 1; note(line, `data não reconhecida: “${rawDate.slice(0, 30)}”`); }
    if (!geo && /[1-9]/.test(rawCoord)) { res.badCoord += 1; note(line, `coordenada inválida ou fora de Minas: “${rawCoord.slice(0, 40)}”`); }
    const row: RedsRow = { dedupKey, reds, date: d.date, time, crime, place, lat: geo?.lat ?? null, lng: geo?.lng ?? null };
    seen.set(dedupKey, row); res.rows.push(row);
  });
  res.noCoord = res.rows.filter((r) => r.lat === null).length;
  return res;
}
