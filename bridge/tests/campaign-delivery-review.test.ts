import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { bloqueioPorEntregaNaoConfirmada, contatoComEntregaEmRevisao } from "../shared/campaign-preflight.ts";
import { deriveOutcome } from "../shared/outcome-labels.ts";
Deno.test("etiqueta suspende campanhas sem marcar cliente como não comprador",()=>{
  for(const s of ["Não confio","wa:Não confio","nao-confio","WA:NÃO CONFIO"]){assertEquals(bloqueioPorEntregaNaoConfirmada([s]),true); assertEquals(deriveOutcome([s]),null)}
  assertEquals(bloqueioPorEntregaNaoConfirmada(["não compra"]),false);
  assertEquals(bloqueioPorEntregaNaoConfirmada(null),false);
});

Deno.test("trava de revisão é explícita e não altera status comercial",()=>{
  assertEquals(contatoComEntregaEmRevisao({delivery_review_hold:true}),true);
  assertEquals(contatoComEntregaEmRevisao({delivery_review_hold:false}),false);
  assertEquals(contatoComEntregaEmRevisao({blocked:true}),false);
  assertEquals(contatoComEntregaEmRevisao(null),false);
});

Deno.test("campanha de outro número respeita trava do contato sem chamar provedor", async () => {
  const { validarContatoAntesDaCampanha, entregaEmRevisao } = await import("../shared/campaign-preflight.ts");
  let providerCalled = false;
  const original = globalThis.fetch;
  globalThis.fetch = () => { providerCalled = true; throw new Error("rede não deve ser chamada"); };
  class Q {
    constructor(private table:string) {}
    select() { return this; } eq() { return this; } in() { return this; }
    maybeSingle() { return Promise.resolve({data:null,error:null}); }
    then(resolve:(v:unknown)=>unknown) {
      const data = this.table === "channels" ? [{id:"canal-a"},{id:"canal-b"}]
        : this.table === "contacts" ? [{id:"contato-b",channel_id:"canal-b",attributes:{delivery_review_hold:true}}] : [];
      return Promise.resolve({data,error:null}).then(resolve);
    }
  }
  try {
    const db = {from:(table:string)=>new Q(table)};
    assertEquals(await entregaEmRevisao(db as never, "5585999999999"), true);
    const result = await validarContatoAntesDaCampanha({db:db as never,channelId:"canal-a",channelName:"5895",phone:"5585999999999",route:{instance:"fake",token:"fake"} as never});
    assertEquals(result,{eligible:false,reason:"entrega não confirmada: revisão pendente"});
    assertEquals(providerCalled,false);
  } finally { globalThis.fetch = original; }
});

Deno.test("trava legada em outro número vale mesmo com identidade global", async () => {
  const { entregaEmRevisao } = await import("../shared/campaign-preflight.ts");
  class Q {
    private linked=false;
    constructor(private table:string) {}
    select() { return this; } eq(key:string) { if(key==="customer_id")this.linked=true; return this; } in() { return this; }
    maybeSingle() { return Promise.resolve({data:{id:"cliente-global"},error:null}); }
    then(resolve:(v:unknown)=>unknown) {
      const data = this.table==="channels" ? [{id:"canal-a"},{id:"canal-b"}]
        : this.table==="contacts" && this.linked ? [{id:"atual",attributes:{}}]
        : this.table==="contacts" ? [{id:"legado",attributes:{delivery_review_hold:true}}] : [];
      return Promise.resolve({data,error:null}).then(resolve);
    }
  }
  const db={from:(table:string)=>new Q(table)};
  assertEquals(await entregaEmRevisao(db as never,"5585999999999"),true);
});

Deno.test("trava alcança números com e sem nono dígito", async () => {
  const { entregaEmRevisao } = await import("../shared/campaign-preflight.ts");
  let consultaVariantes:string[]=[];
  class Q {
    constructor(private table:string) {}
    select() { return this; } eq() { return this; }
    in(key:string,values:string[]) { if(key==="external_contact_id")consultaVariantes=values; return this; }
    maybeSingle() { return Promise.resolve({data:null,error:null}); }
    then(resolve:(v:unknown)=>unknown) {
      const data=this.table==="channels" ? [{id:"x"}] : this.table==="contacts" && consultaVariantes.includes("558599999999") ? [{id:"c",attributes:{delivery_review_hold:true}}] : [];
      return Promise.resolve({data,error:null}).then(resolve);
    }
  }
  assertEquals(await entregaEmRevisao({from:(t:string)=>new Q(t)} as never,"5585999999999"),true);
  assertEquals(consultaVariantes.includes("558599999999"),true);
});
