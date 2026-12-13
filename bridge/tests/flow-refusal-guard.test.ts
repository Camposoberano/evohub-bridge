import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { runFlow } from "../shared/flow-runner.ts";
import type { Flow } from "../shared/flow.ts";
const flow: Flow = { steps: [{ id: "a", kind: "text", text: "a", next: "b" }, { id: "b", kind: "text", text: "b" }] };
Deno.test("uma recusa encerra o fluxo antes da próxima peça", async () => {
 let checks=0;
 const r=await runFlow(flow,{route:null,allowSend:async()=>++checks===1},"5511999999999",null);
 assertEquals(checks,2); assertEquals(r.enviados,0); assertEquals(r.falhas,1); assertEquals(r.position,{stepId:null,done:true});
});
Deno.test("falha ao conferir recusa impede o envio", async () => {
 await assertRejects(()=>runFlow(flow,{route:null,allowSend:()=>Promise.reject(new Error("database unavailable"))},"5511999999999",null), Error, "database unavailable");
});

Deno.test("recusa durante uma sequência bloqueia as próximas peças", async () => {
 const oldFetch=globalThis.fetch, oldUrl=Deno.env.get("EVOLUTION_HUB_URL"); let blocked=false, calls=0;
 Deno.env.set("EVOLUTION_HUB_URL","https://invalid.example");
 globalThis.fetch=async () => { calls++; return new Response(JSON.stringify({messages:[{id:"fake"}]}),{status:200,headers:{"content-type":"application/json"}}); };
 try {
  const r=await runFlow(flow,{route:null,token:"fake",phoneNumberId:"fake",allowSend:async()=>!blocked},"5511999999999",null,Date.now(),async()=>{blocked=true;});
  assertEquals(calls,1); assertEquals(r.enviados,1); assertEquals(r.position,{stepId:null,done:true});
 } finally {globalThis.fetch=oldFetch; if(oldUrl===undefined)Deno.env.delete("EVOLUTION_HUB_URL"); else Deno.env.set("EVOLUTION_HUB_URL",oldUrl);}
});

Deno.test("ID retornado pelo provedor chega ao gravador mesmo em falha de espelhamento", async () => {
  const oldFetch = globalThis.fetch;
  const oldUrl = Deno.env.get("EVOLUTION_HUB_URL");
  Deno.env.set("EVOLUTION_HUB_URL", "https://example.invalid");
  globalThis.fetch = async () => new Response(JSON.stringify({ messages: [{ id: "PROVIDER_ID_123" }] }), { status: 200, headers: { "content-type": "application/json" } });
  const ids: string[] = [];
  try {
    const result = await runFlow({ steps: [{ id: "a", kind: "text", text: "teste" }] }, { route: null, token: "fake", phoneNumberId: "fake" }, "5511999999999", null, Date.now(), async (_step, id) => {
      if (id) ids.push(id);
      throw new Error("espelhamento indisponível");
    });
    assertEquals(result.enviados, 1);
    assertEquals(ids, ["PROVIDER_ID_123"]);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) Deno.env.delete("EVOLUTION_HUB_URL"); else Deno.env.set("EVOLUTION_HUB_URL", oldUrl);
  }
});
