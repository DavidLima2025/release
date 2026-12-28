// Função "processos": consulta os alvos da fila no Diário de Justiça Eletrônico Nacional (API pública do CNJ).
// Só o agendador do banco chama (segredo no cofre). Respeita o limite de consultas do CNJ.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { desfechosEm, PRISAO_NOME, prisoesEm, TIPO_NOME } from "./desfecho.ts";
import { avisoDeSentenca, decideAlgo, resumirProcesso } from "./resumo.ts";
import { type Alvo, confere, cpfDoAlvo, formataCpf, nomePesquisavel, processosCiveis, textoPuro } from "./regras.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const API = "https://comunicaapi.pje.jus.br/api/v1/comunicacao";
const INTERVALO = 3300; // ~18 consultas por minuto (o CNJ aceita 20)
const TEMPO = 50_000;
const MAX_TEXTO = 80_000;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

class Limite extends Error {}
let ultima = 0;
async function consulta(filtro: Record<string, string>, alvo: { all_courts: boolean; since?: string | null }) {
  await espera(Math.max(0, ultima + INTERVALO - Date.now()));
  ultima = Date.now();
  const q = new URLSearchParams({ ...filtro, pagina: "1", itensPorPagina: "100" });
  if (!alvo.all_courts) q.set("siglaTribunal", "TJMG");
  if (alvo.since) q.set("dataDisponibilizacaoInicio", alvo.since);
  const r = await fetch(`${API}?${q}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(25_000) });
  if (r.status === 429) { await r.body?.cancel(); throw new Limite("limite"); }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`CNJ respondeu ${r.status}`); }
  const d = await r.json();
  return { total: Number(d.count) || 0, items: (d.items || []) as any[] };
}

async function busca(a: Alvo & { id: string; all_courts: boolean; since?: string | null }) {
  const cpf = cpfDoAlvo(a);
  const porNome = nomePesquisavel(a.name);
  // Processos que a pessoa trouxe do PJe: são certamente dele. Consulta pelo número, que acha até o que sai só com as iniciais.
  const { data: casos } = await admin.from("court_cases").select("process_number,by_cpf,last_move,checked_at").eq("author_id", a.id).order("checked_at", { ascending: true, nullsFirst: true });
  const caso = new Map((casos || []).map((c: any) => [c.process_number as string, c]));
  if (!cpf && !porNome && !caso.size) return { status: "sem_dados", used_cpf: false, used_name: false, total_name: null, found: 0 };
  const vistos = new Map<string, any>();
  let total: number | null = null;
  if (cpf) for (const i of (await consulta({ texto: `"${formataCpf(cpf)}"` }, a)).items) vistos.set(String(i.id), i);
  if (porNome) { const r = await consulta({ nomeParte: a.name.replace(/[^\p{L}\s']/gu, " ").replace(/\s+/g, " ").trim() }, a); total = r.total; for (const i of r.items) vistos.set(String(i.id), i); }
  const hoje = (casos || []).filter((c: any) => !a.since || !/arquivado definitivamente/i.test(c.last_move)).slice(0, 12);
  for (const c of hoje) {
    for (const i of (await consulta({ numeroProcesso: c.process_number.replace(/\D/g, "") }, { all_courts: true, since: a.since })).items) vistos.set(String(i.id), i);
    await admin.from("court_cases").update({ checked_at: new Date().toISOString() }).eq("author_id", a.id).eq("process_number", c.process_number);
  }
  const restam = (casos || []).filter((c: any) => !c.checked_at && !hoje.includes(c)).length; // lista grande: continua na próxima volta
  const rows = [];
  const numero = (i: any) => String(i.numeroprocessocommascara || i.numero_processo || "");
  const civeis = processosCiveis([...vistos.values()].map((i) => ({ numero: numero(i), classe: i.nomeClasse || "", orgao: i.nomeOrgao || "", texto: textoPuro((i.texto || "").slice(0, 12_000)) })));
  for (const i of vistos.values()) {
    if (i.data_cancelamento || (civeis.has(numero(i)) && !caso.has(numero(i)))) continue;
    const texto = textoPuro(i.texto || "").replace(/\0/g, "");
    const meu = caso.get(numero(i));
    const lido = confere(a, cpf, i, texto);
    const c = meu ? { match: lido?.match === "cpf" || meu.by_cpf ? "cpf" : lido?.match === "dados" ? "dados" : "nome", notes: [...(lido && lido.match !== "diverge" ? lido.notes.filter((n) => n !== "Pode ser homônimo") : []), meu.by_cpf ? "Processo achado no PJe pelo CPF" : "Processo conferido no PJe"] } : lido;
    if (!c) continue;
    const fora = c.match === "diverge"; // CPF de outra pessoa: guarda só que já foi visto, sem texto nem nomes
    const link = /^https:\/\/[a-z0-9.-]+\.jus\.br(:\d+)?\//i.test(i.link || "") ? i.link : null;
    rows.push({ author_id: a.id, source_id: String(i.id), process_number: numero(i), tribunal: i.siglaTribunal, organ: i.nomeOrgao,
      class_name: i.nomeClasse, doc_type: i.tipoDocumento || i.tipoComunicacao, published_on: String(i.data_disponibilizacao || "").slice(0, 10) || null,
      status: meu ? "confirmado" : fora ? "descartado" : "novo", parties: fora ? [] : (i.destinatarios || []).slice(0, 30).map((d: any) => ({ nome: d.nome, polo: d.polo })), body: fora ? "" : texto.slice(0, MAX_TEXTO), link, match: c.match, match_notes: c.notes });
  }
  // Só o nome confere: trâmite, vista, pauta e aviso "de caráter informativo" não entram. No processo que é certamente dele, tudo é lido para o resumo.
  let guardar = rows;
  if (rows.some((r) => r.match === "nome")) {
    const { data: conf } = await admin.from("court_findings").select("process_number").eq("author_id", a.id).eq("status", "confirmado");
    const dele = new Set([...caso.keys(), ...(conf || []).map((x: any) => x.process_number), ...rows.filter((r) => r.match === "cpf" || r.match === "dados").map((r) => r.process_number)]);
    guardar = rows.filter((r) => r.match !== "nome" || dele.has(r.process_number) || decideAlgo(a.name, r));
  }
  const novos = new Set<string>();
  for (let i = 0; i < guardar.length; i += 50) {
    const { data, error } = await admin.from("court_findings").upsert(guardar.slice(i, i + 50), { onConflict: "author_id,source_id", ignoreDuplicates: true }).select("source_id");
    if (error) throw new Error(error.message);
    (data || []).forEach((x: any) => novos.add(x.source_id));
  }
  await avisa(a, guardar.filter((r) => novos.has(r.source_id) && r.status !== "descartado")).catch((e) => console.error("aviso", String(e?.message).slice(0, 80)));
  // Busca parcial (só os últimos dias) não troca os totais da busca completa.
  return { status: restam && !a.since ? "fila" : "pronto", used_cpf: !!cpf, used_name: porNome, ...(a.since ? {} : { total_name: total, found: guardar.length }) };
}

/** Avisa só decisão recente e de quem é certamente o alvo: CPF ou dados iguais, ou processo que já está na ficha. */
async function avisa(a: { id: string; name: string }, rows: any[]) {
  const limite = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const recentes = rows.filter((r) => r.published_on && r.published_on >= limite);
  if (!recentes.length) return;
  const { data } = await admin.from("court_findings").select("process_number").eq("author_id", a.id).eq("status", "confirmado");
  const naFicha = new Set((data || []).map((x: any) => x.process_number));
  const feitos = new Set<string>();
  for (const r of recentes) {
    if (r.match !== "cpf" && r.match !== "dados" && !naFicha.has(r.process_number)) continue;
    const achados = [...desfechosEm(a.name, r.class_name || "", r.body).map((d) => [d.tipo, TIPO_NOME[d.tipo]]),
      ...prisoesEm(a.name, r.class_name || "", r.organ || "", r.body).map((e) => [`prisao-${e.tipo}:${r.published_on}`, `${PRISAO_NOME[e.tipo]}${e.custodia ? " na audiência de custódia" : ""}`]),
      ...(avisoDeSentenca(r) ? [["aviso-sentenca", "saiu sentença, veja no PJe"]] : [])];
    for (const [tipo, label] of achados) {
      const k = `${r.process_number}|${tipo}`;
      if (feitos.has(k)) continue;
      feitos.add(k);
      const { error } = await admin.rpc("courts_notify", { p_author: a.id, p_process: r.process_number, p_kind: tipo, p_label: tipo === "aviso-sentenca" ? label : label.toLowerCase() });
      if (error) throw new Error(error.message);
    }
  }
}

/** Reaplica a regra ao que já estava guardado: apaga o que só o nome confere e não decide nada. */
async function limpar() {
  const { data: certos } = await admin.from("court_findings").select("author_id,process_number").or("status.eq.confirmado,match.in.(cpf,dados)").neq("status", "descartado").limit(1000);
  const dele = new Set((certos || []).map((x: any) => `${x.author_id}|${x.process_number}`));
  let ultimo = "00000000-0000-0000-0000-000000000000"; let vistos = 0; let apagados = 0;
  for (;;) {
    const { data, error } = await admin.from("court_findings").select("id,author_id,process_number,class_name,organ,doc_type,published_on,parties,body,crime_authors(name)").eq("status", "novo").eq("match", "nome").gt("id", ultimo).order("id").limit(300);
    if (error) return { ok: false, vistos, apagados, erro: error.message };
    if (!data?.length) return { ok: true, vistos, apagados };
    ultimo = data[data.length - 1].id; vistos += data.length;
    const fora = data.filter((x: any) => !dele.has(`${x.author_id}|${x.process_number}`) && !decideAlgo(x.crime_authors?.name || "", x)).map((x: any) => x.id);
    for (let i = 0; i < fora.length; i += 100) { const { error: e } = await admin.from("court_findings").delete().in("id", fora.slice(i, i + 100)); if (e) return { ok: false, vistos, apagados, erro: e.message }; }
    apagados += fora.length;
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  const { data: ok } = await admin.rpc("notificar_segredo_ok", { p: req.headers.get("x-notificar-segredo") || "" });
  if (!ok) return json({ error: "Não autorizado." }, 401);
  const inicio = Date.now(); let feitos = 0;
  const corpo = await req.json().catch(() => ({}));
  if (corpo?.action === "limpar") return json(await limpar());
  // Primeiro os processos já na ficha com publicação nova: só leitura de texto, sem consulta ao CNJ.
  let lidos = 0;
  while (Date.now() - inicio < 20_000) {
    const { data: p, error } = await admin.rpc("courts_unread");
    if (error) { console.error("courts_unread", error.message); break; }
    if (!p) break;
    let row = null;
    try { row = resumirProcesso(p.name || "", p.items); } catch (e) { console.error("resumo", String((e as Error).message).slice(0, 80)); }
    const { error: e2 } = await admin.rpc("courts_outcome_save", { p_author: p.author, p_process: p.process, p_ids: p.items.map((x: any) => x.id), p_row: row });
    if (e2) { console.error("courts_outcome_save", e2.message); break; }
    lidos += 1;
  }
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
  return json({ ok: true, feitos, lidos });
});
