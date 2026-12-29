import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Download, Loader2, Minus, Plus } from "lucide-react";
import { loadPdfjs } from "../lib/pdf";
import { ouvirVisor, type Pedido } from "../lib/visor";

type Arquivo = { nome: string; blob: Blob; url: string; tipo: "pdf" | "imagem" | "video" | "audio" | "outro" };
async function preparar({ nome, fonte }: Pedido): Promise<Arquivo> {
  let x = await fonte;
  if (typeof x === "string") { const r = await fetch(x); if (!r.ok) throw new Error(`HTTP ${r.status}`); x = await r.blob(); }
  const cabeca = await x.slice(0, 1024).text(); const ext = nome.split(".").pop()?.toLowerCase() || "";
  const pdf = cabeca.includes("%PDF-");
  const tipo = pdf ? "pdf" : /^image\/(?!svg)/.test(x.type) || /^(jpe?g|png|webp|gif|bmp)$/.test(ext) ? "imagem" : x.type.startsWith("video/") ? "video" : x.type.startsWith("audio/") ? "audio" : "outro";
  const blob = pdf && x.type !== "application/pdf" ? new Blob([x], { type: "application/pdf" }) : x;
  return { nome: pdf && ext !== "pdf" ? `${nome}.pdf` : nome, blob, url: URL.createObjectURL(blob), tipo };
}

/** Uma folha: a imagem só é desenhada quando chega perto da tela; o texto fica sempre, para copiar e para o Ctrl+F. */
function Folha({ doc, n, largura, zoom }: { doc: any; n: number; largura: number; zoom: number }) {
  const caixa = useRef<HTMLDivElement>(null); const tela = useRef<HTMLCanvasElement>(null); const texto = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<any>(null); const [perto, setPerto] = useState(n <= 2);
  useEffect(() => { let vivo = true; doc.getPage(n).then((p: any) => vivo && setPage(p)).catch(console.error); return () => { vivo = false; }; }, [doc, n]);
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setPerto(e.isIntersecting), { rootMargin: "1200px 0px" }); if (caixa.current) o.observe(caixa.current);
    return () => o.disconnect();
  }, []);
  const base = page?.getViewport({ scale: 1 }); const escala = base ? (largura / base.width) * zoom : 1; const v = page?.getViewport({ scale: escala });
  const w = v ? v.width : largura * zoom; const h = v ? v.height : w * 1.414;
  useEffect(() => {
    const c = tela.current; if (!page || !c) return;
    if (!perto) { c.width = 0; c.height = 0; return; } // solta a memória das folhas longe: o celular fecha a aba com muitas abertas
    const d = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(16e6 / (w * h))); c.width = Math.floor(w * d); c.height = Math.floor(h * d);
    const t = page.render({ canvas: c, viewport: page.getViewport({ scale: escala * d }) }); t.promise.catch((e: any) => { if (e?.name !== "RenderingCancelledException") console.error(e); });
    return () => t.cancel();
  }, [page, perto, escala, w, h]);
  useEffect(() => {
    const el = texto.current; if (!page || !el) return; let camada: any; let vivo = true; el.replaceChildren();
    loadPdfjs().then((pdfjs) => { if (!vivo) return; camada = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: el, viewport: page.getViewport({ scale: escala }) }); return camada.render(); }).catch((e) => { if (vivo) console.error(e); });
    return () => { vivo = false; camada?.cancel(); };
  }, [page, escala]);
  return <div ref={caixa} data-folha={n} className="relative mx-auto mb-3 bg-white shadow-lg" style={{ width: w, height: h, ["--total-scale-factor" as string]: escala, ["--scale-factor" as string]: escala }}>
    <canvas ref={tela} className="absolute inset-0 h-full w-full" aria-hidden="true" /><div ref={texto} className="textLayer" />
  </div>;
}

function Pdf({ blob, zoom, onPagina, onErro }: { blob: Blob; zoom: number; onPagina: (n: number, t: number) => void; onErro: () => void }) {
  const area = useRef<HTMLDivElement>(null); const [doc, setDoc] = useState<any>(null); const [largura, setLargura] = useState(0);
  const cb = useRef({ onPagina, onErro }); cb.current = { onPagina, onErro };
  useEffect(() => {
    let tarefa: any; let vivo = true;
    (async () => { const pdfjs = await loadPdfjs(); const data = new Uint8Array(await blob.arrayBuffer()); if (!vivo) return; tarefa = pdfjs.getDocument({ data, verbosity: 0, isEvalSupported: false }); const d = await tarefa.promise; if (vivo) { setDoc(d); cb.current.onPagina(1, d.numPages); } })()
      .catch((e) => { if (vivo) { console.error(e); cb.current.onErro(); } });
    return () => { vivo = false; tarefa?.destroy(); };
  }, [blob]);
  useEffect(() => {
    const el = area.current; if (!el) return;
    const medir = () => setLargura(Math.min(el.clientWidth - (el.clientWidth < 640 ? 12 : 48), 900));
    medir(); const o = new ResizeObserver(medir); o.observe(el); return () => o.disconnect();
  }, []);
  // Ao mudar o zoom, continua na mesma altura do documento.
  const antes = useRef(zoom);
  useEffect(() => { const el = area.current; if (el && antes.current !== zoom) { el.scrollTop *= zoom / antes.current; antes.current = zoom; } }, [zoom]);
  const rolar = () => { const el = area.current; if (!el || !doc) return; const meio = el.getBoundingClientRect().top + el.clientHeight / 3; const f = [...el.querySelectorAll<HTMLElement>("[data-folha]")].filter((x) => x.getBoundingClientRect().top <= meio).pop(); onPagina(Number(f?.dataset.folha || 1), doc.numPages); };
  return <div ref={area} onScroll={rolar} tabIndex={0} aria-label="Páginas do documento" className="h-full overflow-auto overscroll-contain px-1.5 pt-3 outline-none sm:px-6">
    {doc && largura > 0 ? Array.from({ length: doc.numPages }, (_, i) => <Folha key={i} doc={doc} n={i + 1} largura={largura} zoom={zoom} />) : <Espera />}
  </div>;
}
const Espera = () => <p role="status" className="grid h-full place-items-center text-sm text-white/80"><span className="flex items-center gap-2"><Loader2 className="h-5 w-5 animate-spin" />Abrindo…</span></p>;

export function Visor({ pedido, onFechar }: { pedido: Pedido; onFechar: () => void }) {
  const [arq, setArq] = useState<Arquivo | null>(null); const [erro, setErro] = useState(false); const [zoom, setZoom] = useState(1); const [pag, setPag] = useState<[number, number]>([1, 0]);
  const voltar = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let vivo = true; let url = "";
    preparar(pedido).then((a) => { if (!vivo) { URL.revokeObjectURL(a.url); return; } url = a.url; setArq(a); }).catch((e) => { console.error(e); if (vivo) setErro(true); });
    return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
  }, [pedido]);
  useEffect(() => {
    const foco = document.activeElement as HTMLElement | null; voltar.current?.focus();
    const rolagem = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = rolagem; foco?.focus?.(); };
  }, []);
  const mais = (d: number) => setZoom((z) => Math.min(3, Math.max(0.5, Math.round((z + d) * 4) / 4)));
  const bt = "pm-tap grid h-10 w-10 shrink-0 place-items-center rounded-sm hover:bg-white/10 disabled:opacity-40";
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={pedido.nome} className="fixed inset-0 z-[95] flex flex-col bg-[#2b2b2b] text-white">
      <div className="flex items-center gap-1 border-b-2 border-pm-gold bg-pm-black px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button ref={voltar} type="button" onClick={onFechar} className="pm-tap inline-flex h-10 shrink-0 items-center gap-1.5 rounded-sm bg-white px-3 text-sm font-bold text-pm-black"><ArrowLeft className="h-4 w-4" />Voltar</button>
        <div className="min-w-0 flex-1 px-2"><p className="truncate text-sm font-bold">{pedido.nome}</p>{pag[1] > 0 && <p className="text-xs text-white/70">Página {pag[0]} de {pag[1]}</p>}</div>
        {(arq?.tipo === "pdf" || arq?.tipo === "imagem") && <>
          <button type="button" aria-label="Diminuir" title="Diminuir" disabled={zoom <= 0.5} onClick={() => mais(-0.25)} className={bt}><Minus className="h-5 w-5" /></button>
          <span className="hidden w-11 text-center text-xs sm:block">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="Aumentar" title="Aumentar" disabled={zoom >= 3} onClick={() => mais(0.25)} className={bt}><Plus className="h-5 w-5" /></button></>}
        {arq && <a href={arq.url} download={arq.nome} aria-label="Baixar" title="Baixar" className={bt}><Download className="h-5 w-5" /></a>}
      </div>
      <div className="min-h-0 flex-1">
        {erro ? <p role="alert" className="grid h-full place-items-center p-6 text-center text-sm">Não foi possível abrir este arquivo.{arq ? " Tente baixar pelo botão do alto." : " Volte e tente de novo."}</p>
          : !arq ? <Espera />
          : arq.tipo === "pdf" ? <Pdf blob={arq.blob} zoom={zoom} onPagina={(n, t) => setPag((p) => (p[0] === n && p[1] === t ? p : [n, t]))} onErro={() => setErro(true)} />
          : arq.tipo === "imagem" ? <div className="flex h-full overflow-auto"><img src={arq.url} alt={arq.nome} onError={() => setErro(true)} className="m-auto object-contain" style={zoom === 1 ? { maxWidth: "100%", maxHeight: "100%" } : { width: `${zoom * 100}%`, maxWidth: "none" }} /></div>
          : arq.tipo === "video" ? <video src={arq.url} controls className="mx-auto h-full max-w-full" />
          : arq.tipo === "audio" ? <div className="grid h-full place-items-center"><audio src={arq.url} controls /></div>
          : <div className="grid h-full place-items-center p-6 text-center text-sm"><p>Este tipo de arquivo não abre aqui.<br /><a href={arq.url} download={arq.nome} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-sm bg-white px-4 font-bold text-pm-black"><Download className="h-4 w-4" />Baixar</a></p></div>}
      </div>
    </div>, document.body);
}

/** Fica sempre montado. Atende abrirNoVisor() e o toque em qualquer link com data-visor="nome do arquivo". */
export function VisorHost() {
  const [pedido, setPedido] = useState<Pedido | null>(null);
  useEffect(() => {
    // O voltar do celular também fecha o arquivo, em vez de sair do site.
    const abrir = (p: Pedido) => { if (!window.history.state?.visor) window.history.pushState({ ...window.history.state, visor: true }, ""); setPedido(p); };
    const solto = ouvirVisor(abrir);
    const clique = (e: MouseEvent) => {
      if (e.button || e.ctrlKey || e.metaKey || e.shiftKey) return; // quem quer outra janela, continua podendo
      const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>("a[data-visor]"); if (!a?.getAttribute("href")) return;
      e.preventDefault(); abrir({ nome: a.dataset.visor || "Arquivo", fonte: a.href });
    };
    const pop = () => setPedido(null);
    document.addEventListener("click", clique); window.addEventListener("popstate", pop);
    return () => { solto(); document.removeEventListener("click", clique); window.removeEventListener("popstate", pop); };
  }, []);
  const fechar = () => { if (window.history.state?.visor) window.history.back(); else setPedido(null); };
  const f = useRef(fechar); f.current = fechar;
  useEffect(() => {
    if (!pedido) return; // antes das outras janelas: o Esc fecha só o arquivo, e a ficha continua aberta
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); f.current(); } };
    window.addEventListener("keydown", tecla, true); return () => window.removeEventListener("keydown", tecla, true);
  }, [pedido]);
  return pedido ? <Visor key={pedido.nome + String(typeof pedido.fonte === "string" ? pedido.fonte : "")} pedido={pedido} onFechar={fechar} /> : null;
}
