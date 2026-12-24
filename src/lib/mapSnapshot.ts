import type { ReportImage } from "./report/model";

const loadCors = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const img = new Image();
  const done = (v: HTMLImageElement | null) => { window.clearTimeout(t); resolve(v); };
  const t = window.setTimeout(() => done(null), 12000);
  img.crossOrigin = "anonymous"; // sem isto o navegador não deixa exportar a imagem
  img.onload = () => done(img); img.onerror = () => done(null);
  img.src = src;
});

/** Fotografa o mapa que está na tela (imagens de fundo, camadas e pontos) para o relatório. */
export async function snapshotMap(container: HTMLElement): Promise<{ image?: ReportImage; missing: number }> {
  const box = container.getBoundingClientRect();
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(box.width * scale); canvas.height = Math.round(box.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return { missing: 0 };
  ctx.scale(scale, scale);
  ctx.fillStyle = "#E9E4D6"; ctx.fillRect(0, 0, box.width, box.height);
  const at = (el: Element) => { const r = el.getBoundingClientRect(); return [r.left - box.left, r.top - box.top, r.width, r.height] as const; };
  const tiles = Array.from(container.querySelectorAll<HTMLImageElement>(".leaflet-tile-pane img.leaflet-tile-loaded"));
  const images = await Promise.all(tiles.map((t) => loadCors(t.src)));
  let missing = 0;
  tiles.forEach((t, i) => { if (images[i]) ctx.drawImage(images[i]!, ...at(t)); else missing += 1; });
  container.querySelectorAll<HTMLCanvasElement>(".leaflet-overlay-pane canvas").forEach((c) => {
    if (!c.width || !c.height) return;
    ctx.globalAlpha = Number(c.style.opacity || 1); ctx.drawImage(c, ...at(c)); ctx.globalAlpha = 1;
  });
  container.querySelectorAll<HTMLElement>(".leaflet-marker-pane .pm-cluster").forEach((el) => {
    const [x, y, w] = at(el);
    ctx.beginPath(); ctx.arc(x + w / 2, y + w / 2, w / 2 - 1, 0, Math.PI * 2);
    ctx.fillStyle = "#0B0B0C"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#CFC29B"; ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.font = "800 12px Raleway, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(el.textContent || "", x + w / 2, y + w / 2 + 0.5);
  });
  try {
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { missing, image: { bytes: Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0)), type: "jpg", dataUrl, width: canvas.width, height: canvas.height } };
  } catch (error) { console.error(error); return { missing: tiles.length }; }
}
