// Organograma por núcleos (o mesmo da tela "Rede de vínculos") pronto para PDF e PowerPoint:
// imagem inteira em alta resolução + um recorte ampliado de cada núcleo (fotos e nomes legíveis).
import type { AppData } from "../hooks/useAppData";
import type { Investigation, InvestigationItem, InvestigationLink, InvestigationTarget } from "./investigation";
import { groupStatus } from "./investigation";
import type { BoardPerson } from "../components/OrgBoard";
import type { ReportImage } from "./report/model";
import { cropPortrait } from "./fichaInput";
import { redsCount } from "./companions";
import { autoLinksFor } from "./sharedContacts";
import { buildBoard, CARD_H, CARD_W } from "./orgBoard";

export type BoardPart = { name: string; count: number; image: ReportImage };
export type BoardExport = { full: ReportImage; parts: BoardPart[] };

export async function boardPeopleFor(targets: InvestigationTarget[], data: AppData, items: InvestigationItem[], loadImage: (url: string) => Promise<ReportImage | undefined>) {
  const people = new Map<string, BoardPerson>();
  for (const t of targets) {
    const a = data.authors.find((x) => x.id === t.authorId);
    if (!a) { people.set(t.id, { name: t.label || "NÃO IDENTIFICADO", alias: "", role: t.role, area: t.area, evidence: t.evidence.length, bos: 0, unknown: true, status: groupStatus(t) }); continue; }
    const ph = data.authorPhotos.find((p) => p.authorId === a.id && (p.category || "perfil") === "perfil");
    const img = ph ? await cropPortrait(await loadImage(data.getIntelFileUrl(ph.filePath))) : undefined;
    const ev = t.evidence.filter((e) => !e.role || e.role === t.role);
    const confidence = ev.length ? (["confirmado", "provavel", "a confirmar"] as const).find((c) => ev.some((e) => (e.confidence || "provavel") === c)) : undefined;
    people.set(t.id, { name: a.name, alias: a.alias, photo: img?.dataUrl, role: t.role, area: t.area, evidence: t.evidence.length, bos: redsCount(a.id, data.authors, data.authorReports, items).length, status: groupStatus(t), confidence });
  }
  return people;
}

/** Desenha o quadro (SVG da tela) em PNG e recorta cada núcleo. */
export async function exportBoard(inv: Investigation, targets: InvestigationTarget[], links: InvestigationLink[], people: Map<string, BoardPerson>, data: AppData): Promise<BoardExport | undefined> {
  if (!targets.length) return undefined;
  const autoLinks = autoLinksFor(targets, data.authors);
  const { renderBoardCanvas } = await import("./boardImage");
  const canvas = await renderBoardCanvas(targets, links, inv.orgGroups, people, autoLinks, inv.orgLayout, 3);
  if (!canvas) return undefined;
  const board = buildBoard(targets, links, inv.orgGroups, autoLinks, inv.orgLayout);
  const s = canvas.width / board.width;
  const toImage = (c: HTMLCanvasElement): ReportImage => {
    const dataUrl = c.toDataURL("image/png");
    return { bytes: Uint8Array.from(atob(dataUrl.split(",")[1]), (ch) => ch.charCodeAt(0)), type: "png", dataUrl, width: c.width, height: c.height };
  };
  // Imagem inteira em 2x (o dossiê conta com isso), limitada a ~6000 px no lado maior.
  const k = Math.min(2 / s, 6000 / Math.max(canvas.width, canvas.height));
  const full = document.createElement("canvas"); full.width = Math.round(canvas.width * k); full.height = Math.round(canvas.height * k);
  full.getContext("2d")!.drawImage(canvas, 0, 0, full.width, full.height);
  const parts: BoardPart[] = [];
  if (board.groups.length > 1) {
    for (const g of board.groups) {
      if (g.cards.length < 2) continue; // núcleo de um alvo já se lê bem no quadro inteiro
      // Área do núcleo + cartões dele que foram arrastados para fora.
      let x1 = g.x, y1 = g.y, x2 = g.x + g.w, y2 = g.y + g.h;
      for (const c of g.cards) { x1 = Math.min(x1, g.x + c.x); y1 = Math.min(y1, g.y + c.y); x2 = Math.max(x2, g.x + c.x + CARD_W); y2 = Math.max(y2, g.y + c.y + CARD_H); }
      const m = 14; x1 = Math.max(0, x1 - m); y1 = Math.max(0, y1 - m); x2 = Math.min(board.width, x2 + m); y2 = Math.min(board.height, y2 + m);
      const c = document.createElement("canvas"); c.width = Math.round((x2 - x1) * s); c.height = Math.round((y2 - y1) * s);
      const ctx = c.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(canvas, x1 * s, y1 * s, c.width, c.height, 0, 0, c.width, c.height);
      parts.push({ name: g.name, count: g.cards.length, image: toImage(c) });
    }
  }
  return { full: toImage(full), parts };
}
