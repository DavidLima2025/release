// Função "processos": consulta os alvos da fila no Diário de Justiça Eletrônico Nacional (API pública do CNJ).
// Só o agendador do banco chama (segredo no cofre). Respeita o limite de consultas do CNJ.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { type Alvo, confere, cpfDoAlvo, formataCpf, nomePesquisavel, textoPuro } from "./regras.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const API = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
const INTERVALO = 3300; // ~18 consultas por minuto (o CNJ aceita 20)
const TEMPO = 50_000;
const MAX_TEXTO = 80_000;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Limite extends Error {}
let ultima = 0;
async function consulta(filtro: Record<string, string>, alvo: { all_courts: boolean }) {
  await espera(Math.max(0, ultima + INTERVALO - Date.now()));
  ultima = Date.now();
  const q = new URLSearchParams({ ...filtro, pagina: "1", itensPorPagina: "100" });
  if (!alvo.all_courts) q.set("siglaTribunal", "TJMG");
  const r = await fetch(`${API}?${q}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  if (r.status === 429) { await r.body?.cancel(); throw new Limite("limite"); }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`CNJ respondeu ${r.status}`); }
  const d = await r.json();
  return { total: Number(d.count) || 0, items: (d.items || []) as any[] };
}

async function busca(a: Alvo & { id: string; all_courts: boolean }) {
  const cpf = cpfDoAlvo(a);
  const porNome = nomePesquisavel(a.name);
  if (!cpf && !porNome) return { status: "sem_dados", used_cpf: false, used_name: false, total_name: null, found: 0 };
  const vistos = new Map<string, any>();
  let total: number | null = null;
  if (cpf) for (const i of (await consulta({ texto: `"${formataCpf(cpf)}"` }, a)).items) vistos.set(String(i.id), i);
  if (porNome) { const r = await consulta({ nomeParte: a.name.replace(/[^\p{L}\s']/gu, " ").replace(/\s+/g, " ").trim() }, a); total = r.total; for (const i of r.items) vistos.set(String(i.id), i); }
  const rows = [];
  for (const i of vistos.values()) {
    if (i.data_cancelamento) continue;
    const texto = textoPuro(i.texto || "").replace(/\0/g, "");
    const c = confere(a, cpf, i, texto);
    if (!c) continue;
    const link = /^https:\/\/[a-z0-9.-]+\.jus\.br(:\d+)?\//i.test(i.link || "") ? i.link : null;
    rows.push({ author_id: a.id, source_id: String(i.id), process_number: String(i.numeroprocessocommascara || i.numero_processo || ""), tribunal: i.siglaTribunal, organ: i.nomeOrgao,
      class_name: i.nomeClasse, doc_type: i.tipoDocumento || i.tipoComunicacao, published_on: String(i.data_disponibilizacao || "").slice(0, 10) || null,
      parties: (i.destinatarios || []).slice(0, 30).map((d: any) => ({ nome: d.nome, polo: d.polo })), body: texto.slice(0, MAX_TEXTO), link, match: c.match, match_notes: c.notes });
  }
  for (let i = 0; i < rows.length; i += 50) {
    const { error } = await admin.from("court_findings").upsert(rows.slice(i, i + 50), { onConflict: "author_id,source_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  return { status: "pronto", used_cpf: !!cpf, used_name: porNome, total_name: total, found: rows.length };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  const { data: ok } = await admin.rpc("notificar_segredo_ok", { p: req.headers.get("x-notificar-segredo") || "" });
  if (!ok) return json({ error: "Não autorizado." }, 401);
  const inicio = Date.now(); let feitos = 0;
  while (Date.now() - inicio < TEMPO) {
    const { data: alvo, error } = await admin.rpc("courts_next");
    if (error) { console.error("courts_next", error.message); break; }
    if (!alvo) break;
    const grava = (p: Record<string, unknown>) => admin.from("court_searches").update(p).eq("author_id", alvo.id).eq("status", "buscando");
    try {
      await grava({ ...(await busca(alvo)), searched_at: new Date().toISOString(), error: null });
      feitos += 1;
    } catch (e) {
      const limite = e instanceof Limite;
      // Sem nome nem CPF no registro do servidor.
      console.error("processos", limite ? "limite do CNJ" : String((e as Error).message).slice(0, 80));
      if (limite) { await grava({ status: "fila", tries: Math.max(0, alvo.tries - 1) }); break; } // volta no próximo minuto
      await grava(alvo.tries >= 3 ? { status: "erro", error: "O CNJ não respondeu a esta consulta." } : { status: "fila" });
      await espera(2000);
    }
  }
  return json({ ok: true, feitos });
});
