import {
  prepararLoteRegional,
  type RegionalBatch,
  type RegionalCandidate,
} from "./campaign-regional-plan.ts";

/** Apenas prévia. Não enfileira; a verificação precisa ser repetida no envio. */
export async function prepararPreviaRegional(
  candidates: Omit<RegionalCandidate, "review">[],
  remaining: number,
  verify: (candidate: Omit<RegionalCandidate, "review">) => Promise<string>,
): Promise<{ batches: RegionalBatch[]; held: number }> {
  if (!Array.isArray(candidates) || candidates.length > 50) {
    throw new Error("A prévia aceita até 50 contatos");
  }
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > 50) {
    throw new Error("Cota inválida");
  }
  const reviewed: RegionalCandidate[] = [];
  for (const candidate of candidates) {
    let review: "clear" | "hold" = "hold";
    try {
      if (
        await verify(candidate) === "sem_correspondencia_identificada"
      ) review = "clear";
    } catch { /* Falhas permanecem suspensas. */ }
    reviewed.push({ ...candidate, review });
  }
  const batches = prepararLoteRegional(reviewed, remaining);
  return {
    batches,
    held: candidates.length -
      batches.reduce((sum, batch) => sum + batch.phones.length, 0),
  };
}
