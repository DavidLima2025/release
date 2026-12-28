// Função "notificar": manda por e-mail o resumo dos avisos do site.
// "fila": chamada pelo agendador do banco (segredo no cabeçalho). "teste": o administrador manda um e-mail para si mesmo.
// Usa um Gmail com senha de app (segredos GMAIL_USER e GMAIL_APP_PASSWORD, cadastrados no painel do Supabase).
// O e-mail não leva título, nome nem REDS: só a quantidade de avisos e o link do site.
import { createClient } from "jsr:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.10.1";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE = "https://release-ten-olive.vercel.app";
const ORIGIN_OK = /^https:\/\/release[-a-z0-9]*\.vercel\.app$/;
const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });

const cors = (req: Request) => {
  const origin = req.headers.get("origin") || "";
  return { "Access-Control-Allow-Origin": ORIGIN_OK.test(origin) ? origin : SITE, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-session-token, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" };
};
const json = (req: Request, body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

const LABEL: Record<string, [string, string]> = {
  audiencia: ["audiência próxima", "audiências próximas"], hoje: ["prazo vence hoje", "prazos vencem hoje"], amanha: ["prazo vence amanhã", "prazos vencem amanhã"],
  atrasada: ["demanda atrasada", "demandas atrasadas"], atribuida: ["nova demanda para você", "novas demandas para você"], concluida: ["demanda concluída", "demandas concluídas"],
  justica: ["decisão judicial para conferir", "decisões judiciais para conferir"],
  externo: ["cadastro externo para conferir", "cadastros externos para conferir"],
};
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function mailer() {
  const user = (Deno.env.get("GMAIL_USER") || "").trim();
  const pass = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s+/g, "");
  if (!user || !pass) return null;
  const transport = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  return (to: string, name: string, lines: string[], subject: string) => transport.sendMail({
    from: { name: "SI", address: user }, to, subject,
    text: `${name},\n\n${lines.map((l) => `- ${l}`).join("\n")}\n\nVeja no site: ${SITE}\n\nPara parar de receber, abra o sino no site e desligue o e-mail.`,
    html: `<div style="font:15px/1.5 Arial,sans-serif;color:#231F20;max-width:480px"><p>${esc(name)},</p><ul style="padding-left:20px">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p><a href="${SITE}" style="display:inline-block;background:#0B0B0C;color:#fff;padding:10px 16px;text-decoration:none;font-weight:bold">Abrir o site</a></p><p style="color:#6B655A;font-size:12px">Para parar de receber, abra o sino no site e desligue o e-mail.</p></div>`,
  });
}
const NOT_SET = "E-mail ainda não configurado: faltam GMAIL_USER e GMAIL_APP_PASSWORD no Supabase.";
/** Mensagem útil, sem devolver dados da conta. */
const explain = (e: any) => (e?.code === "EAUTH" ? "O Gmail recusou o usuário ou a senha de app." : /timeout|ETIMEDOUT|ECONN|ESOCKET|EDNS/i.test(`${e?.code} ${e?.message}`) ? "O servidor não conseguiu falar com o Gmail." : "O Gmail não aceitou o envio.");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Método não permitido." }, 405);
  const { action } = await req.json().catch(() => ({ action: "" }));

  if (action === "teste") {
    const token = req.headers.get("x-session-token") || "";
    if (token.length < 32) return json(req, { error: "Sessão inválida." }, 401);
    const c = createClient(URL_, SERVICE, { auth: { persistSession: false }, global: { headers: { "x-session-token": token } } });
    const { data: who } = await c.rpc("session_whoami");
    if (!who || who.role !== "Administrador") return json(req, { error: "Só o administrador pode testar o e-mail." }, 403);
    const { data: u } = await admin.from("app_users").select("email,name,war_name").eq("id", who.id).single();
    if (!u?.email) return json(req, { error: "Cadastre o seu e-mail em Usuários antes de testar." }, 400);
    const send = mailer();
    if (!send) return json(req, { error: NOT_SET }, 400);
    try {
      await send(u.email.trim(), u.war_name || u.name, ["Este é um teste. O envio de avisos por e-mail está funcionando."], "SI: teste de aviso");
      await admin.rpc("notifications_mail_done", { p_ids: [], p_error: null });
      return json(req, { ok: true, to: u.email.trim() });
    } catch (e) { console.error("teste", (e as any)?.code); await admin.rpc("notifications_mail_done", { p_ids: [], p_error: explain(e) }); return json(req, { error: explain(e) }, 502); }
  }

  // Daqui para baixo, só o agendador do banco.
  const { data: ok } = await admin.rpc("notificar_segredo_ok", { p: req.headers.get("x-notificar-segredo") || "" });
  if (ok !== true) return json(req, { error: "Não autorizado." }, 401);
  if (action === "porta") { // a hospedagem deixa sair para o Gmail?
    try { const s = await Deno.connectTls({ hostname: "smtp.gmail.com", port: 465 }); const b = new Uint8Array(200); const n = await s.read(b); s.close(); return json(req, { ok: true, banner: new TextDecoder().decode(b.subarray(0, n || 0)).slice(0, 20) }); }
    catch (e) { return json(req, { ok: false, error: String(e) }); }
  }
  if (action !== "fila") return json(req, { error: "Ação desconhecida." }, 400);
  const send = mailer();
  if (!send) return json(req, { ok: false, error: NOT_SET });
  const { data: batch, error } = await admin.rpc("notifications_mail_batch");
  if (error) return json(req, { ok: false, error: error.message }, 500);
  let sent = 0;
  for (const b of (batch || []) as { email: string; name: string; ids: string[]; counts: Record<string, number> }[]) {
    const lines = Object.keys(LABEL).filter((k) => b.counts[k]).map((k) => `${b.counts[k]} ${LABEL[k][b.counts[k] === 1 ? 0 : 1]}`);
    try { await send(b.email, b.name, lines, b.ids.length === 1 ? "SI: você tem 1 aviso" : `SI: você tem ${b.ids.length} avisos`); await admin.rpc("notifications_mail_done", { p_ids: b.ids, p_error: null }); sent += 1; }
    catch (e) { console.error("fila", (e as any)?.code); await admin.rpc("notifications_mail_done", { p_ids: b.ids, p_error: explain(e) }); }
  }
  return json(req, { ok: true, sent });
});
