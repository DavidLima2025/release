import { Suspense, lazy, useEffect, useRef, type ComponentType, type ReactNode } from "react";

const KEY = "si6_recarregou";
/**
 * Tela carregada só quando é aberta. Se o arquivo não existe mais (saiu versão nova com o site aberto),
 * recarrega a página uma vez para pegar a versão atual.
 */
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  const run = () => load().then((m) => { try { sessionStorage.removeItem(KEY); } catch { /* sem armazenamento */ } return m; });
  const Page = lazy(() => run().catch((error) => {
    let again = false;
    try { again = !sessionStorage.getItem(KEY); if (again) sessionStorage.setItem(KEY, "1"); } catch { /* sem armazenamento */ }
    if (!again) throw error;
    window.location.reload();
    return new Promise<{ default: T }>(() => undefined);
  }));
  return Object.assign(Page, { preload: () => { load().catch(() => undefined); } });
}

/** Janela que só é baixada quando abre pela primeira vez; depois fica montada (mantém a animação de fechar). */
export function OnDemand({ when, children }: { when: boolean; children: ReactNode }) {
  const used = useRef(false);
  if (when) used.current = true;
  return used.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}

/** Com o site já pronto e o navegador à toa, baixa as telas mais usadas (não em economia de dados). */
export function usePreload(ready: boolean, pages: { preload: () => void }[]) {
  useEffect(() => {
    if (!ready || (navigator as any).connection?.saveData) return undefined;
    const t = window.setTimeout(() => pages.forEach((p) => p.preload()), 2500);
    return () => window.clearTimeout(t);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
}
