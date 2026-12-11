/** Envios de campanha no 6836 precisam passar pela fila e pela cota do banco. */
export function bloquearCampanhaDireta6836(
  channelId: string,
  instance?: string,
): boolean {
  return channelId === "c48b43ec-83c2-46d8-bb38-d00e2fb9115f" ||
    (instance ?? "").trim() === "6836";
}

/** Não deixa o sender externo contornar a fila e o teto da linha. */
export function bloquearDisparoMassa6836(
  instance: string | undefined,
  action: string,
): boolean {
  return (instance ?? "").trim() === "6836" &&
    (action === "campaign" || action === "campaign_carousel");
}
