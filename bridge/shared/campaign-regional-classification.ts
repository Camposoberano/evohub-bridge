const ddds: Record<string, string> = {};
for (const [region, codes] of Object.entries({ Sul: "41 42 43 44 45 46 47 48 49 51 53 54 55", Sudeste: "11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38", "Centro-Oeste": "61 62 64 65 66 67", Nordeste: "71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 98 99" })) {
  for (const code of codes.split(" ")) ddds[code] = region;
}
export function validarClassificacaoRegional(phone: string, timestamp: unknown, region: string, age: string, now: number): boolean {
  if (!/^55\d{10,11}$/.test(phone) || ddds[phone.slice(2, 4)] !== region) return false;
  let t = Number(timestamp);
  if (t > 1e12) t /= 1000;
  if (!Number.isFinite(t) || t <= 0 || t * 1000 > now) return false;
  const days = (now - t * 1000) / 86400000;
  const actual = days <= 15 ? "até 15 dias" : days <= 30 ? "16 a 30 dias" : days <= 90 ? "31 a 90 dias" : days <= 120 ? "91 a 120 dias" : "mais de 120 dias";
  return actual === age;
}
