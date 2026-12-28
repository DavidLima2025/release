// Arquivos (fotos, BOs, relatórios, anexos): tudo passa pela função "arquivos" no servidor,
// que confere a sessão e o perfil. O navegador nunca acessa os espaços de arquivos direto.
// A interface imita a do supabase.storage para trocar o uso sem mexer no resto do código.
import { supabase, getSessionToken, SUPABASE_ANON_KEY, SUPABASE_URL } from "../supabase";

type Res<T> = { data: T | null; error: { message: string } | null };

async function call<T = any>(action: string, body: Record<string, unknown>, sessionless = false): Promise<Res<T>> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}` };
    if (!sessionless) headers["x-session-token"] = getSessionToken();
    const r = await fetch(`${SUPABASE_URL}/functions/v1/arquivos`, { method: "POST", headers, body: JSON.stringify({ action, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { data: null, error: { message: j?.error || `HTTP ${r.status}` } };
    return { data: j as T, error: null };
  } catch (e) {
    return { data: null, error: { message: (e as Error)?.message || "Falha de conexão." } };
  }
}

export type SignedItem = { path: string | null; signedUrl: string; error: string | null };
/** Validade dos links de leitura (o servidor limita a 30 min). */
export const SIGN_SECONDS = 1800;

export const files = {
  from(bucket: string) {
    return {
      async upload(path: string, body: Blob, options: { contentType?: string; upsert?: boolean } = {}) {
        const s = await call<{ path: string; token: string }>("upload", { bucket, path, upsert: !!options.upsert });
        if (s.error || !s.data) return { data: null, error: s.error };
        const up = await supabase.storage.from(bucket).uploadToSignedUrl(s.data.path, s.data.token, body, { contentType: options.contentType, upsert: !!options.upsert, cacheControl: String(SIGN_SECONDS) });
        return { data: up.data, error: up.error ? { message: up.error.message } : null };
      },
      async remove(paths: string[]) {
        return call<{ removed: number }>("remove", { bucket, paths });
      },
      /** Traz de volta da lixeira (gestor). */
      async restore(paths: string[]) { return call<{ restored: number }>("restore", { bucket, paths }); },
      /** Apaga de vez da lixeira (administrador). */
      async purge(paths: string[]) { return call<{ purged: number }>("purge", { bucket, paths }); },
      async createSignedUrls(paths: string[], expiresIn = SIGN_SECONDS): Promise<Res<SignedItem[]>> {
        const r = await call<{ urls: SignedItem[] }>("sign", { bucket, paths, expiresIn });
        return r.error ? { data: null, error: r.error } : { data: r.data?.urls || [], error: null };
      },
      async createSignedUrl(path: string, expiresIn = 300): Promise<Res<{ signedUrl: string }>> {
        const r = await this.createSignedUrls([path], expiresIn);
        const item = r.data?.[0];
        if (r.error || !item?.signedUrl) return { data: null, error: r.error || { message: item?.error || "Arquivo não encontrado." } };
        return { data: { signedUrl: item.signedUrl }, error: null };
      },
    };
  },
  /** Link externo (WhatsApp): vale o token do link, sem sessão. */
  intake: {
    async upload(token: string, name: string, body: Blob, contentType: string): Promise<Res<{ path: string }>> {
      const s = await call<{ path: string; token: string }>("intake-upload", { token, name }, true);
      if (s.error || !s.data) return { data: null, error: s.error };
      const up = await supabase.storage.from("intelligence-files").uploadToSignedUrl(s.data.path, s.data.token, body, { contentType });
      return up.error ? { data: null, error: { message: up.error.message } } : { data: { path: s.data.path }, error: null };
    },
    remove(token: string, paths: string[]) { return call("intake-remove", { token, paths }, true); },
  },
};
