import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { extractProviderSendId } from "../shared/uazapi-provider-id.ts";
Deno.test("usa messageid WhatsApp e não o ID interno da Uazapi", () => {
  assertEquals(extractProviderSendId({id:"r-interno",messageid:"WHATSAPP_123",response:{status:"success"}}),"WHATSAPP_123");
  assertEquals(extractProviderSendId({data:{messageid:"WHATSAPP_456"}}),"WHATSAPP_456");
  assertEquals(extractProviderSendId({messages:[{id:"META_789"}]}),"META_789");
  assertEquals(extractProviderSendId({response:{status:"success"}}),null);
});
