// flow-followup — regras puras do reforço enviado por tempo de espera (`onTimeout`).
//
// O reforço é disparo ativo, então segue as mesmas travas da abertura: janela, prazo e teto.
// Nada de banco ou rede aqui; quem consulta e envia é `pumpFlowTimeouts`.
import { dentroDaJanela, PACE_PADRAO, type PaceConfig } from "./campaign-pace.ts";
import { type Flow, type FlowStep, matchOption, respostaPorTitulo } from "./flow.ts";

/** Atraso máximo depois do vencimento. Passou disso, o reforço não sai mais. */
export const ATRASO_MAXIMO_MIN = 48 * 60;

/** Prefixo dos botões da campanha de dezembro; o clique pertence só ao fluxo. */
export const BOTAO_CAMPANHA_DEZEMBRO = "dez_2026_";

export type FollowupConfig = {
  /** Instante UTC após o qual nenhum reforço sai. */
  endAt: string;
  /** Reforços por dia (BRT) nesta campanha. */
  dailyCap: number;
  /** `false` pausa os reforços sem mexer na fila. */
  ativo?: boolean;
};

export type AlvoDeEspera = { stepId: string; minMin: number; maxMin: number };

/** Steps que têm timeout, para o banco trazer só quem pode mesmo vencer. */
export function alvosDeEspera(campaigns: { flow?: Flow }[]): AlvoDeEspera[] {
  const alvos = new Map<string, AlvoDeEspera>();
  for (const camp of campaigns) {
    for (const step of camp.flow?.steps ?? []) {
      if (!step.timeoutMin || !step.onTimeout) continue;
      const atual = alvos.get(step.id);
      alvos.set(step.id, {
        stepId: step.id,
        minMin: Math.min(atual?.minMin ?? step.timeoutMin, step.timeoutMin),
        maxMin: Math.max(atual?.maxMin ?? step.timeoutMin, step.timeoutMin),
      });
    }
  }
  return [...alvos.values()];
}

export function esperaVelhaDemais(
  step: FlowStep,
  waitingSince: string | null | undefined,
  now: number,
): boolean {
  const desde = Date.parse(String(waitingSince ?? ""));
  if (!Number.isFinite(desde)) return true;
  return now - desde > ((step.timeoutMin ?? 0) + ATRASO_MAXIMO_MIN) * 60_000;
}

export function reforcoLiberado(input: {
  followup: FollowupConfig;
  pace?: Partial<PaceConfig>;
  enviadosHoje: number;
  now: number;
}): boolean {
  const { followup, now } = input;
  if (followup.ativo === false) return false;
  const fim = Date.parse(followup.endAt);
  if (!Number.isFinite(fim) || now >= fim) return false;
  // `pace.endAt` encerra só as aberturas; o reforço tem prazo próprio.
  const cfg: PaceConfig = { ...PACE_PADRAO, ...(input.pace ?? {}), endAt: undefined };
  return dentroDaJanela(cfg, now) && input.enviadosHoje < followup.dailyCap;
}

/** Campanha temporária de teste criada por `ops/ensaio-dezembro.ts`. */
export const CAMPANHA_ENSAIO_ID = "ensaio-dezembro-5895";

/**
 * Número da casa não aciona automação (evita laço entre linhas nossas). Única exceção: ele está
 * parado numa pergunta do ensaio, que só existe enquanto o teste está armado.
 */
export function esperaDeEnsaio(
  estado: { campaign_id?: string | null; step_id?: string | null } | null,
): boolean {
  return estado?.campaign_id === CAMPANHA_ENSAIO_ID && Boolean(estado.step_id);
}

/** O toque (id ou só o título) é um botão da campanha de dezembro no passo em que o lead espera? */
export function ehBotaoDeDezembro(
  step: FlowStep | null | undefined,
  reply: string | null,
  text?: string | null,
): boolean {
  if (!step) return false;
  const opcao = matchOption(step, respostaPorTitulo(step, reply, text));
  return opcao?.startsWith(BOTAO_CAMPANHA_DEZEMBRO) ?? false;
}
