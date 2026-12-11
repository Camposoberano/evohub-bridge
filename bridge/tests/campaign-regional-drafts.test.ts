import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { listarRascunhosRegionais } from "../shared/campaign-regional-drafts.ts";

Deno.test("lista rascunhos pelo schema público sem tocar na fila", async () => {
  const calls: string[] = [];
  const db = {
    schema: (schema: string) => {
      calls.push(schema);
      return {
        from: (table: string) => {
          calls.push(table);
          return {
            select: (_columns: string) => ({
              order: async (_field: string) => ({
                data: [{ id: "sul-dez", status: "draft" }],
                error: null,
              }),
            }),
          };
        },
      };
    },
  };
  assertEquals(await listarRascunhosRegionais(db as never), [{
    id: "sul-dez",
    status: "draft",
  }]);
  assertEquals(calls, ["public", "campaign_6836_regional_drafts"]);
});

Deno.test("falha de leitura não se transforma em lista vazia", async () => {
  const db = {
    schema: () => ({
      from: () => ({
        select: () => ({
          order: async () => ({
            data: null,
            error: { message: "indisponível" },
          }),
        }),
      }),
    }),
  };
  await assertRejects(
    () => listarRascunhosRegionais(db as never),
    Error,
    "indisponível",
  );
});
