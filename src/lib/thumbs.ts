import { INTEL_BUCKET, isReadOnly } from "../supabase";
import { files } from "./files";

/** Miniaturas das fotos dos alvos: ficam no mesmo espaço privado, em "miniaturas/". O original não muda. */
const SIDE = 640;
export const THUMB_MIN_BYTES = 120_000;
export const thumbPath = (path: string) => `miniaturas/${path}`;
/** Foto pequena não precisa de miniatura. */
export const wantsThumb = (p: { filePath?: string; fileSize?: number; mimeType?: string }) =>
  Boolean(p.filePath) && (p.fileSize || 0) > THUMB_MIN_BYTES && !/^https?:/i.test(p.filePath!) && !/pdf|video|heic|heif/i.test(p.mimeType || "");

const encode = (c: HTMLCanvasElement, type: string) => new Promise<Blob | null>((r) => c.toBlob(r, type, 0.82));

async function render(source: CanvasImageSource, width: number, height: number) {
  const k = Math.min(1, SIDE / Math.max(width, height));
  const c = document.createElement("canvas");
  c.width = Math.round(width * k); c.height = Math.round(height * k);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); // PNG transparente
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const webp = await encode(c, "image/webp");
  // Navegador que não grava WebP devolve PNG: usa JPEG.
  return webp?.type === "image/webp" ? webp : encode(c, "image/jpeg");
}

const done = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();
/** Cria a miniatura em segundo plano, uma por vez. Falhou, o site segue usando a foto original. */
export function makeThumb(path: string, source: HTMLImageElement | Blob) {
  if (done.has(path) || isReadOnly()) return;
  done.add(path);
  queue = queue.then(async () => {
    // Espera o navegador ficar à toa: não disputa com as fotos que ainda estão carregando nem trava a rolagem.
    await new Promise((r) => ("requestIdleCallback" in window ? window.requestIdleCallback(r, { timeout: 4000 }) : setTimeout(r, 400)));
    let blob: Blob | null;
    if (source instanceof Blob) {
      const bmp = await createImageBitmap(source, { imageOrientation: "from-image" });
      blob = await render(bmp, bmp.width, bmp.height); bmp.close();
    } else blob = await render(source, source.naturalWidth, source.naturalHeight);
    if (blob) await files.from(INTEL_BUCKET).upload(thumbPath(path), blob, { contentType: blob.type, upsert: true });
  }).catch((e) => console.warn("miniatura", e));
}
