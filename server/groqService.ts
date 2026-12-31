import OpenAI from 'openai';
import {
  fsPatchDoc,
  fsTimestamp,
  sanitizeDocId,
  type ServerConversationMessage,
  type ServerFirestoreContext,
  type ServerTenantAIContext,
} from './firestoreAdmin.ts';
import {
  calculateTenantDeliveryCharge,
  checkTenantProductStock,
  executeVerifiedCreateOrder,
  getTenantProductDetails,
  searchTenantProducts,
  type CreateOrderToolInput,
  type ExecuteCreateOrderResult,
} from './orderService.ts';
import {
  CALCULATE_DELIVERY_CHARGE_TOOL_DESCRIPTION,
  CALCULATE_DELIVERY_CHARGE_TOOL_NAME,
  CALCULATE_DELIVERY_CHARGE_TOOL_PARAMETERS,
  CHECK_PRODUCT_STOCK_TOOL_DESCRIPTION,
  CHECK_PRODUCT_STOCK_TOOL_NAME,
  CHECK_PRODUCT_STOCK_TOOL_PARAMETERS,
  COMPARE_PRODUCTS_TOOL_DESCRIPTION,
  COMPARE_PRODUCTS_TOOL_NAME,
  COMPARE_PRODUCTS_TOOL_PARAMETERS,
  CREATE_ORDER_TOOL_DESCRIPTION,
  CREATE_ORDER_TOOL_NAME,
  CREATE_ORDER_TOOL_PARAMETERS,
  GET_PRODUCT_DETAILS_TOOL_DESCRIPTION,
  GET_PRODUCT_DETAILS_TOOL_NAME,
  GET_PRODUCT_DETAILS_TOOL_PARAMETERS,
  OPT_OUT_CUSTOMER_TOOL_DESCRIPTION,
  OPT_OUT_CUSTOMER_TOOL_NAME,
  OPT_OUT_CUSTOMER_TOOL_PARAMETERS,
  RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_DESCRIPTION,
  RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_NAME,
  RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_PARAMETERS,
  RECORD_OBJECTION_TOOL_DESCRIPTION,
  RECORD_OBJECTION_TOOL_NAME,
  RECORD_OBJECTION_TOOL_PARAMETERS,
  SAVE_LEAD_TOOL_DESCRIPTION,
  SAVE_LEAD_TOOL_NAME,
  SAVE_LEAD_TOOL_PARAMETERS,
  SCHEDULE_FOLLOWUP_TOOL_DESCRIPTION,
  SCHEDULE_FOLLOWUP_TOOL_NAME,
  SCHEDULE_FOLLOWUP_TOOL_PARAMETERS,
  SEARCH_PRODUCTS_TOOL_DESCRIPTION,
  SEARCH_PRODUCTS_TOOL_NAME,
  SEARCH_PRODUCTS_TOOL_PARAMETERS,
  TRANSFER_TO_HUMAN_TOOL_DESCRIPTION,
  TRANSFER_TO_HUMAN_TOOL_NAME,
  TRANSFER_TO_HUMAN_TOOL_PARAMETERS,
  buildCommentSystemInstruction,
  buildConversationHistoryMessages,
  buildSalesAgentSystemInstruction,
  sanitizeCustomerUntrustedText,
  type SalesAgentChannel,
} from './salesPrompt.ts';
import {
  isDeprecatedGroqModel,
  resolveEnvGroqModel,
  type AIProviderSettings,
} from './aiProviderConfig.ts';
import {
  getPlatformCredential,
  getPlatformCredentialDiagnostics,
  normalizePlatformCredentialValue,
} from './platformSecretsVault.ts';
import {
  getSalesAgentControlConfig,
  type SalesAgentControlConfig,
} from './salesControlSettings.ts';
import {
  compareTenantProducts,
  createOrUpdateLead,
  optOutCustomer,
  recommendTenantProductsByBudget,
  recordSalesEvent,
  scheduleFollowUpReminder,
  type FollowUpChannel,
  type LeadSource,
  type LeadStatus,
} from './salesCrmService.ts';
import type { AITokenUsage } from './openaiService.ts';

/**
 * Official Groq API integration via OpenAI-compatible SDK (`https://api.groq.com/openai/v1`).
 * STRICTLY server-side only — resolves GROQ_API_KEY from Admin Encrypted Vault or server env.
 *
 * Adheres to Groq API constraints:
 * - Never sends unsupported OpenAI fields (`logprobs`, `logit_bias`, `top_logprobs`, `messages[].name`).
 * - Controlled exponential backoff + jitter retries on transient 429/5xx/network errors.
 * - Supports full multi-round tool calling (6 verified Agent 1 tools) & SSE token streaming (Agent 2).
 */

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

export interface GroqMessengerReplyResult {
  ok: boolean;
  provider: 'groq';
  replyText: string;
  orderResult: ExecuteCreateOrderResult | null;
  humanTransfer?: { transferred: boolean; reason: string; pauseMinutes: number } | null;
  errorCode: string;
  errorMessage?: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface GroqCommentReplyResult {
  ok: boolean;
  provider: 'groq';
  publicReply: string;
  privateReply: string;
  errorCode: string;
  errorMessage?: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface GroqDashboardReplyResult {
  ok: boolean;
  provider: 'groq';
  reply: string;
  needsHumanTakeover: boolean;
  takeoverReason: string;
  hasOrderDetails: boolean;
  extractedOrder: {
    customerName: string;
    phone: string;
    address: string;
    productName: string;
    quantity: number;
  } | null;
  errorCode: string;
  errorMessage?: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface GroqKnowledgeIngestResult {
  ok: boolean;
  provider: 'groq';
  confirmation: string;
  category: 'returnPolicy' | 'deliveryPolicy' | 'paymentMethods' | 'businessInfo' | 'faq' | 'general';
  extractedValue: string;
  faqQuestion: string;
  faqAnswer: string;
  errorCode: string;
  errorMessage?: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export type GroqChatCreateFn = (
  body: Record<string, unknown>,
  options?: { timeout?: number; maxRetries?: number }
) => Promise<{
  id?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}>;

export function isGroqConfigured(): boolean {
  return Boolean(getPlatformCredential('GROQ_API_KEY'));
}

export function getConfiguredGroqModel(settings?: Partial<AIProviderSettings>): string {
  const fromSettings = (settings?.groqModel || '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
  if (
    fromSettings &&
    /^[a-zA-Z0-9._:/-]{2,100}$/.test(fromSettings) &&
    !isDeprecatedGroqModel(fromSettings)
  ) {
    return fromSettings;
  }
  return resolveEnvGroqModel();
}

export function sanitizeGroqApiKey(raw: string | undefined | null): string {
  return normalizePlatformCredentialValue('GROQ_API_KEY', raw);
}

export function getGroqKeyDiagnostics() {
  return getPlatformCredentialDiagnostics('GROQ_API_KEY');
}

export function isGroqReasoningModel(model: string): boolean {
  return /(?:^|\/)(?:openai\/)?gpt-oss|qwen3|deepseek-r1|reasoning/i.test(model);
}

export function resolveGroqMaxTokens(
  model: string,
  configuredMax?: number | null,
  floor = 1024
): number {
  const num = Number(configuredMax);
  const base = Number.isFinite(num) && num > 0 ? Math.max(floor, Math.round(num)) : floor;
  if (isGroqReasoningModel(model)) {
    return Math.min(4096, Math.max(2048, base));
  }
  return Math.min(4096, base);
}

export function getGroqReasoningParams(model: string): Record<string, unknown> {
  if (/(?:^|\/)gpt-oss-/i.test(model)) {
    return { reasoning_effort: 'low' };
  }
  return {};
}

export function isUnsupportedReasoningEffortError(err: unknown): boolean {
  const status = extractGroqHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err || '');
  return status === 400 && /reasoning_effort|unknown parameter|unrecognized/i.test(msg);
}

export function extractGroqHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err) {
    const n = Number((err as { status?: unknown }).status);
    if (Number.isFinite(n) && n >= 100 && n <= 599) return n;
  }
  return null;
}

export function logGroqError(scope: string, fields: Record<string, unknown>): void {
  const safeFields: Record<string, unknown> = {
    scope,
    ts: new Date().toISOString(),
  };
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === 'string') {
      safeFields[k] = v.replace(/(gsk_|sk-|AIza)[a-zA-Z0-9_-]{6,}/g, '[REDACTED]');
    } else {
      safeFields[k] = v;
    }
  }
  console.error(JSON.stringify(safeFields));
}

export function createGroqClient(settings?: Partial<AIProviderSettings>, apiKeyOverride?: string): OpenAI | null {
  const apiKey = sanitizeGroqApiKey(apiKeyOverride ?? getPlatformCredential('GROQ_API_KEY'));
  if (!apiKey) return null;
  // Pass maxRetries: 0 to the SDK so our explicit controlled retry/backoff wrapper manages retries cleanly.
  return new OpenAI({
    apiKey,
    baseURL: GROQ_BASE_URL,
    timeout: settings?.timeoutMs ?? 20_000,
    maxRetries: 0,
  });
}

export function addUsage(
  acc: AITokenUsage,
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
) {
  const i = Math.max(0, Number(usage?.prompt_tokens) || 0);
  const o = Math.max(0, Number(usage?.completion_tokens) || 0);
  const t = Math.max(i + o, Number(usage?.total_tokens) || 0);
  acc.inputTokens += i;
  acc.outputTokens += o;
  acc.totalTokens += t;
}

export function mapGroqError(err: unknown): string {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (/timeout|timed out|abort|ETIMEDOUT/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_TIMEOUT';
  }
  if (/insufficient_quota|exceeded your current quota|billing/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_QUOTA_EXCEEDED';
  }
  if (status === 401 || status === 403 || /invalid_api_key|incorrect api key|unauthorized/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_AUTH_ERROR';
  }
  if (status === 429 || /rate_limit/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_RATE_LIMIT';
  }
  if (status === 404 || /model_not_found|does not exist|decommissioned|invalid model/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_INVALID_MODEL';
  }
  if (status >= 500 || /unavailable|bad gateway|service unavailable|ECONNRESET|ECONNREFUSED|fetch failed/i.test(`${rawCode} ${msg}`)) {
    return 'GROQ_UNAVAILABLE';
  }
  return 'GROQ_ERROR';
}

export function sanitizeGroqErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  return raw
    .replace(/(gsk_|sk-|AIza)[a-zA-Z0-9_-]{6,}/g, '[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function isTransientGroqError(err: unknown): boolean {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  if (status === 401 || status === 403 || status === 404 || status === 400) return false;
  if (status === 429 || status >= 500) return true;
  const msg = err instanceof Error ? err.message : String(err);
  const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code || '') : '';
  return /rate_limit|timeout|timed out|ECONNRESET|ETIMEDOUT|ECONNREFUSED|unavailable|fetch failed|502|503|504/i.test(
    `${code} ${msg}`
  );
}

export async function callGroqWithBackoff<T>(
  fn: () => Promise<T>,
  options?: { maxRetries?: number; baseDelayMs?: number }
): Promise<T> {
  const maxRetries = Math.min(3, Math.max(0, options?.maxRetries ?? 2));
  const baseDelayMs = Math.max(25, options?.baseDelayMs ?? 300);
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxRetries || !isTransientGroqError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * Math.min(120, baseDelayMs));
      const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}

/**
 * Streams a final Groq Chat Completion response chunk-by-chunk (reused by Agent 2 SSE endpoint).
 * Falls back cleanly on errors without returning fake text.
 */
export async function streamGroqChatCompletion(params: {
  body: Record<string, unknown>;
  settings?: Partial<AIProviderSettings>;
  onDelta: (textChunk: string) => void;
}): Promise<{
  text: string;
  requestId: string;
  usage: AITokenUsage;
  finishReason: string;
  hasToolCalls: boolean;
}> {
  const client = createGroqClient(params.settings);
  if (!client) {
    throw Object.assign(new Error('GROQ_KEY_MISSING'), { code: 'GROQ_KEY_MISSING' });
  }
  const timeout = Math.min(60_000, Math.max(3_000, params.settings?.timeoutMs ?? 20_000));
  const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));

  const openStream = (reqBody: Record<string, unknown>, includeUsage: boolean) =>
    callGroqWithBackoff(
      async () =>
        (await client.chat.completions.create(
          {
            ...reqBody,
            stream: true,
            ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
          } as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
          { timeout, maxRetries: 0 }
        )) as unknown as AsyncIterable<{
          id?: string;
          choices?: Array<{
            finish_reason?: string | null;
            delta?: {
              content?: string | null;
              tool_calls?: Array<unknown>;
            };
          }>;
          usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        }>,
      { maxRetries }
    );

  let effectiveBody: Record<string, unknown> = { ...params.body };
  let includeUsage = true;
  let stream: AsyncIterable<{
    id?: string;
    choices?: Array<{
      finish_reason?: string | null;
      delta?: {
        content?: string | null;
        tool_calls?: Array<unknown>;
      };
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  }>;

  try {
    stream = await openStream(effectiveBody, includeUsage);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = extractGroqHttpStatus(err);
    if (status === 400 && isUnsupportedReasoningEffortError(err) && 'reasoning_effort' in effectiveBody) {
      const { reasoning_effort: _ignored, ...rest } = effectiveBody;
      effectiveBody = rest;
      try {
        stream = await openStream(effectiveBody, includeUsage);
      } catch (err2) {
        const msg2 = err2 instanceof Error ? err2.message : String(err2);
        const status2 = extractGroqHttpStatus(err2);
        if (status2 === 400 && /stream_options|include_usage|unknown|unsupported/i.test(msg2)) {
          includeUsage = false;
          stream = await openStream(effectiveBody, includeUsage);
        } else {
          throw err2;
        }
      }
    } else if (status === 400 && /stream_options|include_usage|unknown|unsupported/i.test(msg)) {
      includeUsage = false;
      stream = await openStream(effectiveBody, includeUsage);
    } else {
      throw err;
    }
  }

  let fullText = '';
  let requestId = '';
  let finishReason = '';
  let hasToolCalls = false;
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  for await (const chunk of stream) {
    if (chunk.id) requestId = String(chunk.id);
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finishReason = String(choice.finish_reason);
    if (Array.isArray(choice?.delta?.tool_calls) && choice.delta.tool_calls.length > 0) {
      hasToolCalls = true;
    }
    const delta = choice?.delta?.content;
    if (typeof delta === 'string' && delta.length > 0) {
      fullText += delta;
      params.onDelta(delta);
    }
    if (chunk.usage) {
      addUsage(usage, chunk.usage);
    }
  }

  return { text: fullText.trim(), requestId, usage, finishReason, hasToolCalls };
}

function parseJsonSafe(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  return JSON.parse(cleaned || '{}') as Record<string, unknown>;
}

function parseJsonArgsSafe(rawArgs: unknown): Record<string, unknown> | null {
  try {
    if (typeof rawArgs === 'string') {
      const parsed = JSON.parse(rawArgs);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    }
    if (rawArgs && typeof rawArgs === 'object') {
      return rawArgs as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function parseCreateOrderArgs(rawArgs: unknown): { ok: true; args: CreateOrderToolInput } | { ok: false } {
  const parsed = parseJsonArgsSafe(rawArgs);
  if (!parsed || !Array.isArray(parsed.items)) return { ok: false };
  const cleanInput: CreateOrderToolInput = {
    customerConfirmed: parsed.customerConfirmed === true,
    customerName: typeof parsed.customerName === 'string' ? parsed.customerName : '',
    customerPhone: typeof parsed.customerPhone === 'string' ? parsed.customerPhone : '',
    customerAddress: typeof parsed.customerAddress === 'string' ? parsed.customerAddress : '',
    deliveryArea: typeof parsed.deliveryArea === 'string' ? parsed.deliveryArea : undefined,
    items: parsed.items
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => ({
        productId: typeof it.productId === 'string' ? it.productId : '',
        quantity: Number(it.quantity),
      })),
    paymentMethod: typeof parsed.paymentMethod === 'string' ? parsed.paymentMethod : undefined,
    customerNote: typeof parsed.customerNote === 'string' ? parsed.customerNote : undefined,
  };
  return { ok: true, args: cleanInput };
}

export async function testGroqConnection(
  apiKeyOverride?: string,
  modelOverride?: string,
  options?: { probeCompletion?: boolean }
): Promise<{
  ok: boolean;
  model: string;
  modelAvailable?: boolean;
  availableModelsCount?: number;
  availableModelsSample?: string[];
  probeLatencyMs?: number;
  errorCode?: string;
  errorMessage?: string;
}> {
  const model = getConfiguredGroqModel(modelOverride ? { groqModel: modelOverride } : undefined);
  const client = createGroqClient({ timeoutMs: 12_000, maxRetries: 0 }, apiKeyOverride);
  if (!client) {
    return {
      ok: false,
      model,
      modelAvailable: false,
      errorCode: 'GROQ_KEY_MISSING',
      errorMessage: 'Groq API Key সেট করা নেই।',
    };
  }
  const startedMs = Date.now();
  try {
    const list = await client.models.list();
    const models = Array.isArray(list?.data) ? list.data : [];
    const modelIds = models
      .map((m) => (m && typeof m.id === 'string' ? m.id.trim() : ''))
      .filter(Boolean);
    const count = modelIds.length;
    const modelAvailable = count === 0 ? true : modelIds.includes(model);
    if (!modelAvailable) {
      const sample = modelIds.slice(0, 12);
      const errorMessage = `Configured model "${model}" is not available for this Groq account tier.${sample.length ? ` Available models include: ${sample.join(', ')}.` : ''}`;
      logGroqError('groq_test_probe', {
        outcome: 'invalid_model',
        errorCode: 'GROQ_INVALID_MODEL',
        model,
        availableModelsCount: count,
        availableModelsSample: sample,
      });
      return {
        ok: false,
        model,
        modelAvailable: false,
        availableModelsCount: count,
        availableModelsSample: sample,
        probeLatencyMs: Date.now() - startedMs,
        errorCode: 'GROQ_INVALID_MODEL',
        errorMessage,
      };
    }

    if (options?.probeCompletion) {
      const probeMaxTokens = isGroqReasoningModel(model) ? 1024 : 256;
      const probeBody: Record<string, unknown> = {
        model,
        messages: [{ role: 'user', content: 'Reply with the single word: OK' }],
        max_tokens: probeMaxTokens,
        temperature: 0,
        stream: false,
        ...getGroqReasoningParams(model),
      };
      let resp: OpenAI.Chat.Completions.ChatCompletion;
      try {
        resp = (await client.chat.completions.create(
          probeBody as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
          { timeout: 12_000, maxRetries: 0 }
        )) as OpenAI.Chat.Completions.ChatCompletion;
      } catch (probeErr) {
        if (isUnsupportedReasoningEffortError(probeErr) && 'reasoning_effort' in probeBody) {
          const { reasoning_effort: _ignored, ...rest } = probeBody;
          resp = (await client.chat.completions.create(
            rest as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
            { timeout: 12_000, maxRetries: 0 }
          )) as OpenAI.Chat.Completions.ChatCompletion;
        } else {
          throw probeErr;
        }
      }
      const reply = String(resp.choices?.[0]?.message?.content || '').trim();
      const finishReason = String(resp.choices?.[0]?.finish_reason || '');
      if (!reply) {
        logGroqError('groq_test_probe', {
          outcome: 'empty_ai_response',
          model,
          finishReason: finishReason || 'unknown',
          maxTokens: probeMaxTokens,
        });
        return {
          ok: false,
          model,
          modelAvailable: true,
          availableModelsCount: count,
          probeLatencyMs: Date.now() - startedMs,
          errorCode: 'EMPTY_AI_RESPONSE',
          errorMessage: `Groq returned empty completion${finishReason ? ` (finish_reason: ${finishReason})` : ''}.`,
        };
      }
    }

    return {
      ok: true,
      model,
      modelAvailable: true,
      availableModelsCount: count,
      probeLatencyMs: Date.now() - startedMs,
    };
  } catch (err) {
    const code = mapGroqError(err);
    const errorMessage = sanitizeGroqErrorMessage(err) || 'Groq সংযোগ ব্যর্থ হয়েছে।';
    logGroqError('groq_test_probe', {
      errorCode: code,
      httpStatus: extractGroqHttpStatus(err),
      model,
      errorMessage,
    });
    return {
      ok: false,
      model,
      probeLatencyMs: Date.now() - startedMs,
      errorCode: code,
      errorMessage,
    };
  }
}

export async function generateGroqMessengerReply(params: {
  firestoreCtx: ServerFirestoreContext;
  tenantContext: ServerTenantAIContext;
  pageId: string;
  conversationId: string;
  history: ServerConversationMessage[];
  latestCustomerText: string;
  channel?: SalesAgentChannel;
  settings?: Partial<AIProviderSettings>;
  salesControlConfigOverride?: SalesAgentControlConfig;
  chatCompletionsCreateOverride?: GroqChatCreateFn;
}): Promise<GroqMessengerReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredGroqModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let lastRequestId = '';

  const salesControl =
    params.salesControlConfigOverride || (await getSalesAgentControlConfig(params.firestoreCtx));

  if (!salesControl.salesAgentEnabled) {
    return {
      ok: false,
      provider: 'groq',
      replyText: '',
      orderResult: null,
      humanTransfer: null,
      errorCode: 'SALES_AGENT_DISABLED',
      errorMessage: 'AI Sales Agent is currently disabled by Super Admin controls.',
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }

  // Ensure reasoning models have sufficient output budget for both reasoning + tool calls / Bengali reply
  const maxTokens = resolveGroqMaxTokens(model, params.settings?.maxOutputTokens, 1024);
  const timeout = Math.min(60_000, Math.max(3_000, params.settings?.timeoutMs ?? 20_000));
  const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));
  const temp =
    typeof params.settings?.temperature === 'number' ? params.settings.temperature : 0.6;

  let callCreate: GroqChatCreateFn;
  if (params.chatCompletionsCreateOverride) {
    callCreate = params.chatCompletionsCreateOverride;
  } else {
    const client = createGroqClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'groq',
        replyText: '',
        orderResult: null,
        humanTransfer: null,
        errorCode: 'GROQ_KEY_MISSING',
        errorMessage: 'Groq API Key সেট করা নেই।',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.chat.completions.create(
        body as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
        opts
      ) as unknown as ReturnType<GroqChatCreateFn>;
  }

  const instructions = buildSalesAgentSystemInstruction(
    params.tenantContext,
    params.history.length > 0,
    params.channel || 'messenger',
    salesControl
  );
  const historyMsgs = buildConversationHistoryMessages(
    params.history,
    params.latestCustomerText
  );

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: instructions },
    ...historyMsgs.map((m) => ({ role: m.role, content: m.content })),
  ];

  const tools = [
    {
      type: 'function',
      function: {
        name: SEARCH_PRODUCTS_TOOL_NAME,
        description: SEARCH_PRODUCTS_TOOL_DESCRIPTION,
        parameters: SEARCH_PRODUCTS_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: GET_PRODUCT_DETAILS_TOOL_NAME,
        description: GET_PRODUCT_DETAILS_TOOL_DESCRIPTION,
        parameters: GET_PRODUCT_DETAILS_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: CHECK_PRODUCT_STOCK_TOOL_NAME,
        description: CHECK_PRODUCT_STOCK_TOOL_DESCRIPTION,
        parameters: CHECK_PRODUCT_STOCK_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: CALCULATE_DELIVERY_CHARGE_TOOL_NAME,
        description: CALCULATE_DELIVERY_CHARGE_TOOL_DESCRIPTION,
        parameters: CALCULATE_DELIVERY_CHARGE_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: CREATE_ORDER_TOOL_NAME,
        description: CREATE_ORDER_TOOL_DESCRIPTION,
        parameters: CREATE_ORDER_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: TRANSFER_TO_HUMAN_TOOL_NAME,
        description: TRANSFER_TO_HUMAN_TOOL_DESCRIPTION,
        parameters: TRANSFER_TO_HUMAN_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: COMPARE_PRODUCTS_TOOL_NAME,
        description: COMPARE_PRODUCTS_TOOL_DESCRIPTION,
        parameters: COMPARE_PRODUCTS_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_NAME,
        description: RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_DESCRIPTION,
        parameters: RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: SAVE_LEAD_TOOL_NAME,
        description: SAVE_LEAD_TOOL_DESCRIPTION,
        parameters: SAVE_LEAD_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: SCHEDULE_FOLLOWUP_TOOL_NAME,
        description: SCHEDULE_FOLLOWUP_TOOL_DESCRIPTION,
        parameters: SCHEDULE_FOLLOWUP_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: RECORD_OBJECTION_TOOL_NAME,
        description: RECORD_OBJECTION_TOOL_DESCRIPTION,
        parameters: RECORD_OBJECTION_TOOL_PARAMETERS,
      },
    },
    {
      type: 'function',
      function: {
        name: OPT_OUT_CUSTOMER_TOOL_NAME,
        description: OPT_OUT_CUSTOMER_TOOL_DESCRIPTION,
        parameters: OPT_OUT_CUSTOMER_TOOL_PARAMETERS,
      },
    },
  ];

  let capturedOrderResult: ExecuteCreateOrderResult | null = null;
  let capturedTransfer: { transferred: boolean; reason: string; pauseMinutes: number } | null = null;

  try {
    await recordSalesEvent(
      params.tenantContext.tenantId,
      { type: 'conversation', conversationId: params.conversationId },
      params.firestoreCtx
    ).catch(() => {});

    for (let round = 0; round < 6; round++) {
      const reqBody: Record<string, unknown> = {
        model,
        messages,
        tools,
        tool_choice: 'auto',
        max_tokens: maxTokens,
        temperature: temp,
        ...getGroqReasoningParams(model),
      };

      const response = await callGroqWithBackoff(
        async () => {
          try {
            return await callCreate(reqBody, { timeout, maxRetries: 0 });
          } catch (err) {
            if (isUnsupportedReasoningEffortError(err) && 'reasoning_effort' in reqBody) {
              const { reasoning_effort: _ignored, ...rest } = reqBody;
              return await callCreate(rest, { timeout, maxRetries: 0 });
            }
            throw err;
          }
        },
        { maxRetries }
      );
      if (response.id) lastRequestId = String(response.id);
      addUsage(usage, response.usage);

      const msg = response.choices?.[0]?.message;
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

      if (toolCalls.length === 0) {
        const replyText = String(msg?.content || '').trim().slice(0, 1900);
        const finishReason = String(response.choices?.[0]?.finish_reason || '');
        if (!replyText) {
          console.error(
            JSON.stringify({
              scope: 'groq_messenger',
              outcome: 'empty_ai_response',
              model,
              round,
              finishReason: finishReason || 'unknown',
              outputTokens: usage.outputTokens,
              maxTokens,
            })
          );
        }
        return {
          ok: Boolean(replyText),
          provider: 'groq',
          replyText,
          orderResult: capturedOrderResult,
          humanTransfer: capturedTransfer,
          errorCode: replyText ? '' : 'EMPTY_AI_RESPONSE',
          errorMessage: replyText
            ? ''
            : `Groq returned an empty reply${finishReason ? ` (finish_reason: ${finishReason})` : ''}.`,
          model,
          requestId: lastRequestId,
          usage,
          latencyMs: Date.now() - startMs,
        };
      }

      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });

      for (const call of toolCalls) {
        const callId = String(call.id || '');
        const fnName = String(call.function?.name || '');
        const rawArgs = parseJsonArgsSafe(call.function?.arguments);
        let toolOutput: Record<string, unknown>;

        if (fnName === SEARCH_PRODUCTS_TOOL_NAME) {
          toolOutput = searchTenantProducts(params.tenantContext.products, {
            query: typeof rawArgs?.query === 'string' ? rawArgs.query : '',
            category: typeof rawArgs?.category === 'string' ? rawArgs.category : undefined,
            limit: typeof rawArgs?.limit === 'number' ? rawArgs.limit : undefined,
          }) as unknown as Record<string, unknown>;
        } else if (fnName === GET_PRODUCT_DETAILS_TOOL_NAME) {
          const detailResult = getTenantProductDetails(
            params.tenantContext.products,
            typeof rawArgs?.productId === 'string' ? rawArgs.productId : ''
          );
          if ((detailResult as { found?: boolean }).found) {
            const pObj = (detailResult as { product?: { productId?: string; productName?: string } }).product;
            if (pObj?.productName) {
              await recordSalesEvent(
                params.tenantContext.tenantId,
                {
                  type: 'product_request',
                  productId: pObj.productId || '',
                  productName: pObj.productName,
                  conversationId: params.conversationId,
                },
                params.firestoreCtx
              ).catch(() => {});
            }
          }
          toolOutput = detailResult as unknown as Record<string, unknown>;
        } else if (fnName === COMPARE_PRODUCTS_TOOL_NAME) {
          const queries = Array.isArray(rawArgs?.queries)
            ? rawArgs.queries.filter((q): q is string => typeof q === 'string')
            : [];
          const cmp = compareTenantProducts(params.tenantContext.products, queries);
          for (const p of cmp.products) {
            await recordSalesEvent(
              params.tenantContext.tenantId,
              {
                type: 'product_request',
                productId: p.productId,
                productName: p.productName,
                conversationId: params.conversationId,
              },
              params.firestoreCtx
            ).catch(() => {});
          }
          toolOutput = cmp as unknown as Record<string, unknown>;
        } else if (fnName === RECOMMEND_PRODUCTS_BY_BUDGET_TOOL_NAME) {
          toolOutput = recommendTenantProductsByBudget(params.tenantContext.products, {
            maxBudget: Number(rawArgs?.maxBudget) || 0,
            minBudget: typeof rawArgs?.minBudget === 'number' ? rawArgs.minBudget : undefined,
            category: typeof rawArgs?.category === 'string' ? rawArgs.category : undefined,
            keyword: typeof rawArgs?.keyword === 'string' ? rawArgs.keyword : undefined,
            limit: typeof rawArgs?.limit === 'number' ? rawArgs.limit : undefined,
          }) as unknown as Record<string, unknown>;
        } else if (fnName === SAVE_LEAD_TOOL_NAME) {
          const leadRes = await createOrUpdateLead(
            params.tenantContext.tenantId,
            {
              consentGiven: rawArgs?.consentGiven === true,
              customerName: typeof rawArgs?.customerName === 'string' ? rawArgs.customerName : '',
              phone: typeof rawArgs?.phone === 'string' ? rawArgs.phone : '',
              email: typeof rawArgs?.email === 'string' ? rawArgs.email : '',
              interestedProducts: Array.isArray(rawArgs?.interestedProducts)
                ? rawArgs.interestedProducts.filter((x): x is string => typeof x === 'string')
                : [],
              budget: typeof rawArgs?.budget === 'number' ? rawArgs.budget : null,
              requirements: typeof rawArgs?.requirements === 'string' ? rawArgs.requirements : '',
              conversationSummary:
                typeof rawArgs?.conversationSummary === 'string' ? rawArgs.conversationSummary : '',
              status: typeof rawArgs?.status === 'string' ? (rawArgs.status as LeadStatus) : undefined,
              objectionTags: Array.isArray(rawArgs?.objectionTags)
                ? rawArgs.objectionTags.filter((x): x is string => typeof x === 'string')
                : [],
              source: (params.channel || 'messenger') as LeadSource,
              conversationId: params.conversationId,
            },
            { ctx: params.firestoreCtx }
          );
          toolOutput = leadRes as unknown as Record<string, unknown>;
        } else if (fnName === SCHEDULE_FOLLOWUP_TOOL_NAME) {
          const fuRes = await scheduleFollowUpReminder(
            params.tenantContext.tenantId,
            {
              leadId: typeof rawArgs?.leadId === 'string' ? rawArgs.leadId : '',
              conversationId: params.conversationId,
              channel: typeof rawArgs?.channel === 'string' ? (rawArgs.channel as FollowUpChannel) : undefined,
              delayMinutes: typeof rawArgs?.delayMinutes === 'number' ? rawArgs.delayMinutes : undefined,
              messageTemplate:
                typeof rawArgs?.messageTemplate === 'string' ? rawArgs.messageTemplate : undefined,
              language:
                rawArgs?.language === 'en' || rawArgs?.language === 'banglish' || rawArgs?.language === 'bn'
                  ? rawArgs.language
                  : 'bn',
            },
            params.firestoreCtx
          );
          toolOutput = fuRes as unknown as Record<string, unknown>;
        } else if (fnName === RECORD_OBJECTION_TOOL_NAME) {
          const objType =
            typeof rawArgs?.objectionType === 'string' ? rawArgs.objectionType : 'other';
          const ev = await recordSalesEvent(
            params.tenantContext.tenantId,
            {
              type: 'objection',
              objectionType: objType,
              note: typeof rawArgs?.note === 'string' ? rawArgs.note : '',
              productName: typeof rawArgs?.productName === 'string' ? rawArgs.productName : '',
              conversationId: params.conversationId,
            },
            params.firestoreCtx
          );
          toolOutput = { ok: true, recorded: true, eventId: ev.eventId, objectionType: ev.objectionType };
        } else if (fnName === OPT_OUT_CUSTOMER_TOOL_NAME) {
          const optRes = await optOutCustomer(
            params.tenantContext.tenantId,
            {
              conversationId: params.conversationId,
              reason: typeof rawArgs?.reason === 'string' ? rawArgs.reason : 'customer_requested_opt_out',
            },
            params.firestoreCtx
          );
          toolOutput = optRes as unknown as Record<string, unknown>;
        } else if (fnName === CHECK_PRODUCT_STOCK_TOOL_NAME) {
          toolOutput = checkTenantProductStock(params.tenantContext.products, {
            productId: typeof rawArgs?.productId === 'string' ? rawArgs.productId : '',
            requestedQty: typeof rawArgs?.requestedQty === 'number' ? rawArgs.requestedQty : 1,
          }) as unknown as Record<string, unknown>;
        } else if (fnName === CALCULATE_DELIVERY_CHARGE_TOOL_NAME) {
          const items = Array.isArray(rawArgs?.items)
            ? rawArgs.items
                .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
                .map((it) => ({
                  productId: typeof it.productId === 'string' ? it.productId : '',
                  quantity: Number(it.quantity),
                }))
            : [];
          toolOutput = calculateTenantDeliveryCharge(
            params.tenantContext.products,
            params.tenantContext.delivery,
            {
              items,
              deliveryArea: typeof rawArgs?.deliveryArea === 'string' ? rawArgs.deliveryArea : undefined,
              address: typeof rawArgs?.address === 'string' ? rawArgs.address : undefined,
            }
          ) as unknown as Record<string, unknown>;
        } else if (fnName === CREATE_ORDER_TOOL_NAME) {
          const parsed = parseCreateOrderArgs(call.function?.arguments);
          if (!parsed.ok) {
            toolOutput = {
              ok: false,
              errorCode: 'GROQ_INVALID_TOOL_ARGS',
              errorMessage: 'Invalid order arguments provided by model.',
            };
          } else {
            const execResult = await executeVerifiedCreateOrder(params.firestoreCtx, {
              tenantId: params.tenantContext.tenantId,
              pageId: params.pageId,
              conversationId: params.conversationId,
              tenantProducts: params.tenantContext.products,
              deliverySettings: params.tenantContext.delivery,
              input: parsed.args,
            });
            if (execResult.ok) {
              capturedOrderResult = execResult;
            }
            toolOutput = execResult as unknown as Record<string, unknown>;
          }
        } else if (fnName === TRANSFER_TO_HUMAN_TOOL_NAME) {
          const reason =
            typeof rawArgs?.reason === 'string' && rawArgs.reason.trim()
              ? rawArgs.reason.trim().slice(0, 200)
              : 'Customer requested human representative';
          const pauseMinutes = salesControl.humanHandoffSettings.pauseMinutes || 30;
          const pauseMs = pauseMinutes * 60 * 1000;
          const nowIso = new Date().toISOString();
          const takeoverUntilIso = new Date(Date.now() + pauseMs).toISOString();
          const tid = sanitizeDocId(params.tenantContext.tenantId);
          const cid = sanitizeDocId(params.conversationId);

          if (params.firestoreCtx?.projectId && params.firestoreCtx?.bearerToken) {
            await fsPatchDoc(
              params.firestoreCtx,
              `tenants/${tid}/conversations/${cid}`,
              {
                aiEnabled: false,
                pauseReason: 'human_takeover',
                humanTakeoverUntil: takeoverUntilIso,
                handoverReason: reason,
                updatedAt: fsTimestamp(nowIso),
              },
              ['aiEnabled', 'pauseReason', 'humanTakeoverUntil', 'handoverReason', 'updatedAt']
            ).catch(() => {});
          }

          await recordSalesEvent(
            params.tenantContext.tenantId,
            { type: 'human_handoff', conversationId: params.conversationId, note: reason },
            params.firestoreCtx
          ).catch(() => {});

          capturedTransfer = { transferred: true, reason, pauseMinutes };
          toolOutput = {
            ok: true,
            transferred: true,
            pauseMinutes,
            humanTakeoverUntil: takeoverUntilIso,
            reason,
            message: `Conversation AI paused for ${pauseMinutes} minutes and escalated to human team.`,
          };
        } else {
          toolOutput = { ok: false, errorCode: 'UNKNOWN_TOOL' };
        }

        messages.push({
          role: 'tool',
          tool_call_id: callId,
          content: JSON.stringify(toolOutput),
        });
      }
    }

    return {
      ok: false,
      provider: 'groq',
      replyText: '',
      orderResult: capturedOrderResult,
      humanTransfer: capturedTransfer,
      errorCode: 'GROQ_MAX_TOOL_ROUNDS',
      errorMessage: 'Groq tool calling exceeded maximum 6 rounds.',
      model,
      requestId: lastRequestId,
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const errorCode = mapGroqError(err);
    const errorMessage = sanitizeGroqErrorMessage(err);
    logGroqError('groq_messenger', {
      errorCode,
      httpStatus: extractGroqHttpStatus(err),
      model,
      errorMessage,
      latencyMs: Date.now() - startMs,
    });
    return {
      ok: false,
      provider: 'groq',
      replyText: '',
      orderResult: null,
      humanTransfer: capturedTransfer,
      errorCode,
      errorMessage,
      model,
      requestId: lastRequestId,
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function generateGroqCommentReply(params: {
  tenantContext: ServerTenantAIContext;
  commentText: string;
  customerName?: string;
  matchedKeyword?: string;
  settings?: Partial<AIProviderSettings>;
  chatCompletionsCreateOverride?: GroqChatCreateFn;
}): Promise<GroqCommentReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredGroqModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: GroqChatCreateFn;
  if (params.chatCompletionsCreateOverride) {
    callCreate = params.chatCompletionsCreateOverride;
  } else {
    const client = createGroqClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'groq',
        publicReply: '',
        privateReply: '',
        errorCode: 'GROQ_KEY_MISSING',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.chat.completions.create(
        body as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
        opts
      ) as unknown as ReturnType<GroqChatCreateFn>;
  }

  const instructions = buildCommentSystemInstruction(params.tenantContext);
  const safeName = sanitizeCustomerUntrustedText(params.customerName || 'Customer', 80) || 'Customer';
  const safeComment = sanitizeCustomerUntrustedText(params.commentText, 800);
  const userPrompt = [
    `Commenter Name: ${safeName}`,
    params.matchedKeyword ? `Matched Keyword: ${sanitizeCustomerUntrustedText(params.matchedKeyword, 60)}` : '',
    `Facebook Comment: "${safeComment}"`,
    'Return JSON with exact keys: {"publicReply": "...", "privateReply": "..."}.',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));
    const maxTokens = resolveGroqMaxTokens(model, params.settings?.maxOutputTokens, 800);
    const reqBody: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: userPrompt },
      ],
      max_tokens: maxTokens,
      temperature: typeof params.settings?.temperature === 'number' ? params.settings.temperature : 0.5,
      response_format: { type: 'json_object' },
      ...getGroqReasoningParams(model),
    };
    const response = await callGroqWithBackoff(
      async () => {
        try {
          return await callCreate(reqBody, {
            timeout: params.settings?.timeoutMs ?? 20_000,
            maxRetries: 0,
          });
        } catch (err) {
          if (isUnsupportedReasoningEffortError(err) && 'reasoning_effort' in reqBody) {
            const { reasoning_effort: _ignored, ...rest } = reqBody;
            return await callCreate(rest, {
              timeout: params.settings?.timeoutMs ?? 20_000,
              maxRetries: 0,
            });
          }
          throw err;
        }
      },
      { maxRetries }
    );

    addUsage(usage, response.usage);
    const raw = String(response.choices?.[0]?.message?.content || '').trim();
    const parsed = parseJsonSafe(raw);
    const publicReply = typeof parsed.publicReply === 'string' ? parsed.publicReply.trim().slice(0, 220) : '';
    const privateReply = typeof parsed.privateReply === 'string' ? parsed.privateReply.trim().slice(0, 700) : '';
    if (!publicReply && !privateReply) {
      logGroqError('groq_comment', {
        outcome: 'empty_ai_response',
        model,
        finishReason: String(response.choices?.[0]?.finish_reason || 'unknown'),
        maxTokens,
      });
      return {
        ok: false,
        provider: 'groq',
        publicReply: '',
        privateReply: '',
        errorCode: 'EMPTY_AI_RESPONSE',
        errorMessage: 'Groq returned empty comment reply.',
        model,
        requestId: String(response.id || ''),
        usage,
        latencyMs: Date.now() - startMs,
      };
    }

    return {
      ok: true,
      provider: 'groq',
      publicReply,
      privateReply,
      errorCode: '',
      model,
      requestId: String(response.id || ''),
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const errorCode = mapGroqError(err);
    const errorMessage = sanitizeGroqErrorMessage(err);
    logGroqError('groq_comment', {
      errorCode,
      httpStatus: extractGroqHttpStatus(err),
      model,
      errorMessage,
      latencyMs: Date.now() - startMs,
    });
    return {
      ok: false,
      provider: 'groq',
      publicReply: '',
      privateReply: '',
      errorCode,
      errorMessage,
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function generateGroqDashboardReply(params: {
  instructions: string;
  input: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  settings?: Partial<AIProviderSettings>;
  chatCompletionsCreateOverride?: GroqChatCreateFn;
}): Promise<GroqDashboardReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredGroqModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: GroqChatCreateFn;
  if (params.chatCompletionsCreateOverride) {
    callCreate = params.chatCompletionsCreateOverride;
  } else {
    const client = createGroqClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'groq',
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'GROQ_KEY_MISSING',
        errorMessage: 'Groq API Key সেট করা নেই।',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.chat.completions.create(
        body as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
        opts
      ) as unknown as ReturnType<GroqChatCreateFn>;
  }

  const systemWithJsonHint = `${params.instructions}\n\nIMPORTANT: Output ONLY valid JSON with keys: {"reply": string, "needsHumanTakeover": boolean, "takeoverReason": string, "hasOrderDetails": boolean, "extractedOrder": null | {"customerName": string, "phone": string, "address": string, "productName": string, "quantity": number}}.`;

  const conversationMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemWithJsonHint },
  ];
  if (Array.isArray(params.messages) && params.messages.length > 0) {
    for (const m of params.messages.slice(-14)) {
      const content = sanitizeCustomerUntrustedText(m.content, 1500);
      if (!content) continue;
      conversationMessages.push({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content,
      });
    }
  } else {
    conversationMessages.push({ role: 'user', content: params.input });
  }

  try {
    const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));
    const maxTokens = resolveGroqMaxTokens(model, params.settings?.maxOutputTokens, 1024);
    const reqBody: Record<string, unknown> = {
      model,
      messages: conversationMessages,
      max_tokens: maxTokens,
      temperature: typeof params.settings?.temperature === 'number' ? params.settings.temperature : 0.6,
      response_format: { type: 'json_object' },
      ...getGroqReasoningParams(model),
    };
    const response = await callGroqWithBackoff(
      async () => {
        try {
          return await callCreate(reqBody, {
            timeout: params.settings?.timeoutMs ?? 20_000,
            maxRetries: 0,
          });
        } catch (err) {
          if (isUnsupportedReasoningEffortError(err) && 'reasoning_effort' in reqBody) {
            const { reasoning_effort: _ignored, ...rest } = reqBody;
            return await callCreate(rest, {
              timeout: params.settings?.timeoutMs ?? 20_000,
              maxRetries: 0,
            });
          }
          throw err;
        }
      },
      { maxRetries }
    );

    addUsage(usage, response.usage);
    const raw = String(response.choices?.[0]?.message?.content || '').trim();
    const parsed = parseJsonSafe(raw);
    const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
    if (!reply) {
      logGroqError('groq_dashboard', {
        outcome: 'empty_ai_response',
        model,
        finishReason: String(response.choices?.[0]?.finish_reason || 'unknown'),
        maxTokens,
      });
      return {
        ok: false,
        provider: 'groq',
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'EMPTY_AI_RESPONSE',
        errorMessage: 'Groq returned empty dashboard test reply.',
        model,
        requestId: String(response.id || ''),
        usage,
        latencyMs: Date.now() - startMs,
      };
    }

    const hasOrderDetails = Boolean(parsed.hasOrderDetails);
    const rawOrder =
      hasOrderDetails && parsed.extractedOrder && typeof parsed.extractedOrder === 'object'
        ? (parsed.extractedOrder as Record<string, unknown>)
        : null;

    return {
      ok: true,
      provider: 'groq',
      reply,
      needsHumanTakeover: Boolean(parsed.needsHumanTakeover),
      takeoverReason: typeof parsed.takeoverReason === 'string' ? parsed.takeoverReason : '',
      hasOrderDetails,
      extractedOrder: rawOrder
        ? {
            customerName: typeof rawOrder.customerName === 'string' ? rawOrder.customerName : '',
            phone: typeof rawOrder.phone === 'string' ? rawOrder.phone : '',
            address: typeof rawOrder.address === 'string' ? rawOrder.address : '',
            productName: typeof rawOrder.productName === 'string' ? rawOrder.productName : '',
            quantity: Number(rawOrder.quantity) || 1,
          }
        : null,
      errorCode: '',
      model,
      requestId: String(response.id || ''),
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const errorCode = mapGroqError(err);
    const errorMessage = sanitizeGroqErrorMessage(err);
    logGroqError('groq_dashboard', {
      errorCode,
      httpStatus: extractGroqHttpStatus(err),
      model,
      errorMessage,
      latencyMs: Date.now() - startMs,
    });
    return {
      ok: false,
      provider: 'groq',
      reply: '',
      needsHumanTakeover: false,
      takeoverReason: '',
      hasOrderDetails: false,
      extractedOrder: null,
      errorCode,
      errorMessage,
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function ingestGroqKnowledge(params: {
  businessName: string;
  instruction: string;
  settings?: Partial<AIProviderSettings>;
  chatCompletionsCreateOverride?: GroqChatCreateFn;
}): Promise<GroqKnowledgeIngestResult> {
  const startMs = Date.now();
  const model = getConfiguredGroqModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: GroqChatCreateFn;
  if (params.chatCompletionsCreateOverride) {
    callCreate = params.chatCompletionsCreateOverride;
  } else {
    const client = createGroqClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'groq',
        confirmation: '',
        category: 'general',
        extractedValue: params.instruction,
        faqQuestion: '',
        faqAnswer: '',
        errorCode: 'GROQ_KEY_MISSING',
        errorMessage: 'Groq API Key সেট করা নেই।',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.chat.completions.create(
        body as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
        opts
      ) as unknown as ReturnType<GroqChatCreateFn>;
  }

  try {
    const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));
    const maxTokens = resolveGroqMaxTokens(model, params.settings?.maxOutputTokens, 1200);
    const reqBody: Record<string, unknown> = {
      model,
      messages: [
        {
          role: 'system',
          content:
            'You are the AI Setup Trainer for SalesPilot AI (a Bangladeshi F-commerce SaaS). ' +
            'Analyze the merchant training note and classify which Knowledge Base section it belongs to: ' +
            '"returnPolicy", "deliveryPolicy", "paymentMethods", "businessInfo", "faq", or "general". ' +
            'Write a clear, warm confirmation in natural Bengali explaining what was saved and how the AI will use it with customers. ' +
            'If category is "faq", generate a crisp faqQuestion and faqAnswer in Bengali. ' +
            'Output ONLY valid JSON: {"confirmation": string, "category": string, "extractedValue": string, "faqQuestion": string, "faqAnswer": string}.',
        },
        {
          role: 'user',
          content: `Business: ${sanitizeCustomerUntrustedText(params.businessName, 160)}\nMerchant training note:\n${sanitizeCustomerUntrustedText(params.instruction, 1500)}`,
        },
      ],
      max_tokens: maxTokens,
      temperature: 0.3,
      response_format: { type: 'json_object' },
      ...getGroqReasoningParams(model),
    };
    const response = await callGroqWithBackoff(
      async () => {
        try {
          return await callCreate(reqBody, {
            timeout: params.settings?.timeoutMs ?? 20_000,
            maxRetries: 0,
          });
        } catch (err) {
          if (isUnsupportedReasoningEffortError(err) && 'reasoning_effort' in reqBody) {
            const { reasoning_effort: _ignored, ...rest } = reqBody;
            return await callCreate(rest, {
              timeout: params.settings?.timeoutMs ?? 20_000,
              maxRetries: 0,
            });
          }
          throw err;
        }
      },
      { maxRetries }
    );

    addUsage(usage, response.usage);
    const raw = String(response.choices?.[0]?.message?.content || '').trim();
    const parsed = parseJsonSafe(raw);
    const cat =
      parsed.category === 'returnPolicy' ||
      parsed.category === 'deliveryPolicy' ||
      parsed.category === 'paymentMethods' ||
      parsed.category === 'businessInfo' ||
      parsed.category === 'faq'
        ? parsed.category
        : 'general';

    return {
      ok: true,
      provider: 'groq',
      confirmation: typeof parsed.confirmation === 'string' ? parsed.confirmation : '',
      category: cat,
      extractedValue:
        typeof parsed.extractedValue === 'string' ? parsed.extractedValue : params.instruction,
      faqQuestion: typeof parsed.faqQuestion === 'string' ? parsed.faqQuestion : '',
      faqAnswer: typeof parsed.faqAnswer === 'string' ? parsed.faqAnswer : '',
      errorCode: '',
      model,
      requestId: String(response.id || ''),
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    return {
      ok: false,
      provider: 'groq',
      confirmation: '',
      category: 'general',
      extractedValue: params.instruction,
      faqQuestion: '',
      faqAnswer: '',
      errorCode: mapGroqError(err),
      errorMessage: sanitizeGroqErrorMessage(err),
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}
