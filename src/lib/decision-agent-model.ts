import "server-only";

export type AgentMessage = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_call_id?: string; tool_calls?: AgentToolCall[] };
export type AgentToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type AgentTool = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };
export type AgentModel = { provider: string; model: string; complete: (messages: AgentMessage[], tools: AgentTool[], signal: AbortSignal, maxTokens: number) => Promise<{ message: AgentMessage; tokens?: number }> };
export class AgentStop extends Error { constructor(readonly reason: string) { super(reason); this.name = "AgentStop"; } }

/** Races even a custom/model transport which ignores AbortSignal. */
export async function agentAwait<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new AgentStop("cancelled");
  let stop!: () => void;
  const cancelled = new Promise<never>((_, reject) => { stop = () => reject(new AgentStop("cancelled")); signal.addEventListener("abort", stop, { once: true }); });
  try { return await Promise.race([work, cancelled]); }
  finally { signal.removeEventListener("abort", stop); }
}
export async function readAgentResponse(response: Response, limit: number, signal: AbortSignal): Promise<unknown> {
  if (!response.body) throw new AgentStop("invalid_model_response");
  const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await agentAwait(reader.read(), signal); if (done) break;
      size += value.byteLength; if (size > limit) throw new AgentStop("model_response_budget"); chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) { void reader.cancel().catch(() => undefined); throw error; }
  finally { reader.releaseLock(); }
}

/** URLs/keys are server configuration only; public requests cannot override provider transport. */
export function createAgentChatModel(config: { provider: string; model: string; apiKey: string; url: string }): AgentModel {
  return { provider: config.provider, model: config.model, async complete(messages, tools, signal, maxTokens) {
    const response = await agentAwait(fetch(config.url, { method: "POST", signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({ model: config.model, messages, tools, tool_choice: "auto", parallel_tool_calls: false,
        ...(config.provider === "deepseek" ? { max_tokens: maxTokens, thinking: { type: "disabled" } } : { max_completion_tokens: maxTokens }) }),
    }), signal);
    if (!response.ok) { void response.body?.cancel(); throw new AgentStop(`provider_http_${response.status}`); }
    const data = await readAgentResponse(response, 48 * 1024, signal) as { choices?: Array<{ message?: AgentMessage; finish_reason?: string }>; usage?: { total_tokens?: number } };
    const choice = data?.choices?.[0], message = choice?.message;
    if (!message || message.role !== "assistant" || choice?.finish_reason === "length" || !Array.isArray(message.tool_calls) || !message.tool_calls.length || message.tool_calls.length > 3) throw new AgentStop("invalid_model_response");
    const calls = message.tool_calls;
    if (calls.some(call => typeof call.id !== "string" || call.id.length > 120 || !call.id || call.type !== "function" || typeof call.function?.name !== "string" || typeof call.function.arguments !== "string" || call.function.arguments.length > 8000)) throw new AgentStop("invalid_model_response");
    return { message: { role: "assistant", content: null, tool_calls: calls }, ...(Number.isSafeInteger(data.usage?.total_tokens) && data.usage!.total_tokens! >= 0 ? { tokens: data.usage!.total_tokens } : {}) };
  } };
}

export function configuredAgentModel(): AgentModel | null {
  if (process.env.DEVICE_AGENT_MODE === "rules") return null;
  const preferred = process.env.AI_PROVIDER;
  const provider = preferred === "openai" && process.env.OPENAI_API_KEY ? "openai" : preferred === "deepseek" && process.env.DEEPSEEK_API_KEY ? "deepseek"
    : process.env.OPENAI_API_KEY ? "openai" : process.env.DEEPSEEK_API_KEY ? "deepseek" : null;
  if (!provider) return null;
  return createAgentChatModel({ provider, apiKey: provider === "openai" ? process.env.OPENAI_API_KEY! : process.env.DEEPSEEK_API_KEY!,
    model: provider === "openai" ? process.env.OPENAI_MODEL || "gpt-4.1-mini" : process.env.DEEPSEEK_MODEL || "deepseek-flash",
    url: provider === "openai" ? "https://api.openai.com/v1/chat/completions" : "https://api.deepseek.com/chat/completions" });
}
