import { supabase } from "../supabase";

type Group = "base" | "levantamentos";
const FULL_EVERY = 10 * 60 * 1000;

/**
 * Atualização automática leve: a cada 30 s pergunta ao banco só "mudou alguma coisa?" e recarrega
 * tudo apenas se mudou (ou a cada 10 min, por garantia). Com a aba escondida não pergunta nada;
 * ao voltar para ela, confere na hora. Sem a função no banco, recarrega sempre, como antes.
 */
export function watchData(group: Group, load: () => void) {
  let last = ""; let lastFull = Date.now(); let busy = false;
  const tick = async () => {
    if (document.visibilityState === "hidden" || busy) return;
    busy = true;
    try {
      const { data, error } = await supabase.rpc("data_version");
      const now = !error && data ? String((data as any)[group] ?? "") : "";
      if (now && now === last && Date.now() - lastFull < FULL_EVERY) return;
      last = now; lastFull = Date.now(); // guardado antes de ler: mudança no meio do caminho aparece na próxima
      load();
    } finally { busy = false; }
  };
  const timer = window.setInterval(tick, 30000);
  document.addEventListener("visibilitychange", tick);
  return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
}
