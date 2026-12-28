// Função "backup": copia todas as tabelas do sistema para o espaço privado "backups" (um JSON por dia).
// Chamada uma vez por dia pelo GitHub (.github/workflows/backup-diario.yml). Não devolve dados:
// quem chamar só consegue disparar a cópia (no máximo uma a cada 6 horas). Guarda as 30 mais recentes.
import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TABLES = ["app_users", "crime_authors", "author_photos", "author_reports", "author_folders", "demands", "demand_attachments",
  "workflows", "investigations", "investigation_targets", "investigation_links", "investigation_items", "intake_links",
  "intake_submissions", "target_roles", "face_index", "audit_logs", "trash", "change_log", "court_outcomes", "court_cases"];
const SECRET_COLS = new Set(["password_hash", "totp_secret", "totp_pending"]);

Deno.serve(async () => {
  const { data: list } = await admin.storage.from("backups").list("", { sortBy: { column: "created_at", order: "desc" }, limit: 100 });
  const last = list?.[0];
  if (last?.created_at && Date.now() - new Date(last.created_at).getTime() < 6 * 3600 * 1000) {
    return new Response(JSON.stringify({ ok: true, skipped: "cópia recente já existe" }), { headers: { "Content-Type": "application/json" } });
  }
  const out: Record<string, unknown> = { criado_em: new Date().toISOString() };
  for (const t of TABLES) {
    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from(t).select("*").range(from, from + 999);
      if (error) { out[`${t}__erro`] = error.message; break; }
      rows.push(...(data || []).map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET_COLS.has(k)))));
      if (!data || data.length < 1000) break;
    }
    out[t] = rows;
  }
  const name = `si-${new Date().toISOString().slice(0, 10)}.json`;
  const { error } = await admin.storage.from("backups").upload(name, new Blob([JSON.stringify(out)], { type: "application/json" }), { upsert: true, contentType: "application/json" });
  if (error) return new Response(JSON.stringify({ ok: false, error: error.message }), { status: 500, headers: { "Content-Type": "application/json" } });
  const old = (list || []).slice(29).map((f) => f.name);
  if (old.length) await admin.storage.from("backups").remove(old);
  await admin.from("audit_logs").insert({ user_name: "Sistema", user_role: "Sistema", action: "Cópia de segurança", details: `Cópia diária do banco gravada (${name}).` });
  return new Response(JSON.stringify({ ok: true, file: name }), { headers: { "Content-Type": "application/json" } });
});
