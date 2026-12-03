// Lê o rosto na hora em que a foto entra na base (cadastro no card ou aprovação de "Recebidos"),
// para a busca facial nunca ficar com fila. Só roda se o modelo buffalo_l já está guardado neste
// navegador (não baixa 170 MB sem o usuário pedir); senão a foto é lida ao abrir a aba de busca.
// Arquivo leve de propósito: o modelo e o leitor só são carregados quando há o que ler.
export type AutoIndexJob = { photoId: string; authorId: string; blob?: Blob; url?: string; userId?: string | null };

let chain: Promise<void> = Promise.resolve();

export function queueFaceIndex(job: AutoIndexJob) {
  chain = chain.then(async () => {
    try {
      const arc = await import("./arcface");
      if (!(await arc.arcCached())) return;
      const idx = await import("./faceIndex");
      const blob = job.blob || (job.url ? await fetch(job.url).then((r) => (r.ok ? r.blob() : null)) : null);
      if (!blob || !(blob.type || "image/").startsWith("image/")) return;
      await idx.indexBlob(job.photoId, job.authorId, blob, job.userId);
    } catch (e) { console.warn("[busca facial] leitura automática ficou para depois", e); }
  });
  return chain;
}
