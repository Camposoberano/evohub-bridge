import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { prepararPreviaRegional } from "../shared/campaign-regional-preview.ts";
const candidate = (n: number) => ({
  phone: `55859${String(n).padStart(8, "0")}`,
  region: "Sul",
  age: "31 a 90 dias",
});
Deno.test("prévia só inclui contatos verificados e respeita a cota", async () => {
  const result = await prepararPreviaRegional(
    [candidate(1), candidate(2), candidate(3)],
    1,
    async (candidate) =>
      candidate.phone.endsWith("2")
        ? "correspondencia_5895"
        : "sem_correspondencia_identificada",
  );
  assertEquals(result.batches[0].phones, [candidate(1).phone]);
  assertEquals(result.held, 2);
});
Deno.test("erro de consulta não libera o contato", async () => {
  const result = await prepararPreviaRegional(
    [candidate(1)],
    50,
    () => Promise.reject(new Error("falha")),
  );
  assertEquals(result, { batches: [], held: 1 });
  await assertRejects(() =>
    prepararPreviaRegional([candidate(1)], 51, async () => "")
  );
});
