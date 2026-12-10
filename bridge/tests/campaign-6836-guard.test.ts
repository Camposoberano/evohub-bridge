import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  bloquearCampanhaDireta6836,
  bloquearDisparoMassa6836,
} from "../shared/campaign-6836-guard.ts";

Deno.test("bloqueia campanha direta pelo canal ou instância 6836", () => {
  assertEquals(
    bloquearCampanhaDireta6836("c48b43ec-83c2-46d8-bb38-d00e2fb9115f"),
    true,
  );
  assertEquals(bloquearCampanhaDireta6836("outro", " 6836 "), true);
  assertEquals(bloquearCampanhaDireta6836("outro", "5895"), false);
});

Deno.test("bloqueia sender em massa do 6836 sem bloquear atendimento individual", () => {
  assertEquals(bloquearDisparoMassa6836("6836", "campaign"), true);
  assertEquals(bloquearDisparoMassa6836("6836", "campaign_carousel"), true);
  assertEquals(bloquearDisparoMassa6836("6836", "send_text"), false);
  assertEquals(bloquearDisparoMassa6836("5895", "campaign"), false);
});
