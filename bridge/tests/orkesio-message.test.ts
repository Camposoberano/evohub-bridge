import {
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  interpretOrkesioSend,
  orkesioButtons,
  orkesioList,
  orkesioMedia,
  orkesioText,
} from "../shared/orkesio-message.ts";

Deno.test("Orkesio preserva IDs de botões e o cabeçalho", () => {
  assertEquals(
    orkesioButtons(
      "55",
      "Olá",
      [{ id: "preco", title: "Preço" }],
      "https://example.test/i.jpg",
    ),
    {
      to: "55",
      type: "buttons",
      text: "Olá",
      url: "https://example.test/i.jpg",
      choices: [{ id: "preco", title: "Preço" }],
      options: { async: false },
    },
  );
  assertThrows(() => orkesioButtons("55", "Olá", []));
});
Deno.test("Orkesio converte lista, mídia e texto para o contrato nativo", () => {
  assertEquals(
    orkesioList("55", "Escolha", [{
      title: "Pacotes",
      rows: [{ id: "a", title: "2kg", description: "pequeno" }],
    }], "Ver"),
    {
      to: "55",
      type: "list",
      text: "Escolha",
      button_text: "Ver",
      choices: [{
        id: "a",
        title: "2kg",
        section: "Pacotes",
        description: "pequeno",
      }],
      options: { async: false },
    },
  );
  assertEquals(
    orkesioMedia("55", "https://example.test/f.pdf", "document", {
      filename: "f.pdf",
    }),
    {
      to: "55",
      type: "document",
      url: "https://example.test/f.pdf",
      filename: "f.pdf",
      options: { async: false },
    },
  );
  assertEquals(orkesioText("55", "oi"), {
    to: "55",
    type: "text",
    text: "oi",
    options: { async: false },
  });
});
Deno.test("resposta aceita não é confundida com entrega", () => {
  assertEquals(interpretOrkesioSend({ id: "abc", status: "pending" }), {
    id: "abc",
    status: "pending",
  });
  assertEquals(interpretOrkesioSend({ id: "abc", status: "queued" }), null);
  assertEquals(interpretOrkesioSend({ status: "sent" }), null);
  assertEquals(interpretOrkesioSend({ id: "abc", status: "failed" }), null);
});
