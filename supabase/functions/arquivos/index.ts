// Função "arquivos": único caminho para ler, enviar e apagar arquivos dos espaços do sistema.
// Confere a sessão (cabeçalho x-session-token) e o perfil, e devolve links temporários.
// O link externo de cadastro (WhatsApp) usa o token do link em vez da sessão.
import { createClient } from "jsr:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKETS = new Set(["intelligence-files", "investigation-files", "demand-files"]);
const MAX_SIGN_SECONDS = 1800; // M3: links curtos (no máximo 30 min)
const ORIGIN_OK = /^https:\/\/release[-a-z0-9]*\.vercel\.app$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$|^http:\/\/app\.local$/;

const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

function cors(req: Request) {
  const origin = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ORIGIN_OK.test(origin) ? origin : "https://release-ten-olive.vercel.app",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-session-token, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

type Who = { id: string; name: string; role: string; login: string; can_investigate: boolean; is_manager: boolean };

async function whoami(token: string): Promise<Who | null> {
  if (!token || token.length < 32) return null;
  const c = createClient(URL_, SERVICE, { auth: { persistSession: false }, global: { headers: { "x-session-token": token } } });
  const { data, error } = await c.rpc("session_whoami");
  if (error) { console.error("whoami", error); return null; }
  return (data as Who) || null;
}

const cleanPath = (p: unknown) => {
  const s = String(p || "");
  if (!s || s.length > 500 || s.includes("..") || s.startsWith("/") || /[\\\0]/.test(s)) return null;
  return s;
};
const safeName = (n: string) => (n || "arquivo").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "-").slice(-80) || "arquivo";
const ip = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;

async function logAccess(who: Who | null, action: string, bucket: string, n: number, req: Request) {
  await admin.from("file_access_log").insert({ user_id: who?.id || null, user_name: who?.name || "Externo", action, bucket, n, ip: ip(req) });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Método não permitido." }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json(req, { error: "Pedido inválido." }, 400); }
  const action = String(body?.action || "");

  // ---------- Link externo de cadastro (sem sessão; vale o token do link) ----------
  if (action === "intake-upload" || action === "intake-remove") {
    const { data: info } = await admin.rpc("intake_link_info", { p_token: String(body.token || "") });
    if (!info?.valid || !info.link_id) return json(req, { error: "Link inválido ou expirado." }, 403);
    const prefix = `externo/${info.link_id}/`;
    if (action === "intake-upload") {
      const path = `${prefix}${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName(String(body.name || ""))}`;
      const { data, error } = await admin.storage.from("intelligence-files").createSignedUploadUrl(path);
      if (error) return json(req, { error: error.message }, 400);
      await logAccess(null, "upload externo", "intelligence-files", 1, req);
      return json(req, { path, token: data.token });
    }
    const paths = (Array.isArray(body.paths) ? body.paths : []).map(cleanPath).filter((p: string | null): p is string => !!p && p.startsWith(prefix));
    if (!paths.length) return json(req, { removed: 0 });
    // Só o que ainda não foi enviado num cadastro.
    for (const p of paths) {
      const { count } = await admin.from("intake_submissions").select("id", { count: "exact", head: true })
        .eq("link_id", info.link_id).filter("files", "cs", JSON.stringify([{ path: p }]));
      if (count) return json(req, { error: "Arquivo já enviado." }, 403);
    }
    await admin.storage.from("intelligence-files").remove(paths);
    return json(req, { removed: paths.length });
  }

  // ---------- Usuários do sistema (sessão obrigatória) ----------
  const who = await whoami(req.headers.get("x-session-token") || "");
  if (!who) return json(req, { error: "Sessão inválida. Entre novamente." }, 401);
  const bucket = String(body.bucket || "");
  if (!BUCKETS.has(bucket)) return json(req, { error: "Espaço de arquivos inválido." }, 400);
  if (bucket === "investigation-files" && !who.can_investigate) return json(req, { error: "Seu perfil não acessa investigações." }, 403);

  if (action === "sign") {
    const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 500).map(cleanPath).filter(Boolean) as string[];
    if (!paths.length) return json(req, { urls: [] });
    const seconds = Math.max(60, Math.min(MAX_SIGN_SECONDS, Number(body.expiresIn) || 900));
    const { data, error } = await admin.storage.from(bucket).createSignedUrls(paths, seconds);
    if (error) return json(req, { error: error.message }, 400);
    await logAccess(who, "link de leitura", bucket, paths.length, req);
    return json(req, { urls: data, expiresIn: seconds });
  }

  if (action === "upload") {
    const path = cleanPath(body.path);
    if (!path || path.startsWith("externo/")) return json(req, { error: "Caminho inválido." }, 400);
    const { data, error } = await admin.storage.from(bucket).createSignedUploadUrl(path, { upsert: !!body.upsert });
    if (error) return json(req, { error: error.message }, 400);
    await logAccess(who, "upload", bucket, 1, req);
    return json(req, { path, token: data.token });
  }

  if (action === "remove") {
    const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 200).map(cleanPath).filter(Boolean) as string[];
    if (!paths.length) return json(req, { removed: 0 });
    // A1: apagar arquivo é para administrador/gestor (investigações: quem pode investigar).
    // Arquivos de cadastros externos (recusados) podem ser apagados por quem confere os Recebidos.
    const intakeOnly = bucket === "intelligence-files" && paths.every((p) => p.startsWith("externo/"));
    const allowed = intakeOnly || (bucket === "investigation-files" ? who.can_investigate : who.is_manager);
    if (!allowed) return json(req, { error: "Seu perfil não pode apagar arquivos. Peça a um gestor." }, 403);
    if (intakeOnly) {
      const { error } = await admin.storage.from(bucket).remove(paths);
      if (error) return json(req, { error: error.message }, 400);
    } else {
      // Lixeira: o arquivo vai para "lixeira/" e pode voltar se o item for restaurado.
      for (const p of paths) {
        if (p.startsWith("lixeira/")) continue;
        const { error } = await admin.storage.from(bucket).move(p, `lixeira/${p}`);
        if (error && !/not.?found|does not exist/i.test(error.message)) console.error("move", p, error.message);
      }
    }
    await logAccess(who, "exclusão", bucket, paths.length, req);
    return json(req, { removed: paths.length });
  }

  if (action === "restore") {
    if (!who.is_manager) return json(req, { error: "Somente administrador ou gestor restaura itens." }, 403);
    const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 200).map(cleanPath).filter(Boolean) as string[];
    let restored = 0;
    for (const p of paths) {
      const { error } = await admin.storage.from(bucket).move(`lixeira/${p}`, p);
      if (!error) restored++;
    }
    await logAccess(who, "restauração", bucket, restored, req);
    return json(req, { restored });
  }

  if (action === "purge") {
    if (who.role !== "Administrador" && who.login.toUpperCase() !== "ADM6CIA") return json(req, { error: "Somente o administrador esvazia a lixeira." }, 403);
    const paths = (Array.isArray(body.paths) ? body.paths : []).slice(0, 500).map(cleanPath).filter(Boolean) as string[];
    const targets = paths.map((p) => (p.startsWith("lixeira/") ? p : `lixeira/${p}`));
    if (targets.length) await admin.storage.from(bucket).remove(targets);
    await logAccess(who, "exclusão definitiva", bucket, targets.length, req);
    return json(req, { purged: targets.length });
  }

  return json(req, { error: "Ação desconhecida." }, 400);
});
