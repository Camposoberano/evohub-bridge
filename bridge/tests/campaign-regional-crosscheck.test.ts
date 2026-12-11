import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  avaliarEtiquetas6836,
  avaliarHistorico5895,
} from "../shared/campaign-regional-crosscheck.ts";

const phone = "5585999991111";
const own = {
  phone,
  wa_chatid: phone + "@s.whatsapp.net",
  wa_chatlid: "abc@lid",
};
Deno.test("bloqueia correspondência por nono dígito ou LID mesmo sem data", () => {
  assertEquals(
    avaliarHistorico5895(phone, own, [{ phone: "558599991111" }]),
    "correspondencia_5895",
  );
  assertEquals(
    avaliarHistorico5895(phone, own, [{ wa_chatlid: "abc@lid" }]),
    "correspondencia_5895",
  );
});
Deno.test("não declara segurança quando há conversa sem identidade verificável", () => {
  assertEquals(
    avaliarHistorico5895(phone, own, [{ wa_chatid: "outra@lid" }]),
    "identidade_5895_nao_resolvida",
  );
});
Deno.test("exige identidade da linha de origem coerente", () => {
  assertEquals(
    avaliarHistorico5895(phone, { phone: "5585888882222" }, []),
    "identidade_6836_nao_confirmada",
  );
  assertEquals(
    avaliarHistorico5895(phone, own, []),
    "sem_correspondencia_identificada",
  );
});

Deno.test("protege etiquetas e suspende catálogo ou etiqueta não resolvidos", () => {
  const cat = [{ labelid: "1", name: "Não compra" }, {
    labelid: "2",
    name: "Região Sul",
  }];
  assertEquals(avaliarEtiquetas6836(["1"], cat), "contato_protegido");
  assertEquals(avaliarEtiquetas6836(["origem:1"], cat), "contato_protegido");
  assertEquals(avaliarEtiquetas6836(["2"], cat), "sem_etiqueta_de_protecao");
  assertEquals(avaliarEtiquetas6836(["3"], cat), "etiqueta_desconhecida");
  assertEquals(avaliarEtiquetas6836("inválida", cat), "etiquetas_invalidas");
});
