import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { uazapiButtonFields } from "../shared/uazapi-button-fields.ts";

Deno.test("reads visible title and ID from a UAZAPI template reply", () => {
  assertEquals(uazapiButtonFields({ buttonOrListid: "Ver oferta", content: { selectedDisplayText: "Ver oferta", selectedID: "Ver oferta" } }), { id: "Ver oferta", title: "Ver oferta" });
  assertEquals(uazapiButtonFields({ content: { selectedID: "id", selectedDisplayText: "Escolha" } }), { id: "id", title: "Escolha" });
  assertEquals(uazapiButtonFields({ content: {} }), { id: null, title: null });
});
