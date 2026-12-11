/** Planejamento puro: não altera estado, enfileira contatos ou envia mensagens. */
export type RegionalCandidate = {
  phone: string;
  region: string;
  age: string;
  review: "clear" | "hold";
};
export type RegionalBatch = { region: string; age: string; phones: string[] };
const regions = new Set(["Sul", "Sudeste", "Centro-Oeste", "Nordeste"]);
const ages = new Set([
  "até 15 dias",
  "16 a 30 dias",
  "31 a 90 dias",
  "91 a 120 dias",
  "mais de 120 dias",
]);

/** Uma cota única, combinando as regiões. Colisões por nono dígito bloqueiam ambos. */
export function prepararLoteRegional(
  candidates: RegionalCandidate[],
  remaining: number,
): RegionalBatch[] {
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > 50) {
    throw Error("Cota inválida");
  }
  const key = (p: string) =>
    /^55\d{10,11}$/.test(p) ? p.slice(0, 4) + p.slice(-8) : "";
  const counts = new Map<string, number>();
  for (const c of candidates) {
    const k = key(c.phone);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const selected = candidates.filter((c) =>
    c.review === "clear" && regions.has(c.region) && ages.has(c.age) &&
    key(c.phone) && counts.get(key(c.phone)) === 1
  ).slice(0, remaining);
  const groups = new Map<string, RegionalBatch>();
  for (const c of selected) {
    const groupKey = `${c.region}\u0000${c.age}`;
    const group = groups.get(groupKey) ??
      { region: c.region, age: c.age, phones: [] };
    group.phones.push(c.phone);
    groups.set(groupKey, group);
  }
  return [...groups.values()];
}
