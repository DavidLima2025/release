// Publicações de um processo judicial (A4, uso reservado), gerado no navegador.
import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";
import type { ReportImage } from "./model";
import { embedReportFonts } from "./fonts";

export type ProcessoInput = {
  logo?: ReportImage; target: string; number: string; tribunal: string; className: string; organ: string; parties: string[]; check: string[];
  signals: string[]; source?: string;
  publications: { date: string; type: string; decision: boolean; missing: boolean; organ: string; body: string; link: string }[];
  generatedBy: string; generatedAt: string;
};
const W = 595.28; const H = 841.89; const M = 48; const CW = W - 2 * M;
const BLACK = rgb(0.043, 0.043, 0.047); const INK = rgb(0.137, 0.122, 0.125); const MUTED = rgb(0.42, 0.4, 0.35);
const GOLD = rgb(0.608, 0.541, 0.361); const CREAM = rgb(0.953, 0.941, 0.906); const LINE = rgb(0.86, 0.84, 0.79); const RED = rgb(0.72, 0.1, 0.1); const WHITE = rgb(1, 1, 1);
const clean = (t: string) => String(t ?? "").replace(/\s+/g, " ").replace(/→/g, "->").replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•…]/g, "?");

export async function renderProcesso(input: ProcessoInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Processo ${input.number}`); doc.setSubject("RESERVADO"); doc.setProducer("Seção de Inteligência");
  const { regular, bold } = await embedReportFonts(doc);
  const logo = input.logo ? await (input.logo.type === "png" ? doc.embedPng(input.logo.bytes) : doc.embedJpg(input.logo.bytes)) : undefined;
  const pages: PDFPage[] = []; let page!: PDFPage; let y = 0;
  const width = (t: string, size: number, f: PDFFont) => f.widthOfTextAtSize(t, size);
  const text = (t: string, x: number, yy: number, size: number, f = regular, color = INK) => page.drawText(clean(t), { x, y: yy, size, font: f, color });
  const lines = (t: string, size: number, f: PDFFont, max: number) => {
    const out: string[] = []; let line = ""; let lw = 0; const sp = width(" ", size, f);
    for (let w of clean(t).trim().split(" ")) {
      while (width(w, size, f) > max) { let n = Math.max(1, Math.floor(w.length * max / width(w, size, f))); while (n > 1 && width(w.slice(0, n), size, f) > max) n -= 1; if (line) { out.push(line); line = ""; lw = 0; } out.push(w.slice(0, n)); w = w.slice(n); }
      const ww = width(w, size, f);
      if (line && lw + sp + ww > max) { out.push(line); line = w; lw = ww; } else { lw = line ? lw + sp + ww : ww; line = line ? `${line} ${w}` : w; }
    }
    if (line) out.push(line);
    return out;
  };
  const newPage = () => {
    page = doc.addPage([W, H]); pages.push(page);
    const first = pages.length === 1; const h = first ? 86 : 44;
    page.drawRectangle({ x: 0, y: H - h, width: W, height: h, color: BLACK }); page.drawRectangle({ x: 0, y: H - h - 3, width: W, height: 3, color: GOLD });
    if (first) {
      if (logo) page.drawImage(logo, { x: M, y: H - 76, width: (logo.width / logo.height) * 62, height: 62 });
      text("POLÍCIA MILITAR DE MINAS GERAIS", M + 64, H - 32, 9, bold, GOLD); text("SEÇÃO DE INTELIGÊNCIA", M + 64, H - 45, 8, regular, WHITE); text("PROCESSO JUDICIAL", M + 64, H - 68, 20, bold, WHITE);
    } else text(`PROCESSO ${input.number}`, M, H - 28, 10, bold, WHITE);
    const tw = width("RESERVADO", 10, bold);
    page.drawRectangle({ x: W - M - tw - 14, y: H - (first ? 58 : 33), width: tw + 14, height: 20, color: RED }); text("RESERVADO", W - M - tw - 7, H - (first ? 52 : 27), 10, bold, WHITE);
    y = H - h - 28;
  };
  const ensure = (need: number) => { if (y - need < 56) newPage(); };
  const para = (t: string, size: number, f = regular, color = INK, x = M, max = CW) => { for (const l of lines(t, size, f, max)) { ensure(size * 1.45); text(l, x, y, size, f, color); y -= size * 1.45; } };

  newPage();
  para(input.number, 17, bold, BLACK); y -= 6;
  const row = (k: string, v: string) => { if (!v) return; const ls = lines(v, 10.5, regular, CW - 88); ensure(16); text(k, M, y, 9.5, bold, MUTED); ls.forEach((l) => { ensure(15); text(l, M + 88, y, 10.5); y -= 15; }); y -= 2; };
  row("Alvo", input.target); row("Classe", input.className); row("Tribunal", input.tribunal); row("Vara", input.organ); row("Partes citadas", input.parties.join("; ")); row("Conferência", input.check.join("; "));
  y -= 4;
  const aviso = lines(input.source || "Fonte: Diário de Justiça Eletrônico Nacional (CNJ). Traz só o que foi publicado; não é cópia do processo nem prova condenação. Confira a situação atual no tribunal.", 9.5, regular, CW - 20);
  ensure(aviso.length * 13 + 14); page.drawRectangle({ x: M, y: y - aviso.length * 13 - 2, width: CW, height: aviso.length * 13 + 12, color: CREAM });
  aviso.forEach((l) => { text(l, M + 10, y - 3, 9.5); y -= 13; }); y -= 26;

  const decs = input.publications.filter((p) => p.decision);
  if (decs.length) {
    ensure(60 + decs.length * 16); text("Decisões neste processo", M, y, 12.5, bold, BLACK); y -= 19;
    for (const d of decs) { ensure(16); page.drawRectangle({ x: M, y: y - 1, width: 6, height: 8, color: GOLD }); text(`${d.date}  ${d.type}${d.missing ? "  (o diário só avisou; falta baixar o documento)" : ""}`, M + 14, y, 10.5, d.missing ? regular : bold); y -= 16; }
    if (input.signals.length) { y -= 2; para(`O texto cita ${input.signals.join(", ")}. Leia para saber o que foi decidido e sobre quem.`, 10, bold, RED); }
    y -= 16;
  }
  for (const p of input.publications) {
    ensure(80);
    if (p.decision) { page.drawRectangle({ x: M, y: y - 8, width: CW, height: 24, color: BLACK }); text(`${p.type.toUpperCase()}  ${p.date}`, M + 10, y, 12, bold, WHITE); y -= 22; } else {
    page.drawRectangle({ x: M, y: y - 3, width: 3, height: 14, color: GOLD }); text(`${p.date}  ${p.type}`, M + 10, y, 12.5, bold, BLACK); y -= 14; }
    if (p.organ) para(p.organ, 9, regular, MUTED, M + 10, CW - 10);
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: W - M, y: y + 2 }, thickness: 0.6, color: LINE }); y -= 14;
    for (const t of (p.body || "Sem texto na publicação.").split("\n")) { if (!t.trim()) { y -= 5; continue; } para(t, 10.5); y -= 3; }
    if (p.link) { y -= 3; para(`Endereço no tribunal: ${p.link}`, 8, regular, MUTED); }
    y -= 20;
  }
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: 40 }, end: { x: W - M, y: 40 }, thickness: 0.6, color: LINE });
    p.drawText(clean(`Gerado em ${input.generatedAt} por ${input.generatedBy}. Difusão restrita: uso exclusivo da atividade de inteligência.`), { x: M, y: 28, size: 7.5, font: regular, color: MUTED });
    const n = `${i + 1}/${pages.length}`; p.drawText(n, { x: W - M - bold.widthOfTextAtSize(n, 8), y: 28, size: 8, font: bold, color: INK });
  });
  return doc.save();
}
