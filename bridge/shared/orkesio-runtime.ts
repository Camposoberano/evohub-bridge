import { optionalEnv } from "./env.ts";
import { OrkesioReadClient } from "./orkesio-read.ts";

// Ativação explícita; ausência de configuração conserva o caminho já implantado.
export function orkesioNativeEnabled(instance: string): boolean {
  return optionalEnv("ORKESIO_NATIVE_SENDS") === "true" &&
    ["5895", "6836"].includes(instance);
}

export async function orkesioClientForInstance(
  name: string,
  token: string,
): Promise<OrkesioReadClient> {
  const base = optionalEnv("ORKESIO_URL") ?? optionalEnv("UAZAPI_URL");
  if (!base) throw new Error("URL Orkesio ausente");
  const adminToken = optionalEnv("ORKESIO_ADMIN_TOKEN") ??
    optionalEnv("UAZAPI_ADMIN_TOKEN");
  if (!adminToken) throw new Error("Token administrador Orkesio ausente");
  const parsed = new URL(base);
  if (
    parsed.protocol !== "https:" || parsed.username || parsed.password ||
    parsed.search || parsed.hash
  ) throw new Error("URL Orkesio inválida");
  const response = await fetch(`${base.replace(/\/+$/, "")}/inbox/all`, {
    headers: { admintoken: adminToken },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("Catálogo de inboxes indisponível");
  const root = await response.json() as Record<string, unknown>;
  if (!Array.isArray(root?.inboxes)) {
    throw new Error("Catálogo de inboxes indisponível");
  }
  const matches = root.inboxes.filter((value: unknown) =>
    value && typeof value === "object" &&
    (value as Record<string, unknown>).name === name
  ) as Record<string, unknown>[];
  if (
    matches.length !== 1 || typeof matches[0].id !== "string" ||
    !matches[0].id || matches[0].status !== "connected"
  ) {
    throw new Error("Inbox ausente, ambígua ou desconectada");
  }
  if (matches[0].token !== token) {
    throw new Error("Token da inbox não corresponde ao canal");
  }
  return new OrkesioReadClient(base, token, matches[0].id);
}
