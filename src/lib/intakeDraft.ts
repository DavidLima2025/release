// Rascunho do cadastro pelo link externo, guardado no próprio celular (IndexedDB): se o policial fechar
// o navegador ou voltar ao WhatsApp, ao abrir o link de novo os dados e as fotos continuam lá.
const DB = "cadastro-alvo"; const STORE = "rascunhos";

function open(): Promise<IDBDatabase | null> {
  return new Promise((res) => {
    try {
      if (typeof indexedDB === "undefined") return res(null);
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
      r.onsuccess = () => res(r.result); r.onerror = () => res(null);
    } catch { res(null); }
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open(); if (!db) return undefined;
  return new Promise((res) => {
    try {
      const t = db.transaction(STORE, mode); const req = fn(t.objectStore(STORE));
      t.oncomplete = () => { res(req ? (req as IDBRequest<T>).result : undefined); db.close(); };
      t.onerror = t.onabort = () => { res(undefined); db.close(); };
    } catch { res(undefined); db.close(); }
  });
}

export type DraftPhoto = { id: string; blob: Blob; name: string; category: string; path?: string };
export type Draft = {
  form: Record<string, string>; photos: DraftPhoto[];
  bo?: { blob: Blob; name: string; path?: string; parsed?: unknown } | null;
  /** Envolvidos do mesmo REDS já enviados nesta sessão. */
  sentNames?: string[]; savedAt: number;
};

/** Rascunho com mais de 3 dias é descartado (dados de alvo não ficam esquecidos no celular). */
const MAX_AGE = 3 * 24 * 3600 * 1000;
export async function loadDraft(token: string): Promise<Draft | undefined> {
  const d = await tx<Draft>("readonly", (s) => s.get(token));
  if (d && Date.now() - (d.savedAt || 0) > MAX_AGE) { await clearDraft(token); return undefined; }
  return d;
}
/** Apaga rascunhos velhos de qualquer link (chamado ao abrir a página). */
export const purgeOldDrafts = () => tx("readwrite", (s) => {
  const req = s.openCursor();
  req.onsuccess = () => { const c = req.result; if (!c) return; const v = c.value as Draft; if (Date.now() - (v?.savedAt || 0) > MAX_AGE) c.delete(); c.continue(); };
});
export const saveDraft = (token: string, d: Draft) => tx("readwrite", (s) => { s.put(d, token); });
export const clearDraft = (token: string) => tx("readwrite", (s) => { s.delete(token); });
