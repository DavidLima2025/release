import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Camera, Download, Loader2, ScanFace, Search, Upload, X } from "lucide-react";
import { Card, CardContent, SectionHeader } from "../components/ui/card";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import type { AppData } from "../hooks/useAppData";
import { matchesText, type Author } from "../lib/domain";
import { detectAnyOrientation, faceDistance, loadFaceApi, similarity, verdict, type FaceFound } from "../lib/face";
import { arcEmbedding, arcIndex, arcVerdict, cosine, loadArc } from "../lib/arcface";
import { indexPhoto, loadIndexed, searchFaces, type IndexedRow, type SearchHit } from "../lib/faceIndex";

type Engine = "dlib" | "arc";
const ENGINES: { id: Engine; name: string; desc: string }[] = [
  { id: "dlib", name: "Padrão · face-api", desc: "Leve (poucos MB) e rápido. Bom em foto de frente e boa; mais fraco em foto de lado, baixa qualidade ou rosto inclinado." },
  { id: "arc", name: "buffalo_l · ArcFace ResNet-50", desc: "Modelo mais forte (InsightFace), melhor em foto difícil. Na primeira vez baixa o modelo (cerca de 170 MB) e guarda no aparelho; depois abre rápido. Cada comparação demora alguns segundos." },
];
const mb = (n: number) => (n / 1_000_000).toFixed(n >= 100_000_000 ? 0 : 1);

type Side = {
  url: string; name: string; author?: Author;
  img?: HTMLImageElement; faces: FaceFound[]; pick: number; status: "" | "lendo" | "pronto" | "sem-rosto" | "erro";
  /** Foto original (para girar de novo) e quanto foi girada para achar o rosto. */
  original?: string; rotation?: number;
};
const EMPTY: Side = { url: "", name: "", faces: [], pick: 0, status: "" };

async function toImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

/** Comparação facial entre duas fotos — auxílio à análise, não identificação. */
export function FaceCompareView({ data }: { data: AppData }) {
  const [a, setA] = useState<Side>(EMPTY);
  const [b, setB] = useState<Side>(EMPTY);
  const [model, setModel] = useState<"" | "carregando" | "ok" | "erro">("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [engine, setEngine] = useState<Engine>(() => { try { return localStorage.getItem("faceEngine") === "arc" ? "arc" : "dlib"; } catch { return "dlib"; } });
  const [arc, setArc] = useState<{ status: "" | "baixando" | "iniciando" | "pronto" | "erro"; loaded: number; total: number; cached: boolean; saved: boolean | null; msg: string }>({ status: "", loaded: 0, total: 0, cached: false, saved: null, msg: "" });
  const [sim, setSim] = useState<number | null>(null);
  const [calc, setCalc] = useState(false);
  const [mode, setMode] = useState<"comparar" | "buscar">(() => { try { return localStorage.getItem("faceMode") === "buscar" ? "buscar" : "comparar"; } catch { return "comparar"; } });
  const pickMode = (m: "comparar" | "buscar") => { setMode(m); try { localStorage.setItem("faceMode", m); } catch { /* ok */ } };

  useEffect(() => {
    setModel("carregando");
    loadFaceApi().then(() => setModel("ok")).catch((e) => { console.error(e); setModel("erro"); });
  }, []);

  function startArc() {
    setArc({ status: "baixando", loaded: 0, total: 0, cached: false, saved: null, msg: "" });
    let last = 0;
    loadArc((p) => {
      if (p.phase === "cache") setArc((x) => ({ ...x, status: "iniciando", cached: true }));
      else if (p.phase === "download") { const l = p.loaded || 0; if (l - last < 1_000_000 && l !== p.total) return; last = l; setArc((x) => ({ ...x, status: "baixando", loaded: l, total: p.total || 0 })); }
      else setArc((x) => ({ ...x, status: "iniciando", saved: p.saved ?? x.saved }));
    }).then(() => setArc((x) => ({ ...x, status: "pronto" })))
      .catch((e) => { console.error(e); setArc((x) => ({ ...x, status: "erro", msg: String(e?.message || e) })); });
  }
  const pickEngine = (e: Engine) => { setEngine(e); try { localStorage.setItem("faceEngine", e); } catch { /* ok */ } };
  useEffect(() => { if (engine === "arc" && arc.status === "") startArc(); }, [engine]); // eslint-disable-line react-hooks/exhaustive-deps
  // A busca na base usa sempre o buffalo_l.
  useEffect(() => { if (mode === "buscar" && arc.status === "") startArc(); }, [mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (which: "a" | "b", v: Side) => (which === "a" ? setA(v) : setB(v));

  async function load(which: "a" | "b", src: string, name: string, author?: Author, start = 0) {
    setSaved("");
    set(which, { ...EMPTY, url: src, name, author, status: "lendo", original: src });
    try {
      const base = await toImage(src);
      const r = await detectAnyOrientation(base, start);
      set(which, { url: r.url || src, name, author, img: r.img, faces: r.faces, pick: 0, status: r.faces.length ? "pronto" : "sem-rosto", original: src, rotation: r.rotation });
    } catch (e) {
      console.error(e);
      set(which, { ...EMPTY, url: src, name, author, status: "erro" });
    }
  }
  const fromFile = (which: "a" | "b", f?: File | null) => { if (f && f.type.startsWith("image/")) load(which, URL.createObjectURL(f), f.name); };
  const fromAuthor = async (which: "a" | "b", au: Author) => {
    const ph = data.authorPhotos.find((p) => p.authorId === au.id && (p.category || "perfil") === "perfil") || data.authorPhotos.find((p) => p.authorId === au.id);
    if (!ph) { window.alert("Esse alvo não tem foto cadastrada."); return; }
    setBusy(true);
    try {
      // Baixa para um link local: evita bloqueio de leitura da imagem (CORS) no canvas.
      const blob = await fetch(data.getIntelFileUrl(ph.filePath)).then((r) => r.blob());
      await load(which, URL.createObjectURL(blob), au.name, au);
    } catch { window.alert("Não foi possível abrir a foto do alvo."); }
    finally { setBusy(false); }
  };

  /** Resultado da busca → comparação lado a lado (foto procurada × foto do alvo). */
  async function compareHit(hit: SearchHit) {
    const au = data.authors.find((x) => x.id === hit.authorId); const ph = data.authorPhotos.find((x) => x.id === hit.photoId);
    if (!au || !ph) { window.alert("Esse alvo ou foto não está mais na base."); return; }
    pickMode("comparar"); pickEngine("arc"); setBusy(true);
    try {
      const blob = await fetch(data.getIntelFileUrl(ph.filePath)).then((r) => r.blob());
      await load("b", URL.createObjectURL(blob), au.name, au);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch { window.alert("Não foi possível abrir a foto do alvo."); }
    finally { setBusy(false); }
  }

  const fa = a.faces[a.pick]; const fb = b.faces[b.pick];
  const dist = fa && fb ? faceDistance(fa.emb, fb.emb) : null;
  const rawDist = fa && fb ? faceDistance(fa.descriptor, fb.descriptor) : null;
  const hard = !!fa && !!fb && (fa.warnings.length > 0 || fb.warnings.length > 0);
  type Res = { key: string; score: number; v: { label: string; tone: "done" | "risk" | "late" | "muted" }; engineName: string; value: string; imageNote: string };
  const res: Res | null = engine === "arc"
    ? (sim !== null ? { key: `arc:${sim.toFixed(3)}`, score: arcIndex(sim), v: arcVerdict(sim, hard), engineName: "buffalo_l (ArcFace ResNet-50)", value: `semelhança de cosseno ${sim.toFixed(3)}`, imageNote: `Semelhança de cosseno ${sim.toFixed(3)} (ponto de decisão usual ≈ 0,30–0,35)` } : null)
    : (dist !== null ? { key: `dlib:${dist.toFixed(3)}`, score: similarity(dist), v: verdict(dist, hard), engineName: "face-api (padrão)", value: `distância ${dist.toFixed(3)}`, imageNote: `Distância ${dist.toFixed(3)} (limiar do modelo 0,60)` } : null);
  const v = res ? res.v : null;
  const score = res ? res.score : null;
  const toneCls: Record<string, string> = { done: "bg-status-done text-white", risk: "bg-status-risk text-white", late: "bg-status-late text-white", muted: "bg-pm-sand text-pm-ink" };

  // buffalo_l: lê os dois rostos (alinhados e espelhados) e calcula o cosseno.
  useEffect(() => {
    if (engine !== "arc" || arc.status !== "pronto" || !fa || !fb || !a.img || !b.img) { setSim(null); setCalc(false); return; }
    let dead = false; setCalc(true);
    (async () => {
      try { const ea = await arcEmbedding(a.img!, fa); const eb = await arcEmbedding(b.img!, fb); if (!dead) setSim(cosine(ea, eb)); }
      catch (e) { console.error(e); if (!dead) { setSim(null); setArc((x) => ({ ...x, status: "erro", msg: "Falha ao ler o rosto com o buffalo_l: " + String((e as Error)?.message || e) })); } }
      finally { if (!dead) setCalc(false); }
    })();
    return () => { dead = true; };
  }, [engine, arc.status, fa, fb, a.img, b.img]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!res) return;
    const extra = engine === "arc" ? (dist !== null ? `; padrão: distância ${dist.toFixed(3)}` : "") : (rawDist !== null ? `; sem alinhar ${rawDist.toFixed(3)}` : "");
    data.addAudit("Comparação facial", `${a.name || "foto A"} × ${b.name || "foto B"} [${res.engineName}]: índice ${res.score}% (${res.value}${extra}).`);
  }, [res?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Junta as duas fotos (rostos recortados) com o resultado numa imagem. */
  async function resultImage() {
    if (!fa || !fb || !a.img || !b.img || !res || !v) return null;
    const W = 900; const H = 584; const c = document.createElement("canvas"); c.width = W; c.height = H;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#0B0B0C"; ctx.fillRect(0, 0, W, 54);
    ctx.fillStyle = "#CFC29B"; ctx.font = "800 20px Arial"; ctx.fillText("COMPARAÇÃO FACIAL — RESERVADO", 20, 34);
    const crop = (img: HTMLImageElement, f: FaceFound, x: number) => {
      const m = 0.35; const bx = Math.max(0, f.box.x - f.box.width * m); const by = Math.max(0, f.box.y - f.box.height * m);
      const bw = Math.min(img.naturalWidth - bx, f.box.width * (1 + 2 * m)); const bh = Math.min(img.naturalHeight - by, f.box.height * (1 + 2 * m));
      const s = Math.min(380 / bw, 380 / bh); const w = bw * s; const h = bh * s;
      ctx.drawImage(img, bx, by, bw, bh, x + (400 - w) / 2, 70 + (380 - h) / 2, w, h);
    };
    crop(a.img, fa, 40); crop(b.img, fb, 460);
    ctx.fillStyle = "#0B0B0C"; ctx.font = "700 15px Arial";
    ctx.fillText((a.name || "Foto A").slice(0, 44), 40, 472); ctx.fillText((b.name || "Foto B").slice(0, 44), 460, 472);
    ctx.font = "800 22px Arial"; ctx.fillText(`Índice de semelhança: ${score}% — ${v.label}`, 40, 510);
    ctx.font = "13px Arial"; ctx.fillStyle = "#6B655A";
    ctx.fillText(`${res.imageNote} · Modelo: ${res.engineName}`, 40, 538);
    ctx.fillText(`Auxílio à análise — não é identificação. ${new Date().toLocaleString("pt-BR")} · ${data.currentUser?.warName || data.currentUser?.name || ""}`, 40, 558);
    return new Promise<File | null>((res) => c.toBlob((bl) => res(bl ? new File([bl], `comparacao-facial-${Date.now()}.png`, { type: "image/png" }) : null), "image/png"));
  }
  async function download() {
    const f = await resultImage(); if (!f) return;
    const url = URL.createObjectURL(f); const l = document.createElement("a"); l.href = url; l.download = f.name; l.click(); setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  async function saveTo(au: Author) {
    // Salva a FOTO INTEIRA do lado comparado (não o recorte do rosto) em "Fotos do alvo".
    const side = au.id === a.author?.id ? b : a;
    const src = side.original || side.url; if (!src) return;
    let file: File;
    try {
      const blob = await fetch(src).then((r) => r.blob());
      const type = (blob.type || "").startsWith("image/") ? blob.type : "image/jpeg";
      const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
      const base = (side.name || "foto").replace(/\.[a-z0-9]+$/i, "").slice(0, 60) || "foto";
      file = new File([blob], `${base}-${Date.now()}.${ext}`, { type });
    } catch { window.alert("Não foi possível ler a foto para salvar."); return; }
    // Vira capa só quando o alvo ainda não tem foto de perfil (não mexe numa capa existente).
    const semCapa = !data.authorPhotos.some((p) => p.authorId === au.id && (p.category || "perfil") === "perfil");
    const ok = await data.uploadAuthorFile(au, file, "photo", { category: "perfil", cover: semCapa, description: `Anexada pela comparação facial · índice ${score}% (${v!.label.toLowerCase()}).` });
    if (ok) setSaved(au.name);
  }

  const slot = (which: "a" | "b", s: Side) => <FaceSlot side={s} label={which === "a" ? "Foto A" : "Foto B"} data={data} busy={busy}
    onFile={(f) => fromFile(which, f)} onAuthor={(au) => fromAuthor(which, au)}
    onRotate={() => s.original && load(which, s.original, s.name, s.author, ((s.rotation || 0) + 90) % 360)} onPick={(i) => set(which, { ...s, pick: i })} onClear={() => set(which, EMPTY)} />;

  const arcInfo = (
            <div className="mt-3 space-y-2 text-sm">
              {arc.status === "baixando" && (
                <div>
                  <p className="flex items-center gap-2 text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Baixando o modelo (só na primeira vez): <b>{mb(arc.loaded)}{arc.total ? ` de ${mb(arc.total)}` : ""} MB</b>. Pode continuar nesta tela.</p>
                  {arc.total > 0 && <div className="mt-1 h-2 overflow-hidden rounded-full bg-pm-line"><div className="h-2 rounded-full bg-pm-gold" style={{ width: `${Math.min(100, (arc.loaded / arc.total) * 100)}%` }} /></div>}
                </div>
              )}
              {arc.status === "iniciando" && <p className="flex items-center gap-2 text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Preparando o modelo no aparelho{arc.cached ? " (já estava guardado)" : ""}…</p>}
              {arc.status === "pronto" && arc.saved !== false && <p className="text-xs font-semibold text-status-done">buffalo_l pronto — o modelo fica guardado neste navegador (não baixa de novo ao recarregar).</p>}
              {arc.status === "pronto" && arc.saved === false && <p className="rounded-sm bg-status-risk/10 px-2 py-1 text-xs font-semibold text-status-risk">buffalo_l pronto, mas este navegador não deixou guardar o modelo: ele será baixado de novo ao recarregar a página. (Janela anônima ou armazenamento bloqueado?)</p>}
              {arc.status === "erro" && (
                <div className="rounded-sm bg-status-late/10 p-3">
                  <p className="font-semibold text-status-late">Não foi possível usar o buffalo_l. {arc.msg}</p>
                  <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" onClick={startArc}>Tentar de novo</Button><Button size="sm" variant="ghost" onClick={() => pickEngine("dlib")}>Voltar ao modelo padrão</Button></div>
                </div>
              )}
              <p className="text-[11px] text-pm-muted">O modelo é baixado do Hugging Face (as fotos não são enviadas). É um modelo do InsightFace, de licença só para pesquisa não comercial: confirme o enquadramento antes de uso operacional. Os limiares do índice são iniciais e devem ser ajustados com testes reais.</p>
            </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-sm border border-status-risk/40 bg-status-risk/10 p-3 text-sm">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-risk" />
        <p><b>Auxílio à análise, não identificação.</b> O índice mede semelhança entre rostos e pode errar — principalmente com foto de baixa qualidade, de lado, com óculos escuros, boné, máscara, luz forte ou muitos anos de diferença. Confirme por reconhecimento formal ou perícia. As fotos são analisadas no seu aparelho e não são enviadas a nenhum serviço externo.</p>
      </div>
      {model === "carregando" && <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Carregando o modelo de reconhecimento (só na primeira vez, alguns MB)…</p>}
      {model === "erro" && <p className="rounded-sm bg-status-late/10 p-3 text-sm font-semibold text-status-late">Não foi possível carregar o modelo de reconhecimento. Atualize a página; se continuar, me avise.</p>}

      <div role="tablist" aria-label="Tipo de análise" className="grid grid-cols-2 gap-1 rounded-sm border border-pm-line bg-pm-cream/50 p-1">
        {([["comparar", "Comparar duas fotos"], ["buscar", "Buscar na base de alvos"]] as const).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => pickMode(id)}
            className={`rounded-sm px-3 py-2 text-sm font-black uppercase tracking-wide transition-colors ${mode === id ? "bg-pm-black text-pm-gold-light" : "text-pm-muted hover:text-pm-ink"}`}>{label}</button>
        ))}
      </div>

      {mode === "buscar" ? (
        <FaceSearch data={data} q={a} slot={<FaceSlot side={a} label="Foto procurada" data={data} busy={busy}
          onFile={(f) => fromFile("a", f)} onAuthor={(au) => fromAuthor("a", au)}
          onRotate={() => a.original && load("a", a.original, a.name, a.author, ((a.rotation || 0) + 90) % 360)} onPick={(i) => setA({ ...a, pick: i })} onClear={() => setA(EMPTY)} />}
          arcReady={arc.status === "pronto"} arcInfo={arcInfo} onCompare={compareHit} />
      ) : (<>
      <Card>
        <CardContent>
          <SectionHeader icon={ScanFace} title="Modelo de comparação" />
          <div role="radiogroup" aria-label="Modelo de comparação" className="grid gap-3 md:grid-cols-2">
            {ENGINES.map((e) => (
              <button key={e.id} type="button" role="radio" aria-checked={engine === e.id} onClick={() => pickEngine(e.id)}
                className={`rounded-sm border-2 p-3 text-left text-sm transition-colors ${engine === e.id ? "border-pm-gold bg-pm-cream/60" : "border-pm-line hover:border-pm-gold/60"}`}>
                <span className="flex items-center gap-2">
                  <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border-2 ${engine === e.id ? "border-pm-gold" : "border-pm-line"}`}>{engine === e.id && <span className="h-2 w-2 rounded-full bg-pm-gold" />}</span>
                  <b className="uppercase">{e.name}</b>
                </span>
                <span className="mt-1 block text-xs text-pm-muted">{e.desc}</span>
              </button>
            ))}
          </div>
          {engine === "arc" && arcInfo}
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">{slot("a", a)}{slot("b", b)}</div>

      {engine === "arc" && a.status === "pronto" && b.status === "pronto" && !res && (
        <p className="flex items-center gap-2 text-sm text-pm-muted">
          {arc.status === "erro" ? <span className="font-semibold text-status-late">buffalo_l indisponível — veja o aviso acima ou volte ao modelo padrão.</span>
            : <><Loader2 className="h-4 w-4 animate-spin" />{calc ? "Lendo os rostos com o buffalo_l…" : "Aguardando o modelo buffalo_l ficar pronto…"}</>}
        </p>
      )}

      {(a.status === "pronto" && b.status === "pronto") && res && v && score !== null && (
        <Card>
          <CardContent>
            <SectionHeader icon={ScanFace} title="Resultado" />
            <div className="grid gap-4 md:grid-cols-[220px_1fr]">
              <div className="grid place-items-center rounded-sm bg-pm-black p-4 text-center text-white">
                <p className="text-5xl font-black text-pm-gold-light">{score}%</p>
                <p className="text-xs font-bold uppercase tracking-wider">índice de semelhança</p>
              </div>
              <div className="space-y-2 text-sm">
                <p><span className={`rounded-sm px-2 py-1 text-sm font-black uppercase ${toneCls[v.tone]}`}>{v.label}</span></p>
                <div className="relative mt-3 h-3 rounded-full bg-gradient-to-r from-status-late via-status-risk to-status-done">
                  <span className="absolute -top-1 h-5 w-1.5 rounded-sm bg-pm-black" style={{ left: `calc(${score}% - 3px)` }} />
                </div>
                <div className="flex justify-between text-[10px] font-bold uppercase text-pm-muted"><span>diferentes</span><span>inconclusivo</span><span>mesma pessoa</span></div>
                <p className="text-xs font-bold uppercase tracking-wider text-pm-muted">Modelo: {res.engineName}</p>
                {engine === "arc" ? (<>
                  <p className="text-xs text-pm-muted">Semelhança entre as "impressões" dos rostos (cosseno): <b>{sim!.toFixed(3)}</b> (quanto maior, mais parecidos; o ponto de decisão usual deste tipo de modelo fica perto de 0,30–0,35).</p>
                  <p className="text-[11px] text-pm-muted">Rostos alinhados pelos olhos, nariz e boca e comparados também espelhados.{dist !== null ? <> Para comparar, o modelo padrão deu distância <b>{dist.toFixed(3)}</b> ({similarity(dist)}%).</> : null}</p>
                </>) : (<>
                  <p className="text-xs text-pm-muted">Distância entre as "impressões" dos rostos: <b>{dist!.toFixed(3)}</b> (quanto menor, mais parecidos; limiar usual do modelo: 0,60).</p>
                  <p className="text-[11px] text-pm-muted">{fa!.aligned && fb!.aligned ? <>Rostos endireitados pela linha dos olhos e comparados também espelhados. Sem esse ajuste a distância seria <b>{rawDist!.toFixed(3)}</b>.</> : <>Não foi possível endireitar {fa!.aligned ? "o rosto B" : fb!.aligned ? "o rosto A" : "os rostos"}; usada a leitura direta do modelo{rawDist !== null ? ` (${rawDist.toFixed(3)})` : ""}.</>}</p>
                </>)}
                {[...fa!.warnings.map((w) => `Foto A: ${w}`), ...fb!.warnings.map((w) => `Foto B: ${w}`)].length > 0 && (
                  <p className="rounded-sm bg-status-risk/10 px-2 py-1 text-xs font-semibold text-status-risk">Atenção à qualidade — {[...fa!.warnings.map((w) => `A: ${w}`), ...fb!.warnings.map((w) => `B: ${w}`)].join("; ")}. Com foto assim a leitura piora mesmo para a mesma pessoa: o resultado é menos confiável e "diferentes" só vale com folga grande.</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={download}><Download />Baixar resultado (imagem)</Button>
                  {[a.author, b.author].filter(Boolean).map((au) => <Button key={au!.id} size="sm" variant="gold" onClick={() => saveTo(au!)}><Camera />Salvar foto no card de {au!.name.split(" ")[0]}</Button>)}
                </div>
                {saved && <p className="text-xs font-semibold text-status-done">Foto salva em “Fotos do alvo” de {saved}.</p>}
              </div>
            </div>
          </CardContent>
        </Card>
      )}
      </>)}
    </div>
  );
}

function FaceSlot({ side, label, data, busy, onFile, onAuthor, onPick, onClear, onRotate }: {
  side: Side; label: string; data: AppData; busy: boolean; onRotate: () => void;
  onFile: (f?: File | null) => void; onAuthor: (a: Author) => void; onPick: (i: number) => void; onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const withPhoto = new Set(data.authorPhotos.map((p) => p.authorId));
  const found = q.trim() ? data.authors.filter((a) => withPhoto.has(a.id) && matchesText([a.name, a.alias, a.document], q)).slice(0, 8) : [];
  const W = side.img?.naturalWidth || 1; const H = side.img?.naturalHeight || 1;

  return (
    <Card>
      <CardContent>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="pm-heading text-base">{label}{side.name && <span className="ml-2 text-sm font-semibold normal-case text-pm-muted">{side.name}</span>}</h3>
          {side.url && <div className="flex gap-1">
            <Button size="sm" variant="ghost" title="Girar a foto e procurar o rosto de novo" disabled={side.status === "lendo"} onClick={onRotate}>↻ Girar</Button>
            <Button size="icon" variant="ghost" title="Trocar foto" onClick={onClear}><X /></Button>
          </div>}
        </div>
        {!side.url ? (
          <div className="space-y-3" onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/")); if (f) onFile(f); }} tabIndex={0}>
            <button type="button" onClick={() => input.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onFile(e.dataTransfer.files[0]); }}
              className="grid h-44 w-full place-items-center rounded-sm border-2 border-dashed border-pm-line bg-pm-cream/50 text-sm text-pm-muted hover:border-pm-gold">
              <span className="grid place-items-center gap-1"><Upload className="h-6 w-6" /><b>Escolher foto</b><span className="text-xs">ou arraste aqui / cole (Ctrl+V)</span></span>
            </button>
            <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            <div>
              <p className="pm-label mb-1">ou foto de um alvo do banco</p>
              <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-pm-muted" /><Input className="pl-9" placeholder="Nome, vulgo, RG…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
              <div className="mt-1 grid gap-1">{found.map((a) => (
                <button key={a.id} type="button" disabled={busy} onClick={() => onAuthor(a)} className="rounded-sm border border-pm-line px-2 py-1.5 text-left text-sm hover:border-pm-gold"><b className="uppercase">{a.name}</b>{a.alias ? ` ("${a.alias}")` : ""}</button>
              ))}</div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="relative overflow-hidden rounded-sm bg-pm-black">
              <img src={side.url} alt="" className="block max-h-[420px] w-full object-contain" />
              {side.img && (
                <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet">
                  {side.faces.map((f, i) => (
                    <g key={i} className="pointer-events-auto cursor-pointer" onClick={() => onPick(i)}>
                      <rect x={f.box.x} y={f.box.y} width={f.box.width} height={f.box.height} fill="transparent" stroke={i === side.pick ? "#F5D547" : "#ffffff88"} strokeWidth={Math.max(2, W / 250)} />
                      {i === side.pick && f.landmarks.map((p, k) => <circle key={k} cx={p.x} cy={p.y} r={Math.max(1.5, W / 400)} fill="#2EE59D" />)}
                    </g>
                  ))}
                </svg>
              )}
              {side.status === "lendo" && <div className="absolute inset-0 grid place-items-center bg-black/50 text-sm font-bold text-white"><span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Procurando o rosto…</span></div>}
            </div>
            {side.status === "sem-rosto" && <p className="text-sm font-semibold text-status-late">Nenhum rosto encontrado, mesmo girando a foto. Tente recortar mais perto do rosto ou outra foto com o rosto mais visível.</p>}
            {side.status === "pronto" && side.rotation ? <p className="text-xs font-semibold text-pm-gold-dark">A foto foi girada {side.rotation}° para achar o rosto (pessoa deitada ou celular de lado).</p> : null}
            {side.status === "erro" && <p className="text-sm font-semibold text-status-late">Não foi possível ler a imagem.</p>}
            {side.faces.length > 1 && <p className="text-xs text-pm-muted">{side.faces.length} rostos na foto — toque no rosto certo (o amarelo é o usado).</p>}
            {side.faces[side.pick]?.aligned && Math.abs(side.faces[side.pick].roll) >= 8 ? <p className="text-xs font-semibold text-pm-gold-dark">Cabeça inclinada {Math.abs(Math.round(side.faces[side.pick].roll))}°: o rosto é endireitado antes de comparar.</p> : null}
            {side.faces[side.pick] && <p className="text-xs text-pm-muted">Pontos verdes: os 68 pontos do rosto usados para alinhar (olhos, sobrancelhas, nariz, boca e mandíbula).{side.faces[side.pick].warnings.length ? <b className="text-status-risk"> Qualidade: {side.faces[side.pick].warnings.join(", ")}.</b> : ""}</p>}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const isImage = (p: { mimeType: string; fileName: string }) => (p.mimeType || "").startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(p.fileName || "");

/** Busca 1 → muitos: uma foto contra as fotos dos alvos já lidas pelo buffalo_l. */
function FaceSearch({ data, q, slot, arcReady, arcInfo, onCompare }: {
  data: AppData; q: Side; slot: ReactNode; arcReady: boolean; arcInfo: ReactNode; onCompare: (h: SearchHit) => void;
}) {
  const [indexed, setIndexed] = useState<IndexedRow[] | null>(null);
  const [idxErr, setIdxErr] = useState("");
  const [job, setJob] = useState({ running: false, done: 0, total: 0, fails: 0, stopped: false });
  const stop = useRef(false); const autoRan = useRef(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [err, setErr] = useState("");
  const [nonce, setNonce] = useState(0);

  const photos = data.authorPhotos.filter(isImage);
  const doneIds = new Set((indexed || []).map((r) => r.photoId));
  const pending = indexed ? photos.filter((p) => !doneIds.has(p.id)) : [];
  const noFace = (indexed || []).filter((r) => r.noFace).length;
  const readable = (indexed?.length || 0) - noFace;

  useEffect(() => {
    loadIndexed().then(setIndexed).catch((e) => { console.error(e); setIdxErr(String(e?.message || e)); });
    return () => { stop.current = true; };
  }, []);

  async function runIndex() {
    const list = pending; if (!list.length) return;
    stop.current = false; setJob({ running: true, done: 0, total: list.length, fails: 0, stopped: false });
    let fails = 0; let n = 0;
    for (const p of list) {
      if (stop.current) break;
      try { const ok = await indexPhoto(p, data.getIntelFileUrl(p.filePath), data.currentUser?.id); setIndexed((cur) => [...(cur || []), { photoId: p.id, noFace: !ok }]); }
      catch (e) { console.error("[busca facial] foto", p.fileName, e); fails += 1; }
      n += 1; setJob((j) => ({ ...j, done: n, fails }));
    }
    setJob((j) => ({ ...j, running: false, stopped: stop.current }));
    if (n - fails > 0) data.addAudit("Busca facial — base lida", `Leu ${n - fails} foto(s) de alvos com o buffalo_l${fails ? ` (${fails} falha(s))` : ""}.`);
  }
  // Lê sozinho as fotos novas quando o modelo e os links das fotos estão prontos (uma vez por visita).
  useEffect(() => {
    if (arcReady && indexed && !data.loading && pending.length && !job.running && !autoRan.current) { autoRan.current = true; runIndex(); }
  }, [arcReady, indexed, data.loading, pending.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const f = q.faces[q.pick];
  useEffect(() => {
    if (!arcReady || !f || !q.img) { setHits(null); setErr(""); return; }
    let dead = false; setSearching(true); setErr("");
    (async () => {
      try {
        const e = await arcEmbedding(q.img!, f);
        const h = await searchFaces(e, 10);
        if (dead) return;
        setHits(h);
        const top = h[0]; const au = top && data.authors.find((x) => x.id === top.authorId);
        data.addAudit("Busca facial na base", `Foto ${q.name || "enviada"} [buffalo_l]: ${h.length} resultado(s)${top ? `; mais parecido: ${au?.name || "alvo"} (índice ${arcIndex(top.similarity)}%, cosseno ${top.similarity.toFixed(3)})` : ""}.`);
      } catch (e) { console.error(e); if (!dead) { setHits(null); setErr(String((e as Error)?.message || e)); } }
      finally { if (!dead) setSearching(false); }
    })();
    return () => { dead = true; };
  }, [arcReady, f, q.img, nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const toneCls: Record<string, string> = { done: "bg-status-done text-white", risk: "bg-status-risk text-white", late: "bg-status-late text-white", muted: "bg-pm-sand text-pm-ink" };
  const strong = (hits || []).filter((h) => h.similarity >= 0.28).length;

  return (
    <div className="space-y-5">
      <Card>
        <CardContent>
          <SectionHeader icon={ScanFace} title="Base de rostos" subtitle="Fotos dos alvos lidas pelo buffalo_l (ArcFace). Fotos novas são lidas sozinhas ao abrir esta tela." />
          {idxErr ? <p className="rounded-sm bg-status-late/10 p-3 text-sm font-semibold text-status-late">Não foi possível abrir a base de rostos: {idxErr}</p>
            : !indexed ? <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Abrindo a base…</p>
            : (
              <div className="space-y-2 text-sm">
                <p><b>{readable}</b> foto(s) lidas de <b>{photos.length}</b>{noFace ? <> · <span className="text-pm-muted">{noFace} sem rosto legível</span></> : null}{pending.length && !job.running ? <> · <b className="text-status-risk">{pending.length} ainda não lida(s)</b></> : null}</p>
                {job.running && (
                  <div>
                    <p className="flex items-center gap-2 text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Lendo as fotos dos alvos: <b>{job.done} de {job.total}</b>{job.fails ? ` · ${job.fails} falha(s)` : ""}. Deixe esta tela aberta.</p>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-pm-line"><div className="h-2 rounded-full bg-pm-gold" style={{ width: `${(job.done / (job.total || 1)) * 100}%` }} /></div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {job.running ? <Button size="sm" variant="ghost" onClick={() => { stop.current = true; }}>Pausar</Button>
                    : pending.length > 0 && <Button size="sm" disabled={!arcReady} onClick={runIndex}>{job.fails || job.stopped ? "Continuar / tentar de novo" : "Ler fotos novas"} ({pending.length})</Button>}
                  {!job.running && job.total > 0 && q.faces.length > 0 && <Button size="sm" variant="ghost" onClick={() => setNonce((n) => n + 1)}><Search />Buscar de novo</Button>}
                </div>
                {!job.running && job.fails > 0 && <p className="text-xs font-semibold text-status-risk">{job.fails} foto(s) não puderam ser abertas agora. Tente de novo mais tarde.</p>}
              </div>
            )}
          {!arcReady && arcInfo}
        </CardContent>
      </Card>

      {slot}

      {f && !arcReady && <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Aguardando o modelo buffalo_l ficar pronto…</p>}
      {searching && <p className="flex items-center gap-2 text-sm text-pm-muted"><Loader2 className="h-4 w-4 animate-spin" />Procurando rostos parecidos na base…</p>}
      {err && <p className="rounded-sm bg-status-late/10 p-3 text-sm font-semibold text-status-late">Falha na busca: {err}</p>}

      {hits && !searching && (
        <Card>
          <CardContent>
            <SectionHeader icon={Search} title="Mais parecidos na base" subtitle={hits.length ? `${hits.length} alvo(s), do mais parecido ao menos parecido. Toque em "Comparar" para ver lado a lado.` : undefined} />
            {!hits.length ? <p className="text-sm text-pm-muted">A base ainda não tem fotos lidas. Aguarde a leitura terminar e busque de novo.</p> : (<>
              {strong === 0 && <p className="mb-3 rounded-sm bg-pm-sand/60 px-3 py-2 text-sm font-semibold">Nenhum alvo passou do ponto de decisão: provavelmente essa pessoa não está na base (ou a foto está ruim).</p>}
              <ol className="grid gap-2">
                {hits.map((h, i) => {
                  const au = data.authors.find((x) => x.id === h.authorId); const ph = data.authorPhotos.find((x) => x.id === h.photoId);
                  const v = arcVerdict(h.similarity, (f?.warnings.length || 0) > 0); const idx = arcIndex(h.similarity);
                  return (
                    <li key={h.authorId} className={`flex min-w-0 items-center gap-3 rounded-sm border p-2 ${h.similarity >= 0.28 ? "border-pm-gold/70" : "border-pm-line opacity-80"}`}>
                      <span className="w-5 shrink-0 text-center text-xs font-black text-pm-muted">{i + 1}</span>
                      {ph ? <img src={data.getIntelFileUrl(ph.filePath)} alt="" className="h-16 w-16 shrink-0 rounded-sm bg-pm-black object-cover" /> : <span className="h-16 w-16 shrink-0 rounded-sm bg-pm-line" />}
                      <div className="min-w-0 flex-1">
                        <p className="font-black uppercase [overflow-wrap:anywhere]">{au?.name || "Alvo removido"}{au?.alias ? <span className="font-semibold normal-case text-pm-muted"> ("{au.alias}")</span> : null}</p>
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs"><span className={`rounded-sm px-1.5 py-0.5 font-black uppercase ${toneCls[v.tone]}`}>{v.label}</span><span className="text-pm-muted">cosseno {h.similarity.toFixed(3)}</span></p>
                      </div>
                      <div className="grid shrink-0 justify-items-end gap-1">
                        <span className="text-2xl font-black leading-none">{idx}%</span>
                        <Button size="sm" variant={i === 0 && h.similarity >= 0.28 ? "gold" : "outline"} onClick={() => onCompare(h)}>Comparar</Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p className="mt-3 text-[11px] text-pm-muted">Lista de candidatos para análise, não identificação. O índice é o mesmo da comparação lado a lado (50% no ponto de decisão do modelo). Confira sempre por reconhecimento formal ou perícia.</p>
            </>)}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
