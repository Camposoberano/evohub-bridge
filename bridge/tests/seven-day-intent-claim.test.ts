import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  canonicalInboundId,
  claimSevenDayIntent,
} from "../shared/seven-day-intent-claim.ts";

Deno.test("mesmo áudio tem identidade compartilhada entre Uazapi e Meta", () => {
  const raw = "A57A23304F396297CD7DDADB41023FA1";
  const meta =
    "wamid.HBgMNTU0OTk5MTM2OTc1FQIAEhggQTU3QTIzMzA0RjM5NjI5N0NEN0REQURCNDEwMjNGQTEA";
  assertEquals(canonicalInboundId(`5519999715895:${raw}`), raw);
  assertEquals(canonicalInboundId(meta), raw);
  assertEquals(
    canonicalInboundId(
      "wamid.HBgMNTU0OTk4MjU1OTc0FQIAEhggQUMwNjhDNTI5MjU1QTI3MjFGREQ4QjQ2REQ1REIyRkUA",
    ),
    canonicalInboundId("5519999715895:AC068C529255A2721FDD8B46DD5DB2FE"),
  );
  assertEquals(canonicalInboundId("wamid.%%%"), null);
});

Deno.test("a mesma intenção é adquirida uma vez sem impedir outra pergunta", async () => {
  const claims = new Set<string>();
  const db = {
    from: () => ({
      insert: ({ delivery_id }: { delivery_id: string }) => {
        if (claims.has(delivery_id)) {
          return Promise.resolve({
            error: { code: "23505" },
          });
        }
        claims.add(delivery_id);
        return Promise.resolve({ error: null });
      },
    }),
  } as never;
  const id = "A57A23304F396297CD7DDADB41023FA1",
    wamid =
      "wamid.HBgMNTU0OTk5MTM2OTc1FQIAEhggQTU3QTIzMzA0RjM5NjI5N0NEN0REQURCNDEwMjNGQTEA";
  const result = await Promise.all([
    claimSevenDayIntent(db, "channel", 5726, "preco", `5519999715895:${id}`),
    claimSevenDayIntent(db, "channel", 5726, "preco", wamid),
  ]);
  assertEquals(result.filter(Boolean).length, 1);
  assertEquals(
    await claimSevenDayIntent(
      db,
      "channel",
      5726,
      "preco",
      "A591C021842A553EBD805C6EC8159798",
    ),
    true,
  );
});
