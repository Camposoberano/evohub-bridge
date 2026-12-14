import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { nativeBlockDecision } from "../shared/campaign-preflight.ts";
Deno.test("bloqueios por LID impedem envio quando identidade não pode ser conciliada", () => {
  const blocks = new Set([
    "123456789012345@lid",
    "5511987654321@s.whatsapp.net",
  ]);
  assertEquals(nativeBlockDecision(blocks, "5511987654321"), "blocked");
  assertEquals(
    nativeBlockDecision(blocks, "5511999999999", "123456789012345@lid"),
    "blocked",
  );
  assertEquals(nativeBlockDecision(blocks, "5511999999999"), "uncertain");
  assertEquals(
    nativeBlockDecision(blocks, "5511999999999", "234567890123456@lid"),
    "clear",
  );
});
