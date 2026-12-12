import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { decemberFlowClickKeys, isDecemberPriceOrVideoClick, reserveDecemberFlowClick } from "../shared/december-click-ownership.ts";
Deno.test("clique da campanha só pode ter um dono, inclusive reentrega concorrente", async () => {
 let claimed = false;
 const claim = async () => { if (claimed) return false; claimed = true; return true; };
 const [first, duplicate] = await Promise.all([reserveDecemberFlowClick(false, claim), reserveDecemberFlowClick(false, claim)]);
 assertEquals([first, duplicate], ["owner", "replay"]);
 assertEquals(await reserveDecemberFlowClick(true, () => { throw Error("não deve reservar novamente"); }), "replay");
});
Deno.test("chaves por evento e por canal, sem classificar recusa como preço", () => {
 assertEquals(decemberFlowClickKeys("5895", "msg").owner === decemberFlowClickKeys("6836", "msg").owner, false);
 assertEquals(isDecemberPriceOrVideoClick("menu_preco"), true);
 assertEquals(isDecemberPriceOrVideoClick("dez_2026_video"), true);
 assertEquals(isDecemberPriceOrVideoClick("dez_2026_sair"), false);
});
