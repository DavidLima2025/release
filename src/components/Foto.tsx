import { useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import type { AppData } from "../hooks/useAppData";
import { makeThumb, wantsThumb } from "../lib/thumbs";

type Photo = { filePath: string; fileSize?: number; mimeType?: string };
/** Endereço que já funcionou nesta sessão: reaproveita a foto pronta em vez de baixar de novo a cada link renovado. */
const ready = new Map<string, string>();

/** Uma imagem: fica invisível até estar inteira e só então aparece, sem pintar de cima para baixo nem piscar. */
function Layer({ id, url, alt, eager, className, onReady, onFail, cors }: { id: string; url: string; alt: string; eager?: boolean; className: string; onReady?: (img: HTMLImageElement) => void; cors?: boolean; onFail?: () => void }) {
  const [src, setSrc] = useState(() => ready.get(id) || url);
  const known = useRef(ready.has(id));
  const [shown, setShown] = useState(known.current);
  const [failed, setFailed] = useState(false);
  // O link muda a cada 20 min; foto que já apareceu não é trocada. Só usa o link novo se ainda não carregou ou se falhou.
  useEffect(() => { if (url && url !== src && (!shown || failed)) { setFailed(false); setSrc(url); } }, [url, shown, failed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!src) return null;
  return (
    <img src={src} alt={alt} draggable={false} loading={eager ? "eager" : "lazy"} crossOrigin={cors ? "anonymous" : undefined}
      onLoad={(e) => {
        const img = e.currentTarget;
        const show = () => { ready.set(id, src); setShown(true); onReady?.(img); };
        img.decode ? img.decode().then(show, show) : show();
      }}
      onError={() => { const last = src === url; ready.delete(id); setShown(false); setFailed(true); if (last) onFail?.(); }}
      className={`absolute inset-0 h-full w-full bg-pm-sand object-cover ${known.current ? "transition-transform" : "transition-[opacity,transform]"} duration-300 ${shown ? "opacity-100" : "opacity-0"} ${className}`} />
  );
}

/**
 * Foto do alvo. O pai define o tamanho e precisa ser `relative overflow-hidden`.
 * `full`: mostra a cópia leve na hora e coloca a original por cima quando ela termina de baixar.
 */
export function Foto({ photo, data, alt = "", full = false, eager = false, className = "" }: { photo: Photo; data: AppData; alt?: string; full?: boolean; eager?: boolean; className?: string }) {
  const path = photo.filePath;
  const light = data.hasThumb(path);
  // A escolha fica fixa enquanto a foto está na tela: a cópia leve criada agora só entra na próxima abertura.
  const [useLight, setUseLight] = useState(light);
  const original = data.getIntelFileUrl(path);
  const create = !useLight && wantsThumb(photo);
  return (
    <>
      <span aria-hidden className="absolute inset-0 grid place-items-center"><UserRound className="h-1/4 max-h-10 w-1/4 max-w-10 text-pm-muted/40" /></span>
      {useLight && <Layer id={`leve:${path}`} url={data.getThumbUrl(path)} alt={full ? "" : alt} eager={eager} className={className} onFail={() => setUseLight(false)} />}
      {(!useLight || full) && <Layer id={path} url={original} alt={alt} eager={eager} className={className} cors={create} onReady={create ? (img) => makeThumb(path, img) : undefined} />}
    </>
  );
}
