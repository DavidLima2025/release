// Relatório do mapa criminal (A4, uso reservado), gerado no navegador.
import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";
import type { ReportImage } from "./model";
import { embedReportFonts } from "./fonts";

export type MapaReportInput = {
  logo?: ReportImage; map?: ReportImage; credit: string;
  filters: string[]; total: number; period: string;
  stats: { label: string; value: string }[];
  grid: number[][]; gridTotal: number;
  crimes: { name: string; n: number }[]; crimesTotal: number;
  hot: { place: string; coord: string; n: number }[];
  series: { crime: string; n: number; period: string; place: string }[]; seriesRule: string;
  compare?: { a: string; b: string; na: number; nb: number; change: string; crimes: { name: string; a: number; b: number; change: string }[]; places: { place: string; a: number; b: number }[] };
  generatedBy: string; generatedAt: string;
};

const W = 595.28; const H = 841.89; const M = 42; const CW = W - 2 * M;
const BLACK = rgb(0.043, 0.043, 0.047); const INK = rgb(0.137, 0.122, 0.125); const MUTED = rgb(0.42, 0.4, 0.35);
const GOLD = rgb(0.608, 0.541, 0.361); const CREAM = rgb(0.953, 0.941, 0.906); const LINE = rgb(0.86, 0.84, 0.79);
const RED = rgb(0.72, 0.1, 0.1); const GREEN = rgb(0.18, 0.42, 0.23); const WHITE = rgb(1, 1, 1);
const WEEK = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const clean = (t: string) => String(t ?? "").replace(/\s+/g, " ").replace(/→/g, "->").replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•…]/g, "?");

export async function renderMapaReport(input: MapaReportInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Mapa criminal"); doc.setSubject("RESERVADO"); doc.setProducer("Seção de Inteligência");
  const { regular, bold } = await embedReportFonts(doc);
  const embed = (img: ReportImage) => (img.type === "png" ? doc.embedPng(img.bytes) : doc.embedJpg(img.bytes));
  const pages: PDFPage[] = [];
  let page!: PDFPage; let y = 0;
  const width = (t: string, size: number, f: PDFFont) => f.widthOfTextAtSize(clean(t), size);
  const text = (t: string, x: number, yy: number, size: number, f = regular, color = INK) => page.drawText(clean(t), { x, y: yy, size, font: f, color });
  const fit = (t: string, size: number, f: PDFFont, max: number) => { let s = clean(t); if (width(s, size, f) <= max) return s; while (s.length > 1 && width(`${s}…`, size, f) > max) s = s.slice(0, -1); return `${s.trimEnd()}…`; };
  const right = (t: string, x: number, yy: number, size: number, f = regular, color = INK) => text(t, x - width(t, size, f), yy, size, f, color);
  const wrapped = (t: string, size: number, f: PDFFont, max: number) => {
    const out: string[] = []; let line = "";
    for (const w of clean(t).split(" ")) { const n = line ? `${line} ${w}` : w; if (width(n, size, f) <= max) line = n; else { if (line) out.push(line); line = w; } }
    if (line) out.push(line);
    return out;
  };
  const logo = input.logo ? await embed(input.logo) : undefined;
  const newPage = () => {
    page = doc.addPage([W, H]); pages.push(page);
    const first = pages.length === 1; const h = first ? 86 : 44;
    page.drawRectangle({ x: 0, y: H - h, width: W, height: h, color: BLACK });
    page.drawRectangle({ x: 0, y: H - h - 3, width: W, height: 3, color: GOLD });
    if (first) {
      if (logo) page.drawImage(logo, { x: M, y: H - 76, width: (logo.width / logo.height) * 62, height: 62 });
      text("POLÍCIA MILITAR DE MINAS GERAIS", M + 64, H - 32, 9, bold, GOLD);
      text("SEÇÃO DE INTELIGÊNCIA", M + 64, H - 45, 8, regular, WHITE);
      text("MAPA CRIMINAL", M + 64, H - 68, 20, bold, WHITE);
    } else text("MAPA CRIMINAL", M, H - 28, 10, bold, WHITE);
    const tw = width("RESERVADO", 10, bold);
    page.drawRectangle({ x: W - M - tw - 14, y: H - (first ? 58 : 33), width: tw + 14, height: 20, color: RED });
    text("RESERVADO", W - M - tw - 7, H - (first ? 52 : 27), 10, bold, WHITE);
    y = H - h - 24;
  };
  const ensure = (need: number) => { if (y - need < 56) newPage(); };
  const section = (title: string, need: number) => {
    ensure(need + 26);
    page.drawRectangle({ x: M, y: y - 3, width: 3, height: 13, color: GOLD });
    text(title, M + 9, y, 11.5, bold, BLACK);
    y -= 8; page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.6, color: LINE }); y -= 16;
  };

  newPage();
  text(`${input.total.toLocaleString("pt-BR")} fatos`, M, y - 4, 16, bold, BLACK);
  right(input.period, W - M, y - 2, 10, regular, MUTED);
  y -= 20;
  for (const l of wrapped(input.filters.length ? `Filtros: ${input.filters.join(" · ")}` : "Sem filtro: todos os fatos com local.", 9.5, regular, CW).slice(0, 4)) { text(l, M, y, 9.5, regular, MUTED); y -= 13; }
  y -= 4;
  if (input.map) {
    const img = await embed(input.map);
    const s = Math.min(CW / img.width, 400 / img.height);
    const w = img.width * s; const h = img.height * s;
    page.drawImage(img, { x: M + (CW - w) / 2, y: y - h, width: w, height: h });
    page.drawRectangle({ x: M + (CW - w) / 2, y: y - h, width: w, height: h, borderColor: BLACK, borderWidth: 0.8, opacity: 0 });
    y -= h + 11; text(input.credit, M, y, 7.5, regular, MUTED); y -= 18;
  } else { page.drawRectangle({ x: M, y: y - 30, width: CW, height: 30, color: CREAM }); text("A imagem do mapa não pôde ser gerada neste navegador.", M + 10, y - 19, 9.5); y -= 48; }
  const sw = (CW - 8 * (input.stats.length - 1)) / input.stats.length;
  ensure(50);
  input.stats.forEach((st, i) => { const x = M + i * (sw + 8); page.drawRectangle({ x, y: y - 40, width: sw, height: 40, color: CREAM }); page.drawRectangle({ x, y: y - 40, width: 2.5, height: 40, color: GOLD }); text(fit(st.value, 12, bold, sw - 16), x + 9, y - 17, 12, bold); text(fit(st.label, 8, regular, sw - 16), x + 9, y - 31, 8, regular, MUTED); });
  y -= 62;

  if (input.compare) {
    const c = input.compare;
    section("Comparação de períodos", 90);
    text(`${c.a}: ${c.na} fatos`, M, y, 10, bold); text(`${c.b}: ${c.nb} fatos`, M + 230, y, 10); right(c.change, W - M, y, 11, bold, c.na > c.nb ? RED : c.na < c.nb ? GREEN : INK); y -= 20;
    const half = (CW - 20) / 2;
    text("Por natureza", M, y, 9, bold, MUTED); text("Onde mais mudou", M + half + 20, y, 9, bold, MUTED); y -= 14;
    const n = Math.min(8, Math.max(c.crimes.length, c.places.length));
    for (let i = 0; i < n; i += 1) {
      ensure(14);
      const k = c.crimes[i]; const p = c.places[i];
      if (k) { const v = `${k.b} para ${k.a}  ${k.change}`; right(v, M + half, y, 8.5, bold, k.a > k.b ? RED : k.a < k.b ? GREEN : INK); text(fit(k.name, 8.5, regular, half - width(v, 8.5, bold) - 8), M, y, 8.5); }
      if (p) { const v = `${p.b} para ${p.a}`; right(v, W - M, y, 8.5, bold, p.a > p.b ? RED : GREEN); text(fit(p.place || "Sem endereço", 8.5, regular, half - width(v, 8.5, bold) - 8), M + half + 20, y, 8.5); }
      y -= 14;
    }
    y -= 12;
  }

  if (input.gridTotal) {
    section("Quando acontece", 150);
    const cw = (CW - 34) / 24; const ch = 14; const max = Math.max(...input.grid.flat());
    for (let h = 0; h < 24; h += 1) { const l = `${h}h`; text(l, M + 34 + h * cw + (cw - width(l, 7, regular)) / 2, y, 7, regular, MUTED); }
    y -= 5;
    input.grid.forEach((row, d) => {
      y -= ch; text(WEEK[d], M, y + 4, 8.5, bold);
      row.forEach((n, h) => {
        const t = max ? n / max : 0; const mix = (a: number, b: number) => a + (b - a) * (n ? 0.14 + t * 0.86 : 0);
        page.drawRectangle({ x: M + 34 + h * cw, y, width: cw - 1, height: ch - 1, color: rgb(mix(0.94, 0.7), mix(0.92, 0.12), mix(0.87, 0.1)) });
        if (n) { const s = String(n); text(s, M + 34 + h * cw + (cw - 1 - width(s, 7.5, bold)) / 2, y + 3.5, 7.5, bold, t > 0.45 ? WHITE : INK); }
      });
    });
    y -= 13; text(`${input.gridTotal} de ${input.total} fatos têm data e hora.`, M, y, 8, regular, MUTED); y -= 24;
  }

  if (input.crimes.length) {
    section("Naturezas", 60);
    const top = input.crimes[0].n;
    for (const c of input.crimes) { ensure(16); text(fit(c.name, 9, regular, 210), M, y, 9); page.drawRectangle({ x: M + 220, y: y - 1.5, width: Math.max(2, (CW - 262) * (c.n / top)), height: 9, color: GOLD }); right(String(c.n), W - M, y, 9, bold); y -= 15; }
    if (input.crimesTotal > input.crimes.length) { text(`e mais ${input.crimesTotal - input.crimes.length} naturezas`, M, y, 8, regular, MUTED); y -= 12; }
    y -= 12;
  }
  if (input.hot.length) {
    section("Pontos quentes (quadrados de cerca de 300 m)", 40);
    input.hot.forEach((h, i) => { ensure(28); text(`${i + 1}`, M, y, 10, bold, GOLD); text(fit(h.place || "Sem endereço", 9.5, bold, CW - 90), M + 18, y, 9.5, bold); right(`${h.n} fatos`, W - M, y, 9.5, bold); y -= 12; text(h.coord, M + 18, y, 8, regular, MUTED); y -= 15; });
    y -= 8;
  }
  if (input.series.length) {
    section("Possível repetição próxima", 50);
    input.series.forEach((s) => { ensure(28); text(fit(`${s.n} fatos — ${s.crime}`, 9.5, bold, CW - 130), M, y, 9.5, bold); right(s.period, W - M, y, 8.5, regular, MUTED); y -= 12; text(fit(s.place || "Sem endereço", 8.5, regular, CW), M, y, 8.5, regular, MUTED); y -= 15; });
    for (const l of wrapped(`${input.seriesRule} É um indício a verificar, não prova de mesma autoria.`, 8, regular, CW)) { ensure(11); text(l, M, y, 8, regular, MUTED); y -= 11; }
  }
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 40 }, end: { x: W - M, y: 40 }, thickness: 0.6, color: LINE });
    p.drawText(clean(`Gerado em ${input.generatedAt} por ${input.generatedBy}. Difusão restrita: uso exclusivo da atividade de inteligência.`), { x: M, y: 28, size: 7.5, font: regular, color: MUTED });
    const n = `${i + 1}/${pages.length}`; p.drawText(n, { x: W - M - bold.widthOfTextAtSize(n, 8), y: 28, size: 8, font: bold, color: INK });
  });
  return doc.save();
}
