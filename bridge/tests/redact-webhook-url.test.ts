import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { redactSecrets } from "../shared/redact.ts";
Deno.test("remove segredo em URL dentro de erro de webhook", () => {
  assertEquals(
    redactSecrets({
      last_error:
        'Post "https://example.test/hook?token=secret-value&v=1": timeout',
      nested: [{ api_key: "other" }],
    }),
    {
      last_error:
        'Post "https://example.test/hook?token=[REDACTED]&v=1": timeout',
      nested: [{ api_key: "[REDACTED]" }],
    },
  );
});
