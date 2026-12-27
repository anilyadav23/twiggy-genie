import { z } from "zod";

const count = z.int().nonnegative();
const counters = z.object({
  total_input_tokens: count,
  total_output_tokens: count,
  total_thought_tokens: count.default(0),
  total_tool_use_tokens: count.default(0),
  total_cached_tokens: count.default(0),
});

export type Rates = { input: number; output: number };
export function ratesFromEnv(): Rates | undefined {
  const input = process.env.EVAL_INPUT_USD_PER_MILLION;
  const output = process.env.EVAL_OUTPUT_USD_PER_MILLION;
  if (!input && !output) return;
  const rate = z.coerce.number().positive();
  return { input: rate.parse(input), output: rate.parse(output) };
}

// One process, one ephemeral server, one scenario at a time. Never infer zero cost from missing usage.
export function meter(rates?: Rates) {
  let modelCalls = 0,
    providerRetries = 0,
    inputTokens = 0,
    outputTokens = 0,
    thoughtTokens = 0,
    unknownUsage = 0,
    cachedTokens = 0;
  return {
    retry() {
      providerRetries++;
    },
    record(value: unknown) {
      modelCalls++;
      const parsed = counters.safeParse(value);
      if (!parsed.success) {
        unknownUsage++;
        return;
      }
      const data = parsed.data;
      inputTokens += data.total_input_tokens + data.total_tool_use_tokens;
      outputTokens += data.total_output_tokens;
      thoughtTokens += data.total_thought_tokens;
      cachedTokens += data.total_cached_tokens;
    },
    read() {
      const modelCostUsd =
        modelCalls === 0
          ? 0
          : !rates || unknownUsage || cachedTokens
            ? null
            : (inputTokens * rates.input +
                (outputTokens + thoughtTokens) * rates.output) /
              1e6;
      return {
        modelCalls,
        providerRetries,
        inputTokens,
        outputTokens,
        thoughtTokens,
        cachedTokens,
        unknownUsage,
        modelCostUsd,
      };
    },
  };
}
export type Usage = ReturnType<ReturnType<typeof meter>["read"]>;
