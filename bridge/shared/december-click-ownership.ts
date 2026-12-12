/** Ownership keys isolate one provider click from the legacy intent route. */
export function decemberFlowClickKeys(channel: string, message: string): { owner: string; completed: string } {
  return { owner: `uazapi-flow-click-${channel}-${message}`, completed: `uazapi-flow-complete-${channel}-${message}` };
}
export function isDecemberPriceOrVideoClick(id: string): boolean {
  return ["menu_preco", "menu_depoimento", "dez_2026_preco", "dez_2026_video"].includes(id);
}
/** Choose whether this event owns the campaign action or must be ignored as a replay. */
export async function reserveDecemberFlowClick(
  wasOwned: boolean,
  claim: () => Promise<boolean>,
): Promise<"owner" | "replay"> {
  if (wasOwned) return "replay";
  return await claim() ? "owner" : "replay";
}
