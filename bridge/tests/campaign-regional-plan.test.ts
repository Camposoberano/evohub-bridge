import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  prepararLoteRegional,
  type RegionalCandidate,
} from "../shared/campaign-regional-plan.ts";
Deno.test("limita o total entre regiões e preserva faixa", () => {
  const c: RegionalCandidate[] = Array.from(
    { length: 55 },
    (_, i) => ({
      phone: `55859${String(i).padStart(8, "0")}`,
      region: i % 2 ? "Sul" : "Nordeste",
      age: "31 a 90 dias",
      review: "clear",
    }),
  );
  const batches = prepararLoteRegional(c, 50);
  assertEquals(batches.reduce((sum, b) => sum + b.phones.length, 0), 50);
  assertEquals(batches.length, 2);
});
Deno.test("não seleciona ambiguidades, protegidos ou cota inválida", () => {
  const c: RegionalCandidate[] = [
    {
      phone: "558599991111",
      region: "Sul",
      age: "31 a 90 dias",
      review: "clear",
    },
    {
      phone: "5585999991111",
      region: "Sul",
      age: "31 a 90 dias",
      review: "clear",
    },
    {
      phone: "5585999992222",
      region: "Sul",
      age: "31 a 90 dias",
      review: "hold",
    },
  ];
  assertEquals(prepararLoteRegional(c, 50), []);
  assertThrows(() => prepararLoteRegional(c, 51), Error, "Cota inválida");
});
