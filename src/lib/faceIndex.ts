// Busca facial na base: impressões buffalo_l (ArcFace) das fotos dos alvos guardadas no banco (face_index, pgvector).
// O rosto é lido no navegador; para o banco só vai o vetor de 512 números.
import { supabase } from "../supabase";
import type { AuthorFile } from "./domain";
import { detectAnyOrientation, type FaceFound } from "./face";
import { arcEmbedding } from "./arcface";

export const FACE_MODEL = "buffalo_l";
export type IndexedRow = { photoId: string; noFace: boolean };
export type SearchHit = { authorId: string; photoId: string; similarity: number };

const vec = (v: Float32Array) => `[${Array.from(v, (x) => x.toFixed(6)).join(",")}]`;
const area = (f: FaceFound) => f.box.width * f.box.height;

/** Fotos já lidas (com ou sem rosto). */
export async function loadIndexed(): Promise<IndexedRow[]> {
  const out: IndexedRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("face_index").select("photo_id, no_face").eq("model", FACE_MODEL).range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []).map((r: any) => ({ photoId: r.photo_id, noFace: !!r.no_face })));
    if (!data || data.length < 1000) break;
  }
  return out;
}

function toImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/** Lê o maior rosto da foto e grava a impressão. Devolve se achou rosto. */
export async function indexPhoto(photo: AuthorFile, url: string, userId?: string | null): Promise<boolean> {
  if (!url) throw new Error("Foto sem link de acesso.");
  const blob = await fetch(url).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); });
  const local = URL.createObjectURL(blob);
  try {
    const r = await detectAnyOrientation(await toImage(local));
    const face = [...r.faces].sort((x, y) => area(y) - area(x))[0];
    const row: Record<string, unknown> = { photo_id: photo.id, author_id: photo.authorId, model: FACE_MODEL, created_by: userId || null, rotation: r.rotation };
    if (face) {
      const e = await arcEmbedding(r.img, face);
      Object.assign(row, { embedding: vec(e), no_face: false, box: face.box, warnings: face.warnings.join("; ") });
    } else Object.assign(row, { embedding: null, no_face: true });
    if (r.url) URL.revokeObjectURL(r.url);
    const { error } = await supabase.from("face_index").upsert(row, { onConflict: "photo_id,model" });
    if (error) throw error;
    return !!face;
  } finally { URL.revokeObjectURL(local); }
}

// Fila: fotos recém-cadastradas são lidas uma de cada vez, em segundo plano, sem travar o cadastro.
let fila: Promise<unknown> = Promise.resolve();

/** Lê o rosto de uma foto que acabou de ser cadastrada, usando o próprio arquivo (sem baixar de novo).
 *  Se falhar ou a página fechar antes, a tela Comparar Faces lê depois, como antes. */
export function indexNewPhoto(photo: { id: string; authorId: string }, file: Blob, userId?: string | null) {
  fila = fila.then(async () => {
    const url = URL.createObjectURL(file);
    try { await indexPhoto(photo as AuthorFile, url, userId); }
    catch (e) { console.warn("Busca facial: não li a foto agora, fica para a tela Comparar Faces.", e); }
    finally { URL.revokeObjectURL(url); }
  });
  return fila;
}

/** Os k alvos mais parecidos (melhor foto de cada um). */
export async function searchFaces(e: Float32Array, k = 10): Promise<SearchHit[]> {
  const { data, error } = await supabase.rpc("face_search", { q: vec(e), k, p_model: FACE_MODEL });
  if (error) throw error;
  return (data || []).map((r: any) => ({ authorId: r.author_id, photoId: r.photo_id, similarity: Number(r.similarity) }));
}
