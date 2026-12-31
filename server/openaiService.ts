import OpenAI from 'openai';
import type {
  ServerConversationMessage,
  ServerFirestoreContext,
  ServerTenantAIContext,
} from './firestoreAdmin.ts';
import {
  executeVerifiedCreateOrder,
  type CreateOrderToolInput,
  type ExecuteCreateOrderResult,
} from './orderService.ts';
import {
  CREATE_ORDER_TOOL_DESCRIPTION,
  CREATE_ORDER_TOOL_NAME,
  CREATE_ORDER_TOOL_PARAMETERS,
  buildCommentSystemInstruction,
  buildConversationHistoryMessages,
  buildSalesAgentSystemInstruction,
  sanitizeCustomerUntrustedText,
} from './salesPrompt.ts';
import {
  resolveEnvOpenAIModel,
  type AIProviderSettings,
} from './aiProviderConfig.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';

/**
 * Official OpenAI Node.js SDK integration using the modern **Responses API** (`client.responses.create`).
 * STRICTLY server-side only — never expose OPENAI_API_KEY to the browser.
 * Never uses the deprecated Assistants API.
 */

export interface AITokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface OpenAIMessengerReplyResult {
  ok: boolean;
  provider: 'openai';
  replyText: string;
  orderResult: ExecuteCreateOrderResult | null;
  errorCode: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface OpenAICommentReplyResult {
  ok: boolean;
  provider: 'openai';
  publicReply: string;
  privateReply: string;
  errorCode: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface OpenAIDashboardReplyResult {
  ok: boolean;
  provider: 'openai';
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
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export interface OpenAIKnowledgeIngestResult {
  ok: boolean;
  provider: 'openai';
  confirmation: string;
  category: 'returnPolicy' | 'deliveryPolicy' | 'paymentMethods' | 'businessInfo' | 'faq' | 'general';
  extractedValue: string;
  faqQuestion: string;
  faqAnswer: string;
  errorCode: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

export type ResponsesCreateFn = (
  body: Record<string, unknown>,
  options?: { timeout?: number; maxRetries?: number }
) => Promise<{
  id?: string;
  output_text?: string;
  output?: Array<Record<string, unknown>>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
}>;

export function isOpenAIConfigured(): boolean {
  return Boolean(getPlatformCredential('OPENAI_API_KEY'));
}

export function getConfiguredOpenAIModel(settings?: Partial<AIProviderSettings>): string {
  const fromSettings = (settings?.openaiModel || '').trim();
  if (fromSettings && /^[a-zA-Z0-9._:/-]{2,100}$/.test(fromSettings)) return fromSettings;
  return resolveEnvOpenAIModel();
}

function modelSupportsTemperature(model: string): boolean {
  // Reasoning model families reject explicit temperature on Responses API
  return !/^(o1|o3|o4|gpt-5)/i.test(model.trim());
}

function createDefaultClient(settings?: Partial<AIProviderSettings>): OpenAI | null {
  const apiKey = getPlatformCredential('OPENAI_API_KEY');
  if (!apiKey) return null;
  return new OpenAI({
    apiKey,
    timeout: settings?.timeoutMs ?? 20_000,
    maxRetries: settings?.maxRetries ?? 2,
  });
}

export async function testOpenAIConnection(modelOverride?: string): Promise<{
  ok: boolean;
  model: string;
  availableModelsCount?: number;
  errorCode?: string;
  errorMessage?: string;
}> {
  const model = getConfiguredOpenAIModel(modelOverride ? { openaiModel: modelOverride } : undefined);
  const client = createDefaultClient({ timeoutMs: 12_000, maxRetries: 0 });
  if (!client) {
    return {
      ok: false,
      model,
      errorCode: 'OPENAI_KEY_MISSING',
      errorMessage: 'OpenAI API Key কনফিগার করা নেই।',
    };
  }
  try {
    const list = await client.models.list();
    const count = Array.isArray(list?.data) ? list.data.length : 0;
    return { ok: true, model, availableModelsCount: count };
  } catch (err) {
    const mapped = mapOpenAIError(err);
    return {
      ok: false,
      model,
      errorCode: mapped.code,
      errorMessage: err instanceof Error ? err.message.slice(0, 180) : 'OpenAI সংযোগ ব্যর্থ হয়েছে।',
    };
  }
}

function addUsage(acc: AITokenUsage, usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number }) {
  const i = Math.max(0, Number(usage?.input_tokens) || 0);
  const o = Math.max(0, Number(usage?.output_tokens) || 0);
  const t = Math.max(i + o, Number(usage?.total_tokens) || 0);
  acc.inputTokens += i;
  acc.outputTokens += o;
  acc.totalTokens += t;
}

function mapOpenAIError(err: unknown): { code: string; retryable: boolean } {
  const status =
    err && typeof err === 'object' && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;
  const rawCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err);

  if (/timeout|timed out|abort/i.test(msg) || /timeout/i.test(rawCode)) {
    return { code: 'OPENAI_TIMEOUT', retryable: true };
  }
  if (/insufficient_quota|billing_hard_limit_reached|exceeded your current quota/i.test(`${rawCode} ${msg}`)) {
    return { code: 'OPENAI_QUOTA_EXCEEDED', retryable: false };
  }
  if (status === 401 || status === 403 || /invalid_api_key|incorrect api key/i.test(`${rawCode} ${msg}`)) {
    return { code: 'OPENAI_AUTH_ERROR', retryable: false };
  }
  if (status === 429 || /rate_limit/i.test(`${rawCode} ${msg}`)) {
    return { code: 'OPENAI_RATE_LIMIT', retryable: true };
  }
  if (status === 404 || /model_not_found|does not exist|invalid model/i.test(`${rawCode} ${msg}`)) {
    return { code: 'OPENAI_INVALID_MODEL', retryable: false };
  }
  if (status >= 500 || /unavailable|bad gateway|service unavailable/i.test(msg)) {
    return { code: 'OPENAI_UNAVAILABLE', retryable: true };
  }
  return { code: 'OPENAI_ERROR', retryable: false };
}

function parseCreateOrderArgs(rawArgs: unknown): { ok: true; args: CreateOrderToolInput } | { ok: false } {
  try {
    const parsed =
      typeof rawArgs === 'string'
        ? (JSON.parse(rawArgs) as Record<string, unknown>)
        : rawArgs && typeof rawArgs === 'object'
        ? (rawArgs as Record<string, unknown>)
        : null;
    if (!parsed || !Array.isArray(parsed.items)) return { ok: false };
    // Never forward any price/total fields even if a model attempts to inject them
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
  } catch {
    return { ok: false };
  }
}

export async function generateOpenAIMessengerReply(params: {
  firestoreCtx: ServerFirestoreContext;
  tenantContext: ServerTenantAIContext;
  pageId: string;
  conversationId: string;
  history: ServerConversationMessage[];
  latestCustomerText: string;
  settings?: Partial<AIProviderSettings>;
  responsesCreateOverride?: ResponsesCreateFn;
}): Promise<OpenAIMessengerReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredOpenAIModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let lastRequestId = '';

  const maxOutputTokens = Math.min(4096, Math.max(64, params.settings?.maxOutputTokens ?? 600));
  const timeout = Math.min(60_000, Math.max(3_000, params.settings?.timeoutMs ?? 20_000));
  const maxRetries = Math.min(3, Math.max(0, params.settings?.maxRetries ?? 2));
  const temp =
    modelSupportsTemperature(model) && typeof params.settings?.temperature === 'number'
      ? params.settings.temperature
      : undefined;

  let callCreate: ResponsesCreateFn;
  if (params.responsesCreateOverride) {
    callCreate = params.responsesCreateOverride;
  } else {
    const client = createDefaultClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'openai',
        replyText: '',
        orderResult: null,
        errorCode: 'OPENAI_KEY_MISSING',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.responses.create(
        body as unknown as Parameters<OpenAI['responses']['create']>[0],
        opts
      ) as unknown as ReturnType<ResponsesCreateFn>;
  }

  const instructions = buildSalesAgentSystemInstruction(
    params.tenantContext,
    params.history.length > 0
  );
  const input: Array<Record<string, unknown>> = buildConversationHistoryMessages(
    params.history,
    params.latestCustomerText
  );

  const tools = [
    {
      type: 'function',
      name: CREATE_ORDER_TOOL_NAME,
      description: CREATE_ORDER_TOOL_DESCRIPTION,
      parameters: CREATE_ORDER_TOOL_PARAMETERS,
      strict: false,
    },
  ];

  let capturedOrderResult: ExecuteCreateOrderResult | null = null;

  try {
    for (let round = 0; round < 3; round++) {
      const reqBody: Record<string, unknown> = {
        model,
        instructions,
        input,
        tools,
        max_output_tokens: maxOutputTokens,
        store: false,
      };
      if (temp !== undefined) {
        reqBody.temperature = temp;
      }

      const response = await callCreate(reqBody, { timeout, maxRetries });
      if (response.id) lastRequestId = String(response.id);
      addUsage(usage, response.usage);

      const outputItems = Array.isArray(response.output) ? response.output : [];
      const functionCalls = outputItems.filter((item) => item?.type === 'function_call');

      if (functionCalls.length === 0) {
        const replyText = String(response.output_text || '').trim().slice(0, 1900);
        return {
          ok: Boolean(replyText),
          provider: 'openai',
          replyText,
          orderResult: capturedOrderResult,
          errorCode: replyText ? '' : 'EMPTY_AI_RESPONSE',
          model,
          requestId: lastRequestId,
          usage,
          latencyMs: Date.now() - startMs,
        };
      }

      // Preserve model output items verbatim before appending tool results (per Responses API spec)
      input.push(...outputItems);

      for (const call of functionCalls) {
        const callId = String(call.call_id || call.id || '');
        const fnName = String(call.name || '');
        let toolOutput: Record<string, unknown>;

        if (fnName === CREATE_ORDER_TOOL_NAME) {
          const parsed = parseCreateOrderArgs(call.arguments);
          if (!parsed.ok) {
            toolOutput = {
              ok: false,
              errorCode: 'OPENAI_INVALID_TOOL_ARGS',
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
        } else {
          toolOutput = { ok: false, errorCode: 'UNKNOWN_TOOL' };
        }

        input.push({
          type: 'function_call_output',
          call_id: callId,
          output: JSON.stringify(toolOutput),
        });
      }
    }

    return {
      ok: false,
      provider: 'openai',
      replyText: '',
      orderResult: capturedOrderResult,
      errorCode: 'OPENAI_MAX_TOOL_ROUNDS',
      model,
      requestId: lastRequestId,
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const mapped = mapOpenAIError(err);
    return {
      ok: false,
      provider: 'openai',
      replyText: '',
      orderResult: capturedOrderResult,
      errorCode: mapped.code,
      model,
      requestId: lastRequestId,
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function generateOpenAICommentReply(params: {
  tenantContext: ServerTenantAIContext;
  commentText: string;
  customerName?: string;
  matchedKeyword?: string;
  settings?: Partial<AIProviderSettings>;
  responsesCreateOverride?: ResponsesCreateFn;
}): Promise<OpenAICommentReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredOpenAIModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: ResponsesCreateFn;
  if (params.responsesCreateOverride) {
    callCreate = params.responsesCreateOverride;
  } else {
    const client = createDefaultClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'openai',
        publicReply: '',
        privateReply: '',
        errorCode: 'OPENAI_KEY_MISSING',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.responses.create(
        body as unknown as Parameters<OpenAI['responses']['create']>[0],
        opts
      ) as unknown as ReturnType<ResponsesCreateFn>;
  }

  const instructions = buildCommentSystemInstruction(params.tenantContext);
  const userContent = [
    params.customerName ? `Commenter Name: ${sanitizeCustomerUntrustedText(params.customerName, 80)}` : '',
    params.matchedKeyword ? `Matched Keyword: ${sanitizeCustomerUntrustedText(params.matchedKeyword, 60)}` : '',
    `Comment text: ${sanitizeCustomerUntrustedText(params.commentText, 600)}`,
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const reqBody: Record<string, unknown> = {
      model,
      instructions,
      input: userContent,
      max_output_tokens: Math.min(1024, Math.max(128, params.settings?.maxOutputTokens ?? 500)),
      store: false,
      text: {
        format: {
          type: 'json_schema',
          name: 'comment_reply_payload',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              publicReply: { type: 'string' },
              privateReply: { type: 'string' },
            },
            required: ['publicReply', 'privateReply'],
            additionalProperties: false,
          },
        },
      },
    };
    if (modelSupportsTemperature(model) && typeof params.settings?.temperature === 'number') {
      reqBody.temperature = params.settings.temperature;
    }

    const response = await callCreate(reqBody, {
      timeout: params.settings?.timeoutMs ?? 20_000,
      maxRetries: params.settings?.maxRetries ?? 2,
    });
    addUsage(usage, response.usage);
    const rawText = String(response.output_text || '').trim();
    if (!rawText) {
      return {
        ok: false,
        provider: 'openai',
        publicReply: '',
        privateReply: '',
        errorCode: 'EMPTY_AI_RESPONSE',
        model,
        requestId: String(response.id || ''),
        usage,
        latencyMs: Date.now() - startMs,
      };
    }

    let publicReply = '';
    let privateReply = '';
    try {
      const parsed = JSON.parse(rawText) as { publicReply?: unknown; privateReply?: unknown };
      publicReply = typeof parsed.publicReply === 'string' ? parsed.publicReply.trim().slice(0, 400) : '';
      privateReply = typeof parsed.privateReply === 'string' ? parsed.privateReply.trim().slice(0, 1200) : '';
    } catch {
      publicReply = 'ধন্যবাদ! আপনার ইনবক্সে বিস্তারিত পাঠানো হয়েছে।';
      privateReply = rawText.slice(0, 1000);
    }

    return {
      ok: Boolean(publicReply || privateReply),
      provider: 'openai',
      publicReply,
      privateReply,
      errorCode: '',
      model,
      requestId: String(response.id || ''),
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const mapped = mapOpenAIError(err);
    return {
      ok: false,
      provider: 'openai',
      publicReply: '',
      privateReply: '',
      errorCode: mapped.code,
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function generateOpenAIDashboardReply(params: {
  instructions: string;
  input: string;
  settings?: Partial<AIProviderSettings>;
  responsesCreateOverride?: ResponsesCreateFn;
}): Promise<OpenAIDashboardReplyResult> {
  const startMs = Date.now();
  const model = getConfiguredOpenAIModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: ResponsesCreateFn;
  if (params.responsesCreateOverride) {
    callCreate = params.responsesCreateOverride;
  } else {
    const client = createDefaultClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'openai',
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'OPENAI_KEY_MISSING',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.responses.create(
        body as unknown as Parameters<OpenAI['responses']['create']>[0],
        opts
      ) as unknown as ReturnType<ResponsesCreateFn>;
  }

  try {
    const reqBody: Record<string, unknown> = {
      model,
      instructions: params.instructions,
      input: params.input,
      max_output_tokens: Math.min(2048, Math.max(128, params.settings?.maxOutputTokens ?? 700)),
      store: false,
      text: {
        format: {
          type: 'json_schema',
          name: 'dashboard_sales_reply',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              needsHumanTakeover: { type: 'boolean' },
              takeoverReason: { type: 'string' },
              hasOrderDetails: { type: 'boolean' },
              extractedOrder: {
                anyOf: [
                  {
                    type: 'object',
                    properties: {
                      customerName: { type: 'string' },
                      phone: { type: 'string' },
                      address: { type: 'string' },
                      productName: { type: 'string' },
                      quantity: { type: 'number' },
                    },
                    required: ['customerName', 'phone', 'address', 'productName', 'quantity'],
                    additionalProperties: false,
                  },
                  { type: 'null' },
                ],
              },
            },
            required: ['reply', 'needsHumanTakeover', 'takeoverReason', 'hasOrderDetails', 'extractedOrder'],
            additionalProperties: false,
          },
        },
      },
    };
    if (modelSupportsTemperature(model) && typeof params.settings?.temperature === 'number') {
      reqBody.temperature = params.settings.temperature;
    }

    const response = await callCreate(reqBody, {
      timeout: params.settings?.timeoutMs ?? 20_000,
      maxRetries: params.settings?.maxRetries ?? 2,
    });
    addUsage(usage, response.usage);
    const raw = String(response.output_text || '').trim();
    if (!raw) {
      return {
        ok: false,
        provider: 'openai',
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'EMPTY_AI_RESPONSE',
        model,
        requestId: String(response.id || ''),
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      ok: true,
      provider: 'openai',
      reply: typeof parsed.reply === 'string' ? parsed.reply : '',
      needsHumanTakeover: Boolean(parsed.needsHumanTakeover),
      takeoverReason: typeof parsed.takeoverReason === 'string' ? parsed.takeoverReason : '',
      hasOrderDetails: Boolean(parsed.hasOrderDetails),
      extractedOrder:
        parsed.hasOrderDetails && parsed.extractedOrder && typeof parsed.extractedOrder === 'object'
          ? (parsed.extractedOrder as OpenAIDashboardReplyResult['extractedOrder'])
          : null,
      errorCode: '',
      model,
      requestId: String(response.id || ''),
      usage,
      latencyMs: Date.now() - startMs,
    };
  } catch (err) {
    const mapped = mapOpenAIError(err);
    return {
      ok: false,
      provider: 'openai',
      reply: '',
      needsHumanTakeover: false,
      takeoverReason: '',
      hasOrderDetails: false,
      extractedOrder: null,
      errorCode: mapped.code,
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}

export async function ingestOpenAIKnowledge(params: {
  businessName: string;
  instruction: string;
  settings?: Partial<AIProviderSettings>;
  responsesCreateOverride?: ResponsesCreateFn;
}): Promise<OpenAIKnowledgeIngestResult> {
  const startMs = Date.now();
  const model = getConfiguredOpenAIModel(params.settings);
  const usage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  let callCreate: ResponsesCreateFn;
  if (params.responsesCreateOverride) {
    callCreate = params.responsesCreateOverride;
  } else {
    const client = createDefaultClient(params.settings);
    if (!client) {
      return {
        ok: false,
        provider: 'openai',
        confirmation: '',
        category: 'general',
        extractedValue: params.instruction,
        faqQuestion: '',
        faqAnswer: '',
        errorCode: 'OPENAI_KEY_MISSING',
        model,
        requestId: '',
        usage,
        latencyMs: Date.now() - startMs,
      };
    }
    callCreate = (body, opts) =>
      client.responses.create(
        body as unknown as Parameters<OpenAI['responses']['create']>[0],
        opts
      ) as unknown as ReturnType<ResponsesCreateFn>;
  }

  try {
    const reqBody: Record<string, unknown> = {
      model,
      instructions:
        'You are the AI Setup Trainer for SalesPilot AI (a Bangladeshi F-commerce SaaS). ' +
        'Analyze the merchant training note and classify which Knowledge Base section it belongs to: ' +
        '"returnPolicy", "deliveryPolicy", "paymentMethods", "businessInfo", "faq", or "general". ' +
        'Write a clear, warm confirmation in natural Bengali explaining what was saved and how the AI will use it with customers. ' +
        'If category is "faq", generate a crisp faqQuestion and faqAnswer in Bengali.',
      input: `Business: ${params.businessName}\nMerchant training note:\n${sanitizeCustomerUntrustedText(params.instruction, 1500)}`,
      max_output_tokens: Math.min(1024, Math.max(128, params.settings?.maxOutputTokens ?? 600)),
      store: false,
      text: {
        format: {
          type: 'json_schema',
          name: 'knowledge_ingest_payload',
          strict: true,
          schema: {
            type: 'object',
            properties: {
              confirmation: { type: 'string' },
              category: {
                type: 'string',
                enum: [
                  'returnPolicy',
                  'deliveryPolicy',
                  'paymentMethods',
                  'businessInfo',
                  'faq',
                  'general',
                ],
              },
              extractedValue: { type: 'string' },
              faqQuestion: { type: 'string' },
              faqAnswer: { type: 'string' },
            },
            required: ['confirmation', 'category', 'extractedValue', 'faqQuestion', 'faqAnswer'],
            additionalProperties: false,
          },
        },
      },
    };
    if (modelSupportsTemperature(model) && typeof params.settings?.temperature === 'number') {
      reqBody.temperature = params.settings.temperature;
    }

    const response = await callCreate(reqBody, {
      timeout: params.settings?.timeoutMs ?? 20_000,
      maxRetries: params.settings?.maxRetries ?? 2,
    });
    addUsage(usage, response.usage);
    const raw = String(response.output_text || '').trim();
    const parsed = JSON.parse(raw || '{}') as Record<string, unknown>;

    return {
      ok: true,
      provider: 'openai',
      confirmation: typeof parsed.confirmation === 'string' ? parsed.confirmation : '',
      category:
        parsed.category === 'returnPolicy' ||
        parsed.category === 'deliveryPolicy' ||
        parsed.category === 'paymentMethods' ||
        parsed.category === 'businessInfo' ||
        parsed.category === 'faq'
          ? parsed.category
          : 'general',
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
    const mapped = mapOpenAIError(err);
    return {
      ok: false,
      provider: 'openai',
      confirmation: '',
      category: 'general',
      extractedValue: params.instruction,
      faqQuestion: '',
      faqAnswer: '',
      errorCode: mapped.code,
      model,
      requestId: '',
      usage,
      latencyMs: Date.now() - startMs,
    };
  }
}
