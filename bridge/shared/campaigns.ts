// Estado das campanhas gated (template oficial -> resposta abre janela -> sequência).
// Guardado em JSON no Supabase Storage (volume baixo: ≤500/dia). Sem SQL/DDL.
import { admin } from "./supabase.ts";
import type { Flow } from "./flow.ts";
import type { PaceConfig } from "./campaign-pace.ts";
import type { FollowupConfig } from "./flow-followup.ts";

const BUCKET = "soberano-config";
const FILE = "campaigns.json";

let bucketReady = false;
async function ensureBucket() {
  if (bucketReady) return;
  const { error } = await (admin() as any).storage.createBucket(BUCKET, { public: false });
  if (error && !/exist/i.test(error.message ?? "")) console.warn("createBucket soberano-config:", error.message);
  bucketReady = true;
}

export type Step = { type: string; text?: string; file?: string; waitMin?: number };
export type Campaign = {
  id: string; name: string; template: string; language: string;
  steps: Step[]; delayMin: number; delayMax: number; createdAt: string;
  /**
   * Fluxo conversacional (shared/flow.ts). Quando presente, substitui `steps`: em vez de
   * mandar tudo de uma vez, o motor para na pergunta e a resposta decide o próximo passo.
   *
   * Opcional para não quebrar campanha já criada — sem `flow`, segue o caminho linear
   * antigo. A posição de cada contato fica na tabela `flow_state`, não aqui: este arquivo é
   * lido e regravado inteiro, e duas respostas simultâneas se atropelariam.
   */
  flow?: Flow;
  /**
   * Ritmo do disparo agendado (shared/campaign-pace.ts). Ausente = `PACE_PADRAO`: 50 contatos
   * no primeiro dia, subindo 15 por dia até 200, das 8h às 22h BRT.
   *
   * Só vale para campanha que passa pela fila (`campaign_queue`). `start-fluxo` direto ignora
   * e envia na hora, que é o caminho de teste.
   */
  pace?: Partial<PaceConfig>;
  /** Início da rampa de envio; preserva createdAt como data de criação/auditoria. */
  paceStartAt?: string;
  /** Vídeo da etapa seguinte após esta espera sem resposta (minutos). */
  autoVideoAfterMin?: number;
  /** Travas do reforço por timeout (shared/flow-followup.ts): prazo, teto diário e pausa. */
  followup?: FollowupConfig;
};
export type Target = { campaignId: string; status: "awaiting" | "active" | "done"; step: number; ts: string };
export type CampaignState = { campaigns: Campaign[]; targets: Record<string, Target> };

export async function readCampaigns(): Promise<CampaignState> {
  // deno-lint-ignore no-explicit-any
  const { data } = await (admin() as any).storage.from(BUCKET).download(FILE);
  if (!data) return { campaigns: [], targets: {} };
  try { return JSON.parse(await data.text()); } catch { return { campaigns: [], targets: {} }; }
}

export async function writeCampaigns(state: CampaignState): Promise<void> {
  await ensureBucket();
  const blob = new Blob([JSON.stringify(state)], { type: "application/json" });
  // deno-lint-ignore no-explicit-any
  const { error } = await (admin() as any).storage.from(BUCKET).upload(FILE, blob, { upsert: true, contentType: "application/json" });
  if (error) throw new Error(`writeCampaigns: ${error.message}`);
}

// normaliza número (só dígitos) p/ chave de target
export function numKey(n: string): string {
  return String(n).replace(/\D/g, "");
}
