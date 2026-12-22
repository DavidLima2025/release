import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, FileText, Images, Loader2, RefreshCw, ScanText, Send, ShieldAlert, Trash2, UserPlus } from "lucide-react";
import { PmmgShield } from "../components/Brand";
import { Button } from "../components/ui/button";
import { Field, Input, Select, Textarea } from "../components/ui/input";
import { supabase } from "../supabase";
import { safeFileName } from "../lib/domain";
import { shrinkImage } from "../lib/image";
import { INTAKE_PHOTO_TYPES, type IntakeFile, type IntakePayload, type IntakeSubmitter } from "../hooks/useIntake";
import { quickFaceCheck, type QuickCheck } from "../lib/face";
import { clearDraft, loadDraft, purgeOldDrafts, saveDraft } from "../lib/intakeDraft";
import type { Boletim } from "../lib/boletim";
import { files as fileStore } from "../lib/files";

const SUBMITTER_KEY = "si6_envio_policial";
const EMPTY: IntakePayload = { name: "", alias: "", birthDate: "", motherName: "", fatherName: "", document: "", address: "", neighborhood: "", city: "", crimes: "", reds: "", notes: "" };
const MAX_PHOTOS = 8;

type UpStatus = "enviando" | "ok" | "erro";
type Photo = { id: string; file: File; preview: string; category: string; status: UpStatus; path?: string; check?: QuickCheck | "lendo" | "falhou" };
type BoState = { file: File; status: UpStatus; path?: string };
const rid = () => Math.random().toString(36).slice(2, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Página aberta pelo link enviado no WhatsApp: outro policial cadastra um alvo, que entra como "Pendente" na base. */
export function IntakePublicView({ token }: { token: string }) {
  const [info, setInfo] = useState<{ valid: boolean; label?: string; link_id?: string; reason?: string } | null>(null);
  const [submitter, setSubmitter] = useState<IntakeSubmitter>(() => {
    try { return { name: "", register: "", unit: "", phone: "", ...JSON.parse(localStorage.getItem(SUBMITTER_KEY) || "{}") }; } catch { return { name: "", register: "", unit: "", phone: "" }; }
  });
  const [form, setForm] = useState<IntakePayload>(EMPTY);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [boUp, setBoUp] = useState<BoState | null>(null);
  const [bo, setBo] = useState<Boletim | null>(null);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(0);
  const [sentNames, setSentNames] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [restored, setRestored] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const boRef = useRef<HTMLInputElement>(null);
  const jobs = useRef(new Map<string, Promise<string | null>>());
  const photosRef = useRef<Photo[]>([]); photosRef.current = photos;
  const linkId = info?.link_id || "";

  useEffect(() => {
    document.title = "Cadastro de alvo";
    purgeOldDrafts();
    supabase.rpc("intake_link_info", { p_token: token }).then(({ data, error: err }) => {
      if (err) setInfo({ valid: false, reason: "Não foi possível conferir o link. Tente de novo em instantes." });
      else setInfo(data as any);
    });
  }, [token]);

  const set = (key: keyof IntakePayload, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const setS = (key: keyof IntakeSubmitter, value: string) => setSubmitter((s) => ({ ...s, [key]: value }));
  const patchPhoto = (id: string, p: Partial<Photo>) => setPhotos((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));

  /** Sobe um arquivo para a área do link, tentando de novo se a conexão falhar. */
  async function uploadFile(file: File, kind: "photo" | "doc"): Promise<string> {
    const type = file.type || (kind === "doc" ? "application/pdf" : "image/jpeg");
    let body: Blob;
    try { body = new Blob([await file.arrayBuffer()], { type }); } catch {
      throw new Error(`Não foi possível ler ${file.name} no aparelho. Se for do Google Fotos, baixe a foto para o celular e escolha de novo.`);
    }
    // O servidor confere o token do link e devolve um envio assinado só para a pasta deste link.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (attempt) await sleep(1500 * attempt);
      if (typeof navigator !== "undefined" && navigator.onLine === false) continue;
      const up = await fileStore.intake.upload(token, safeFileName(file.name), body, type);
      if (up.data?.path) return up.data.path;
      if (/inválido|expirado/i.test(up.error?.message || "")) throw new Error("Este link expirou ou foi desativado.");
    }
    throw new Error(`Não foi possível enviar ${file.name}. Confira a internet.`);
  }

  function startPhoto(p: Photo) {
    patchPhoto(p.id, { status: "enviando" });
    const job = uploadFile(p.file, "photo")
      .then((path) => { patchPhoto(p.id, { status: "ok", path }); return path; })
      .catch((e) => { console.error(e); patchPhoto(p.id, { status: "erro" }); return null; });
    jobs.current.set(p.id, job);
    return job;
  }
  function startBo(file: File) {
    setBoUp({ file, status: "enviando" });
    const job = uploadFile(file, "doc")
      .then((path) => { setBoUp((b) => (b && b.file === file ? { ...b, status: "ok", path } : b)); return path; })
      .catch((e) => { console.error(e); setBoUp((b) => (b && b.file === file ? { ...b, status: "erro" } : b)); return null; });
    jobs.current.set("bo", job);
    return job;
  }

  async function checkFace(p: Photo) {
    patchPhoto(p.id, { check: "lendo" });
    try {
      const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = p.preview; });
      const c = await quickFaceCheck(img);
      setPhotos((list) => list.map((x) => {
        if (x.id !== p.id) return x;
        // Primeira foto com rosto bom vira "rosto de frente" se ainda não houver uma.
        const noFront = !list.some((y) => y.id !== x.id && y.category === "rosto");
        return { ...x, check: c, category: c.faces && noFront && x.category === "outra" ? "rosto" : x.category };
      }));
    } catch (e) { console.warn("[cadastro] conferência do rosto indisponível", e); patchPhoto(p.id, { check: "falhou" }); }
  }

  async function addPhotos(list: FileList | File[] | null) {
    const files = Array.from(list || []).filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
    const room = MAX_PHOTOS - photosRef.current.length;
    for (const original of files.slice(0, Math.max(0, room))) {
      const file = await shrinkImage(original).catch(() => original);
      const hasFront = photosRef.current.some((x) => x.category === "rosto");
      const p: Photo = { id: rid(), file, preview: URL.createObjectURL(file), category: hasFront ? "outra" : "rosto", status: "enviando" };
      photosRef.current = [...photosRef.current, p];
      setPhotos((cur) => [...cur, p]);
      startPhoto(p); checkFace(p);
    }
  }

  function removePhoto(p: Photo) {
    setPhotos((list) => list.filter((x) => x.id !== p.id));
    jobs.current.delete(p.id);
    if (p.path) fileStore.intake.remove(token, [p.path]).catch(() => undefined);
    URL.revokeObjectURL(p.preview);
  }

  async function parseBo(file: File) {
    setReading(true);
    try {
      const [{ extractPdfItems }, lib] = await Promise.all([import("../lib/pdf"), import("../lib/boletim")]);
      const parsed = lib.parseBoletim(await extractPdfItems(file));
      if (lib.isBoletim(parsed)) {
        setBo(parsed);
        setForm((f) => ({ ...f, reds: parsed.numero || f.reds, crimes: f.crimes || lib.naturezaCurta(parsed.natureza) }));
        return parsed;
      }
      setBo(null);
    } catch { setBo(null); } finally { setReading(false); }
    return null;
  }
  function readBo(file: File) { startBo(file); parseBo(file); }

  function pickEnvolvido(index: string, from: Boletim | null = bo) {
    const e = from?.envolvidos[Number(index)];
    if (!e) return;
    const docs = [e.rg && `RG ${e.rg}`, e.cpf && `CPF ${e.cpf}`].filter(Boolean).join(" · ");
    setForm((f) => ({
      ...f, name: e.nome, birthDate: e.nascimento || "", motherName: e.mae || "", fatherName: e.pai || "", document: docs,
      address: [e.endereco, e.numeroEndereco].filter(Boolean).join(", "), neighborhood: e.bairro || "", city: e.municipio ? `${e.municipio}${e.uf ? `/${e.uf}` : ""}` : "",
      notes: `Envolvido como ${e.tipo.toLowerCase()} no REDS ${from?.numero || ""}.`,
    }));
  }

  // ---------- Rascunho no aparelho ----------
  useEffect(() => {
    if (!info?.valid || draftReady) return;
    loadDraft(token).then(async (d) => {
      if (d && (d.photos?.length || d.bo || Object.values(d.form || {}).some(Boolean))) {
        setForm({ ...EMPTY, ...(d.form as any) });
        setSentNames(d.sentNames || []);
        const restoredPhotos: Photo[] = (d.photos || []).map((x) => {
          const file = new File([x.blob], x.name, { type: x.blob.type || "image/jpeg" });
          return { id: x.id, file, preview: URL.createObjectURL(file), category: x.category, status: x.path ? "ok" : "enviando", path: x.path };
        });
        photosRef.current = restoredPhotos; setPhotos(restoredPhotos);
        restoredPhotos.forEach((p) => { if (!p.path) startPhoto(p); checkFace(p); });
        if (d.bo) {
          const file = new File([d.bo.blob], d.bo.name, { type: "application/pdf" });
          if (d.bo.path) setBoUp({ file, status: "ok", path: d.bo.path }); else startBo(file);
          parseBo(file);
        }
        setRestored(true);
      }
      setDraftReady(true);
    });
  }, [info?.valid]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!draftReady || done) return;
    const t = setTimeout(() => {
      saveDraft(token, {
        form: form as any, sentNames, savedAt: Date.now(),
        photos: photos.map((p) => ({ id: p.id, blob: p.file, name: p.file.name, category: p.category, path: p.path })),
        bo: boUp ? { blob: boUp.file, name: boUp.file.name, path: boUp.path } : null,
      });
    }, 600);
    return () => clearTimeout(t);
  }, [form, photos, boUp, sentNames, draftReady, done, token]);

  useEffect(() => { try { localStorage.setItem(SUBMITTER_KEY, JSON.stringify(submitter)); } catch { /* sem armazenamento */ } }, [submitter]);

  // Voltou a internet: tenta de novo o que falhou.
  useEffect(() => {
    const retry = () => { photosRef.current.filter((p) => p.status === "erro").forEach(startPhoto); setBoUp((b) => { if (b && b.status === "erro") startBo(b.file); return b; }); };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [linkId]); // eslint-disable-line react-hooks/exhaustive-deps

  function discardDraft() {
    photos.forEach((p) => { if (p.path) fileStore.intake.remove(token, [p.path]).catch(() => undefined); URL.revokeObjectURL(p.preview); });
    setPhotos([]); photosRef.current = []; setBoUp(null); setBo(null); setForm(EMPTY); setRestored(false); jobs.current.clear();
    clearDraft(token);
  }

  async function submit() {
    setError("");
    if (!form.name.trim()) return setError("Informe o nome do alvo.");
    if (!linkId) return;
    try { localStorage.setItem(SUBMITTER_KEY, JSON.stringify(submitter)); } catch { /* sem armazenamento */ }
    // Espera o que ainda está subindo e tenta de novo o que falhou.
    setSending("Terminando de enviar as fotos…");
    photosRef.current.filter((p) => p.status === "erro").forEach(startPhoto);
    if (boUp?.status === "erro") startBo(boUp.file);
    const ids = [...photosRef.current.map((p) => p.id), ...(boUp ? ["bo"] : [])];
    const paths = await Promise.all(ids.map((id) => jobs.current.get(id) || Promise.resolve(id === "bo" ? boUp?.path || null : photosRef.current.find((p) => p.id === id)?.path || null)));
    if (paths.some((p) => !p)) { setSending(""); return setError("Algum arquivo não subiu. Confira a internet e toque em Enviar de novo (as fotos que já subiram não são enviadas outra vez)."); }
    const uploaded: IntakeFile[] = [];
    photosRef.current.forEach((p, i) => {
      const c = p.check && typeof p.check === "object" ? p.check : null;
      uploaded.push({ path: paths[i]!, name: p.file.name, size: p.file.size, type: p.file.type || "image/jpeg", kind: "photo", category: p.category, warnings: c?.warnings || [] });
    });
    if (boUp) uploaded.push({ path: paths[paths.length - 1]!, name: boUp.file.name, size: boUp.file.size, type: "application/pdf", kind: "doc" });
    setSending("Gravando o cadastro…");
    const clean = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v || "").trim()])) as IntakePayload;
    // Identificação é opcional: sem nome, o envio fica marcado como "Não identificado" (o banco exige um nome).
    const sender = { ...submitter, name: submitter.name.trim() || "Não identificado", unit: submitter.unit?.trim() || undefined };
    const { error: err } = await supabase.rpc("intake_submit", { p_token: token, p_submitter: sender, p_payload: { ...clean, name: clean.name.toUpperCase() }, p_files: uploaded });
    setSending("");
    if (err) return setError(err.message || "Não foi possível gravar. Tente de novo.");
    photos.forEach((p) => URL.revokeObjectURL(p.preview));
    setSent((n) => n + 1);
    setSentNames((l) => [...l, clean.name.toUpperCase()]);
    clearDraft(token);
    setDone(true);
  }

  /** Novo cadastro. sameReds: mantém o BO (o PDF sobe de novo junto com o próximo alvo). */
  function another(sameReds: boolean, envolvido?: number) {
    setPhotos([]); photosRef.current = []; jobs.current.clear(); setDone(false); setError(""); setRestored(false);
    if (sameReds && boUp && bo) {
      setForm({ ...EMPTY, reds: form.reds, crimes: form.crimes });
      startBo(boUp.file);
      if (envolvido !== undefined) pickEnvolvido(String(envolvido), bo);
    } else { setForm(EMPTY); setBo(null); setBoUp(null); setSentNames([]); }
    window.scrollTo({ top: 0 });
  }

  const sentSet = new Set(sentNames.map((n) => n.trim().toUpperCase()));
  const otherEnvolvidos = (bo?.envolvidos || []).map((e, i) => ({ e, i })).filter(({ e }) => e.nome && !sentSet.has(e.nome.trim().toUpperCase()));
  const upOk = photos.filter((p) => p.status === "ok").length;
  const upErr = photos.filter((p) => p.status === "erro").length;
  const statusIcon = (st: UpStatus) => st === "ok" ? <CheckCircle2 className="h-4 w-4" /> : st === "erro" ? <RefreshCw className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />;

  return (
    <main className="min-h-screen bg-pm-cream">
      <header className="relative bg-pm-black px-4 py-4 text-white">
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-pm-gold" />
        <div className="mx-auto flex max-w-2xl items-center gap-3">
          <PmmgShield className="h-12 w-auto" />
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-pm-gold-light">Inteligência</p>
            <h1 className="font-display text-xl font-black uppercase leading-tight">Cadastro de alvo</h1>
            {info?.valid && <p className="text-xs text-white/70">{info.label}</p>}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-2xl space-y-4 p-4 pb-16">
        {!info && <p className="flex items-center gap-2 py-16 text-pm-muted"><Loader2 className="h-5 w-5 animate-spin" />Conferindo o link…</p>}
        {info && !info.valid && (
          <div className="rounded-sm border-l-4 border-status-late bg-white p-5 shadow-panel">
            <p className="flex items-center gap-2 font-black uppercase"><ShieldAlert className="h-5 w-5 text-status-late" />Link indisponível</p>
            <p className="mt-2 text-sm text-pm-muted">{info.reason} Peça um link novo a quem enviou.</p>
          </div>
        )}

        {info?.valid && done && (
          <div className="rounded-sm border-l-4 border-status-done bg-white p-6 text-center shadow-panel">
            <CheckCircle2 className="mx-auto h-12 w-12 text-status-done" />
            <p className="mt-2 font-display text-2xl font-black uppercase">Enviado</p>
            <p className="mt-1 text-sm text-pm-muted">O cadastro chegou à Seção de Inteligência e será conferido antes de entrar na base. {sent > 1 ? `${sent} alvos enviados nesta sessão.` : ""}</p>
            {bo && boUp && otherEnvolvidos.length > 0 && (
              <div className="mt-5 text-left">
                <p className="pm-eyebrow mb-2">Outros envolvidos do REDS {bo.numero}</p>
                <div className="grid gap-2">
                  {otherEnvolvidos.map(({ e, i }) => (
                    <button key={i} type="button" onClick={() => another(true, i)} className="flex items-center gap-2 rounded-sm border border-pm-line px-3 py-2.5 text-left text-sm hover:border-pm-gold">
                      <UserPlus className="h-4 w-4 shrink-0 text-pm-gold-dark" /><span className="min-w-0"><b className="uppercase [overflow-wrap:anywhere]">{e.nome}</b> <span className="text-pm-muted">— {e.tipo.toLowerCase()}</span></span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-5 grid gap-2">
              {bo && boUp && <Button variant="primary" size="lg" className="w-full" onClick={() => another(true)}><UserPlus />Outro alvo deste REDS</Button>}
              <Button variant={bo && boUp ? "outline" : "primary"} size="lg" className="w-full" onClick={() => another(false)}><UserPlus />{bo && boUp ? "Alvo de outra ocorrência" : "Cadastrar outro alvo"}</Button>
            </div>
          </div>
        )}

        {info?.valid && !done && (
          <>
            <p className="rounded-sm bg-pm-gold/15 px-3 py-2 text-xs text-pm-ink"><b>Uso restrito a policiais.</b> As informações vão para a base reservada da Seção de Inteligência e passam por conferência. Se você se identificar, seu nome e unidade ficam registrados no envio.</p>

            {restored && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border-l-4 border-pm-gold bg-white px-3 py-2 text-sm shadow-panel">
                <span><b>Rascunho recuperado.</b> Os dados e as fotos que você já tinha colocado continuam aqui.</span>
                <button type="button" className="text-xs font-bold uppercase text-status-late" onClick={discardDraft}>Começar do zero</button>
              </div>
            )}

            <section className="rounded-sm border border-pm-line bg-white p-4 shadow-panel">
              <p className="pm-eyebrow mb-3">Quem está enviando (opcional)</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Posto/graduação e nome"><Input value={submitter.name} onChange={(e) => setS("name", e.target.value)} placeholder="Ex.: Sgt Fulano" autoComplete="name" /></Field>
                <Field label="Nº PM"><Input value={submitter.register} onChange={(e) => setS("register", e.target.value)} inputMode="numeric" /></Field>
                <Field label="Unidade"><Input value={submitter.unit} onChange={(e) => setS("unit", e.target.value)} placeholder="Ex.: batalhão / companhia" /></Field>
                <Field label="Telefone (WhatsApp)"><Input value={submitter.phone} onChange={(e) => setS("phone", e.target.value)} inputMode="tel" autoComplete="tel" /></Field>
              </div>
            </section>

            <section className="rounded-sm border border-pm-line bg-white p-4 shadow-panel" onPaste={(e) => addPhotos(Array.from(e.clipboardData.files))}>
              <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                <p className="pm-eyebrow">Fotos ({photos.length}/{MAX_PHOTOS})</p>
                {photos.length > 0 && <p className={`text-xs font-semibold ${upErr ? "text-status-late" : upOk === photos.length ? "text-status-done" : "text-pm-muted"}`}>{upErr ? `${upErr} sem enviar — tentando de novo` : upOk === photos.length ? "Todas enviadas ✓" : `Enviando… ${upOk} de ${photos.length}`}</p>}
              </div>
              <p className="mb-3 text-xs text-pm-muted">Cada foto sobe na hora. A primeira de <b>rosto de frente</b>, bem iluminada e de perto, é a mais importante.</p>
              {photos.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {photos.map((p) => {
                    const c = p.check && typeof p.check === "object" ? p.check : null;
                    return (
                      <div key={p.id} className={`overflow-hidden rounded-sm border ${p.status === "erro" ? "border-status-late" : "border-pm-line"} bg-white`}>
                        <div className="relative aspect-[3/4] bg-pm-black">
                          <img src={p.preview} alt="" className="h-full w-full object-cover" />
                          <button type="button" onClick={() => p.status === "erro" && startPhoto(p)} title={p.status === "erro" ? "Tentar de novo" : p.status === "ok" ? "Enviada" : "Enviando"}
                            className={`absolute left-1 top-1 flex items-center gap-1 rounded-sm px-1.5 py-1 text-[10px] font-black uppercase text-white ${p.status === "ok" ? "bg-status-done" : p.status === "erro" ? "bg-status-late" : "bg-pm-black/70"}`}>
                            {statusIcon(p.status)}{p.status === "ok" ? "Enviada" : p.status === "erro" ? "Tentar" : "Enviando"}
                          </button>
                          <button type="button" onClick={() => removePhoto(p)} className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-sm bg-pm-black/80 text-white" aria-label="Remover foto"><Trash2 className="h-4 w-4" /></button>
                        </div>
                        <div className="space-y-1 p-1.5">
                          <Select aria-label="Tipo da foto" className="h-9 text-xs" value={p.category} onChange={(e) => patchPhoto(p.id, { category: e.target.value })}>
                            {INTAKE_PHOTO_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                          </Select>
                          {p.check === "lendo" && <p className="flex items-center gap-1 text-[11px] text-pm-muted"><Loader2 className="h-3 w-3 animate-spin" />Conferindo o rosto…</p>}
                          {c && c.ok && <p className="text-[11px] font-semibold text-status-done">Rosto OK</p>}
                          {c && !c.ok && (p.category === "rosto" || p.category === "perfil" || c.faces > 0) && <p className="flex items-start gap-1 text-[11px] font-semibold text-[#8a6200]"><AlertTriangle className="mt-px h-3 w-3 shrink-0" />{c.warnings.join(" · ")}</p>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {photos.length < MAX_PHOTOS && (
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <Button size="lg" onClick={() => cameraRef.current?.click()}><Camera />Tirar foto</Button>
                  <Button size="lg" onClick={() => galleryRef.current?.click()}><Images />Galeria</Button>
                </div>
              )}
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
              <input ref={galleryRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ""; }} />
            </section>

            <section className="rounded-sm border border-pm-line bg-white p-4 shadow-panel">
              <p className="pm-eyebrow mb-3">Preencher pelo BO (opcional)</p>
              <button type="button" onClick={() => boRef.current?.click()} disabled={reading}
                className="flex w-full items-center gap-3 rounded-sm border-2 border-dashed border-pm-line px-4 py-3 text-left hover:border-pm-gold">
                {reading ? <Loader2 className="h-6 w-6 animate-spin text-pm-gold-dark" /> : boUp ? <FileText className="h-6 w-6 text-pm-gold-dark" /> : <ScanText className="h-6 w-6 text-pm-gold-dark" />}
                <span className="min-w-0"><b className="block truncate text-sm">{reading ? "Lendo o BO…" : boUp ? (bo?.numero ? `REDS ${bo.numero}` : boUp.file.name) : "Anexar o PDF do REDS"}</b>
                  <span className="text-xs text-pm-muted">{!boUp ? "Os dados do envolvido são preenchidos sozinhos." : boUp.status === "ok" ? "PDF enviado ✓ — vai junto com o cadastro." : boUp.status === "erro" ? "O PDF não subiu ainda; tentamos de novo ao enviar." : "Enviando o PDF…"}</span></span>
              </button>
              <input ref={boRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) readBo(f); e.target.value = ""; }} />
              {bo && bo.envolvidos.some((x) => x.nome) && (
                <Field label="Qual envolvido é o alvo?" className="mt-3">
                  <Select defaultValue="" onChange={(e) => pickEnvolvido(e.target.value)}>
                    <option value="" disabled>Escolha…</option>
                    {bo.envolvidos.map((x, i) => x.nome && <option key={i} value={i}>{x.nome} — {x.tipo.toLowerCase()}</option>)}
                  </Select>
                </Field>
              )}
            </section>

            <section className="rounded-sm border border-pm-line bg-white p-4 shadow-panel">
              <p className="pm-eyebrow mb-3">Dados do alvo</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nome completo *" className="sm:col-span-2"><Input value={form.name} onChange={(e) => set("name", e.target.value)} autoCapitalize="characters" /></Field>
                <Field label="Vulgo"><Input value={form.alias} onChange={(e) => set("alias", e.target.value)} /></Field>
                <Field label="Nascimento"><Input type="date" value={form.birthDate} onChange={(e) => set("birthDate", e.target.value)} /></Field>
                <Field label="Mãe"><Input value={form.motherName} onChange={(e) => set("motherName", e.target.value)} /></Field>
                <Field label="Pai"><Input value={form.fatherName} onChange={(e) => set("fatherName", e.target.value)} /></Field>
                <Field label="RG / CPF"><Input value={form.document} onChange={(e) => set("document", e.target.value)} /></Field>
                <Field label="Nº REDS relacionado"><Input value={form.reds} onChange={(e) => set("reds", e.target.value)} placeholder="2026-000000000-001" /></Field>
                <Field label="Endereço" className="sm:col-span-2"><Input value={form.address} onChange={(e) => set("address", e.target.value)} /></Field>
                <Field label="Bairro"><Input value={form.neighborhood} onChange={(e) => set("neighborhood", e.target.value)} /></Field>
                <Field label="Cidade"><Input value={form.city} onChange={(e) => set("city", e.target.value)} /></Field>
                <Field label="Crimes / modus operandi" className="sm:col-span-2"><Textarea rows={2} value={form.crimes} onChange={(e) => set("crimes", e.target.value)} /></Field>
                <Field label="Observações (área de atuação, veículos, comparsas…)" className="sm:col-span-2"><Textarea rows={3} value={form.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
              </div>
            </section>

            {error && <p className="rounded-sm border-l-4 border-status-late bg-red-50 px-3 py-2 text-sm font-semibold text-status-late">{error}</p>}
            <Button variant="primary" size="lg" className="w-full" onClick={submit} disabled={Boolean(sending) || reading}>
              {sending ? <Loader2 className="animate-spin" /> : <Send />}{sending || "Enviar cadastro"}
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
