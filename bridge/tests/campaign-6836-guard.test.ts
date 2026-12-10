import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { bloquearCampanhaDireta6836 } from "../shared/campaign-6836-guard.ts";

Deno.test("bloqueia campanha direta pelo canal ou instância 6836", () => {
  assertEquals(
    bloquearCampanhaDireta6836("c48b43ec-83c2-46d8-bb38-d00e2fb9115f"),
    true,
  );
  assertEquals(bloquearCampanhaDireta6836("outro", " 6836 "), true);
  assertEquals(bloquearCampanhaDireta6836("outro", "5895"), false);
});
