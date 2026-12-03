import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { hybridSendMedia, UncertainDeliveryError } from "../shared/hybrid.ts";
import { handleOutgoing } from "../handlers/chatwoot-webhook.ts";
import { recentOutgoingCandidates } from "../handlers/sync-chatwoot-out.ts";
import { createConversationMessage } from "../shared/chatwoot.ts";
import type { DbClient } from "../shared/supabase.ts";

Deno.test("echo marcado não acessa banco nem envia mídia pelo webhook ou polling", async () => {
  const message = {
    id: 3219,
    message_type: "outgoing",
    content: "",
    attachments: [{ file_type: "video" }],
    content_attributes: { bridge_already_sent: true },
  };
  const db = {
    from: () => {
      throw new Error("não deve consultar ou enviar");
    },
  } as unknown as DbClient;
  await handleOutgoing(db, message);
  assertEquals(recentOutgoingCandidates([message], 0), []);
});

Deno.test("echo com atributos serializados não é reenviado", async () => {
  const message = {
    id: 3220,
    message_type: "outgoing",
    content: "preço",
    content_attributes: '{"evohub_generated":true,"bridge_already_sent":"true"}',
  };
  const db = {
    from: () => { throw new Error("não deve consultar nem enviar"); },
  } as unknown as DbClient;
  await handleOutgoing(db, message);
  assertEquals(recentOutgoingCandidates([message], 0), []);
});

Deno.test("saída importada com source_id do provedor não volta ao WhatsApp", async () => {
  const message = {
    id: 164701,
    message_type: "outgoing",
    content: "Mensagem já enviada pelo aparelho",
    source_id: "5519971596836:A5FD9A63829FB89A0A1C2C834533537E",
    content_attributes: {},
  };
  const db = { from: () => { throw new Error("não deve consultar ou enviar"); } } as unknown as DbClient;
  await handleOutgoing(db, message);
  assertEquals(recentOutgoingCandidates([message], 0), []);
});

Deno.test("registro de mídia leva marcador antes do webhook poder ocorrer", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init) => {
      const form = init?.body as FormData;
      assertEquals(form.get("content_attributes[bridge_already_sent]"), "true");
      return Response.json({ id: 123 });
    };
    await createConversationMessage(3219, {
      content: "",
      messageType: "outgoing",
      alreadySent: true,
      attachments: [{
        bytes: new Uint8Array([1]),
        contentType: "video/mp4",
        filename: "video.mp4",
      }],
    }, { url: "https://example.invalid", token: "test", accountId: "1" });
  } finally {
    globalThis.fetch = original;
  }
});

for (const failure of ["timeout", "http500", "invalid-body"]) {
  Deno.test(`mídia ${failure} tem resultado incerto e não libera fallback`, async () => {
    const original = globalThis.fetch;
    const keys = {
      UAZAPI_URL: "https://provider.invalid",
      SUPABASE_URL: "https://db.invalid",
      SUPABASE_SERVICE_ROLE_KEY: "test",
    };
    const prior = Object.fromEntries(
      Object.keys(keys).map((key) => [key, Deno.env.get(key)]),
    );
    let sends = 0;
    let receiptQueries = 0;
    try {
      for (const [key, value] of Object.entries(keys)) Deno.env.set(key, value);
      globalThis.fetch = async (url) => {
        if (String(url).includes("provider.invalid/send/media")) {
          sends++;
          if (failure === "timeout") {
            throw new DOMException("timeout", "AbortError");
          }
          if (failure === "http500") return Response.json({}, { status: 500 });
          return new Response("invalid", { status: 200 });
        }
        if (String(url).includes("provider.invalid/message/find")) {
          receiptQueries++;
          return Response.json({ messages: [] });
        }
        return Response.json([]);
      };
      await assertRejects(
        () =>
          hybridSendMedia(
            {
              provider: "uazapi",
              instance: "5895",
              token: "test",
              channelId: "test",
            },
            "5511999999999",
            "https://example.invalid/video.mp4",
            "video",
            {},
          ),
        UncertainDeliveryError,
      );
      assertEquals(sends, 1);
      assertEquals(receiptQueries, 1);
    } finally {
      globalThis.fetch = original;
      for (const [key, value] of Object.entries(prior)) {
        value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
      }
    }
  });
}
