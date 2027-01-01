import { GoogleGenAI } from '@google/genai';
import type {
  ServerConversationMessage,
  ServerFirestoreContext,
  ServerTenantAIContext,
} from './firestoreAdmin.ts';
import {
  generateCommentAIReply as generateGeminiCommentReply,
  generateMessengerAIReply as generateGeminiMessengerReply,
  isGeminiConfigured,
} from './geminiService.ts';
import {
  generateOpenAICommentReply,
  generateOpenAIDashboardReply,
  generateOpenAIMessengerReply,
  ingestOpenAIKnowledge,
  isOpenAIConfigured,
  type AITokenUsage,
} from './openaiService.ts';
import {
  generateGroqCommentReply,
  generateGroqDashboardReply,
  generateGroqMessengerReply,
  ingestGroqKnowledge,
  isGroqConfigured,
} from './groqService.ts';
import {
  getPlatformCredential,
  hydratePlatformSecretsFromFirestore,
} from './platformSecretsVault.ts';
import {
  getAIProviderSettings,
  getSafeAIProviderStatus,
  type AIProviderId,
} from './aiProviderConfig.ts';
import { recordAIUsage } from './aiUsageService.ts';
import type { ExecuteCreateOrderResult } from './orderService.ts';

/**
 * Unified Server-Side AI Provider Abstraction (OpenAI, Groq, and Gemini).
 *
 * Strictly enforces:
 * - Active provider chosen in Super Admin AI Provider Settings (default: OpenAI, or Groq / Gemini).
 * - NO silent provider switching: fallback runs ONLY when explicitly enabled in
 *   Super Admin AI Provider Settings (`fallbackEnabled === true && fallbackProvider !== 'none'`).
 * - Records actual token usage & request IDs to `aiUsage` analytics independently of SaaS credits.
 * - Never leaks API keys or raw technical errors to customers.
 */

export { isOpenAIConfigured, isGroqConfigured, isGeminiConfigured };

export interface ProviderMessengerReplyResult {
  ok: boolean;
  provider: AIProviderId;
  fallbackUsed: boolean;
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

export interface ProviderCommentReplyResult {
  ok: boolean;
  provider: AIProviderId;
  fallbackUsed: boolean;
  publicReply: string;
  privateReply: string;
  errorCode: string;
  errorMessage?: string;
  model: string;
  requestId: string;
  usage: AITokenUsage;
  latencyMs: number;
}

function logAIFailure(fields: Record<string, unknown>) {
  console.error(
    JSON.stringify({
      scope: 'ai_provider',
      ts: new Date().toISOString(),
      ...fields,
    })
  );
}

export async function getAIProviderReadiness(ctx?: ServerFirestoreContext | null) {
  await hydratePlatformSecretsFromFirestore(ctx).catch(() => false);
  const settings = await getAIProviderSettings(ctx);
  return {
    ...getSafeAIProviderStatus(settings),
  };
}

export function mapAIErrorToBengali(errorCode: string): string {
  switch (errorCode) {
    case 'OPENAI_KEY_MISSING':
      return 'OPENAI_API_KEY কনফিগার করা নেই। সুপার অ্যাডমিন Settings থেকে বা সার্ভার এনভায়রনমেন্টে API key যুক্ত করুন।';
    case 'GROQ_KEY_MISSING':
      return 'GROQ_API_KEY কনফিগার করা নেই। সুপার অ্যাডমিন Settings থেকে বা সার্ভার এনভায়রনমেন্টে Groq API key যুক্ত করুন।';
    case 'GEMINI_KEY_MISSING':
      return 'GEMINI_API_KEY কনফিগার করা নেই। সুপার অ্যাডমিন Settings থেকে বা সার্ভার এনভায়রনমেন্টে API key যুক্ত করুন।';
    case 'OPENAI_AUTH_ERROR':
    case 'GROQ_AUTH_ERROR':
    case 'GEMINI_AUTH_ERROR':
      return 'AI API key সঠিক নয় বা অনুমতি প্রত্যাখ্যাত হয়েছে।';
    case 'OPENAI_RATE_LIMIT':
    case 'GROQ_RATE_LIMIT':
      return 'অল্প সময়ে অনেক বেশি অনুরোধ গেছে। কিছুক্ষণ পর আবার চেষ্টা করুন।';
    case 'OPENAI_QUOTA_EXCEEDED':
    case 'GROQ_QUOTA_EXCEEDED':
    case 'GEMINI_QUOTA':
      return 'AI API কোটা বা বিলিং ব্যালেন্স শেষ হয়ে গেছে।';
    case 'OPENAI_INVALID_MODEL':
    case 'GROQ_INVALID_MODEL':
      return 'কনফিগার করা AI মডেলটি অনুপলব্ধ বা অবৈধ। সুপার অ্যাডমিন সেটিংস পরীক্ষা করুন।';
    case 'OPENAI_TIMEOUT':
    case 'GROQ_TIMEOUT':
      return 'AI সার্ভার থেকে উত্তর আসতে সময় শেষ হয়েছে। আবার চেষ্টা করুন।';
    case 'EMPTY_AI_RESPONSE':
      return 'AI থেকে খালি উত্তর পাওয়া গেছে। আবার চেষ্টা করুন।';
    default:
      return 'AI সার্ভার থেকে উত্তর আনতে সমস্যা হয়েছে। দয়া করে আবার চেষ্টা করুন।';
  }
}

export async function generateMessengerAIReplyViaProvider(params: {
  firestoreCtx: ServerFirestoreContext;
  tenantContext: ServerTenantAIContext;
  pageId: string;
  conversationId: string;
  history: ServerConversationMessage[];
  latestCustomerText: string;
  preferredProvider?: AIProviderId;
}): Promise<ProviderMessengerReplyResult> {
  await hydratePlatformSecretsFromFirestore(params.firestoreCtx).catch(() => false);
  const settings = await getAIProviderSettings(params.firestoreCtx);
  const primary = params.preferredProvider ?? settings.activeProvider;

  const runProvider = async (provider: AIProviderId) => {
    if (provider === 'openai') {
      return generateOpenAIMessengerReply({
        ...params,
        settings,
      });
    }
    if (provider === 'groq') {
      return generateGroqMessengerReply({
        ...params,
        settings,
      });
    }
    const gRes = await generateGeminiMessengerReply({
      ...params,
      model: settings.geminiModel,
    });
    return {
      ...gRes,
      provider: 'gemini' as const,
    };
  };

  const first = await runProvider(primary);
  await recordAIUsage(
    {
      tenantId: params.tenantContext.tenantId,
      conversationId: params.conversationId,
      requestId: first.requestId,
      provider: first.provider,
      model: first.model,
      purpose: 'messenger_reply',
      inputTokens: first.usage.inputTokens,
      outputTokens: first.usage.outputTokens,
      totalTokens: first.usage.totalTokens,
      latencyMs: first.latencyMs,
      ok: first.ok,
      errorCode: first.errorCode,
      errorMessage: 'errorMessage' in first ? first.errorMessage : undefined,
      fallbackUsed: false,
    },
    params.firestoreCtx
  );

  if (first.ok) {
    return { ...first, fallbackUsed: false };
  }

  logAIFailure({
    purpose: 'messenger_reply',
    tenantId: params.tenantContext.tenantId,
    provider: first.provider,
    model: first.model,
    errorCode: first.errorCode,
    fallbackEnabled: settings.fallbackEnabled,
    fallbackProvider: settings.fallbackProvider,
  });

  // Strictly obey explicit fallback policy — NEVER switch silently!
  if (
    settings.fallbackEnabled &&
    settings.fallbackProvider !== 'none' &&
    settings.fallbackProvider !== primary
  ) {
    const second = await runProvider(settings.fallbackProvider);
    await recordAIUsage(
      {
        tenantId: params.tenantContext.tenantId,
        conversationId: params.conversationId,
        requestId: second.requestId,
        provider: second.provider,
        model: second.model,
        purpose: 'messenger_reply',
        inputTokens: second.usage.inputTokens,
        outputTokens: second.usage.outputTokens,
        totalTokens: second.usage.totalTokens,
        latencyMs: second.latencyMs,
        ok: second.ok,
        errorCode: second.errorCode,
        errorMessage: 'errorMessage' in second ? second.errorMessage : undefined,
        fallbackUsed: true,
      },
      params.firestoreCtx
    );
    return { ...second, fallbackUsed: true };
  }

  return { ...first, fallbackUsed: false };
}

export async function generateCommentAIReplyViaProvider(params: {
  firestoreCtx?: ServerFirestoreContext | null;
  tenantContext: ServerTenantAIContext;
  commentText: string;
  customerName?: string;
  matchedKeyword?: string;
}): Promise<ProviderCommentReplyResult> {
  const settings = await getAIProviderSettings(params.firestoreCtx);
  const primary = settings.activeProvider;
  const zeroUsage: AITokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

  const runProvider = async (provider: AIProviderId) => {
    if (provider === 'openai') {
      return generateOpenAICommentReply({
        tenantContext: params.tenantContext,
        commentText: params.commentText,
        customerName: params.customerName,
        matchedKeyword: params.matchedKeyword,
        settings,
      });
    }
    if (provider === 'groq') {
      return generateGroqCommentReply({
        tenantContext: params.tenantContext,
        commentText: params.commentText,
        customerName: params.customerName,
        matchedKeyword: params.matchedKeyword,
        settings,
      });
    }
    const gRes = await generateGeminiCommentReply(params);
    return {
      ...gRes,
      provider: 'gemini' as const,
      requestId: '',
      usage: zeroUsage,
    };
  };

  const first = await runProvider(primary);
  await recordAIUsage(
    {
      tenantId: params.tenantContext.tenantId,
      conversationId: '',
      requestId: first.requestId,
      provider: first.provider,
      model: first.model,
      purpose: 'comment_reply',
      inputTokens: first.usage.inputTokens,
      outputTokens: first.usage.outputTokens,
      totalTokens: first.usage.totalTokens,
      latencyMs: first.latencyMs,
      ok: first.ok,
      errorCode: first.errorCode,
      errorMessage: 'errorMessage' in first ? first.errorMessage : undefined,
      fallbackUsed: false,
    },
    params.firestoreCtx
  );

  if (first.ok) {
    return { ...first, fallbackUsed: false };
  }

  logAIFailure({
    purpose: 'comment_reply',
    tenantId: params.tenantContext.tenantId,
    provider: first.provider,
    model: first.model,
    errorCode: first.errorCode,
    fallbackEnabled: settings.fallbackEnabled,
    fallbackProvider: settings.fallbackProvider,
  });

  if (
    settings.fallbackEnabled &&
    settings.fallbackProvider !== 'none' &&
    settings.fallbackProvider !== primary
  ) {
    const second = await runProvider(settings.fallbackProvider);
    await recordAIUsage(
      {
        tenantId: params.tenantContext.tenantId,
        conversationId: '',
        requestId: second.requestId,
        provider: second.provider,
        model: second.model,
        purpose: 'comment_reply',
        inputTokens: second.usage.inputTokens,
        outputTokens: second.usage.outputTokens,
        totalTokens: second.usage.totalTokens,
        latencyMs: second.latencyMs,
        ok: second.ok,
        errorCode: second.errorCode,
        errorMessage: 'errorMessage' in second ? second.errorMessage : undefined,
        fallbackUsed: true,
      },
      params.firestoreCtx
    );
    return { ...second, fallbackUsed: true };
  }

  return { ...first, fallbackUsed: false };
}

function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = getPlatformCredential('GEMINI_API_KEY');
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateDashboardAIReplyViaProvider(params: {
  tenantId: string;
  instructions: string;
  input: string;
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
}) {
  const settings = await getAIProviderSettings();
  const primary = settings.activeProvider;

  const runGemini = async () => {
    const startMs = Date.now();
    const ai = getOptionalGeminiClient();
    if (!ai) {
      return {
        ok: false,
        provider: 'gemini' as const,
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'GEMINI_KEY_MISSING',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    }
    try {
      const interaction = await ai.interactions.create({
        model: settings.geminiModel,
        input: params.input,
        system_instruction: params.instructions,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              needsHumanTakeover: { type: 'boolean' },
              takeoverReason: { type: 'string' },
              hasOrderDetails: { type: 'boolean' },
              extractedOrder: {
                type: 'object',
                properties: {
                  customerName: { type: 'string' },
                  phone: { type: 'string' },
                  address: { type: 'string' },
                  productName: { type: 'string' },
                  quantity: { type: 'number' },
                },
                required: ['customerName', 'phone', 'address', 'productName', 'quantity'],
              },
            },
            required: ['reply', 'needsHumanTakeover', 'hasOrderDetails'],
          },
        },
      });
      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      return {
        ok: true,
        provider: 'gemini' as const,
        reply: typeof parsed.reply === 'string' ? parsed.reply : '',
        needsHumanTakeover: Boolean(parsed.needsHumanTakeover),
        takeoverReason: typeof parsed.takeoverReason === 'string' ? parsed.takeoverReason : '',
        hasOrderDetails: Boolean(parsed.hasOrderDetails),
        extractedOrder: parsed.hasOrderDetails ? parsed.extractedOrder ?? null : null,
        errorCode: '',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    } catch {
      return {
        ok: false,
        provider: 'gemini' as const,
        reply: '',
        needsHumanTakeover: false,
        takeoverReason: '',
        hasOrderDetails: false,
        extractedOrder: null,
        errorCode: 'GEMINI_ERROR',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    }
  };

  const runDashboardProvider = async (provider: AIProviderId) => {
    if (provider === 'openai') {
      return generateOpenAIDashboardReply({
        instructions: params.instructions,
        input: params.input,
        settings,
      });
    }
    if (provider === 'groq') {
      return generateGroqDashboardReply({
        instructions: params.instructions,
        input: params.input,
        messages: params.messages,
        settings,
      });
    }
    return runGemini();
  };

  const first = await runDashboardProvider(primary);

  await recordAIUsage({
    tenantId: params.tenantId,
    conversationId: '',
    requestId: first.requestId,
    provider: first.provider,
    model: first.model,
    purpose: 'dashboard_reply',
    inputTokens: first.usage.inputTokens,
    outputTokens: first.usage.outputTokens,
    totalTokens: first.usage.totalTokens,
    latencyMs: first.latencyMs,
    ok: first.ok,
    errorCode: first.errorCode,
    errorMessage: 'errorMessage' in first ? first.errorMessage : undefined,
    fallbackUsed: false,
  });

  if (first.ok) return { ...first, fallbackUsed: false };

  logAIFailure({
    purpose: 'dashboard_reply',
    tenantId: params.tenantId,
    provider: first.provider,
    model: first.model,
    errorCode: first.errorCode,
    fallbackEnabled: settings.fallbackEnabled,
    fallbackProvider: settings.fallbackProvider,
  });

  if (
    settings.fallbackEnabled &&
    settings.fallbackProvider !== 'none' &&
    settings.fallbackProvider !== primary
  ) {
    const second = await runDashboardProvider(settings.fallbackProvider);
    await recordAIUsage({
      tenantId: params.tenantId,
      conversationId: '',
      requestId: second.requestId,
      provider: second.provider,
      model: second.model,
      purpose: 'dashboard_reply',
      inputTokens: second.usage.inputTokens,
      outputTokens: second.usage.outputTokens,
      totalTokens: second.usage.totalTokens,
      latencyMs: second.latencyMs,
      ok: second.ok,
      errorCode: second.errorCode,
      errorMessage: 'errorMessage' in second ? second.errorMessage : undefined,
      fallbackUsed: true,
    });
    return { ...second, fallbackUsed: true };
  }

  return { ...first, fallbackUsed: false };
}

export async function ingestKnowledgeViaProvider(params: {
  tenantId: string;
  businessName: string;
  instruction: string;
}) {
  const settings = await getAIProviderSettings();
  const primary = settings.activeProvider;

  const runGemini = async () => {
    const startMs = Date.now();
    const ai = getOptionalGeminiClient();
    if (!ai) {
      return {
        ok: false,
        provider: 'gemini' as const,
        confirmation: '',
        category: 'general' as const,
        extractedValue: params.instruction,
        faqQuestion: '',
        faqAnswer: '',
        errorCode: 'GEMINI_KEY_MISSING',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    }
    try {
      const interaction = await ai.interactions.create({
        model: settings.geminiModel,
        input: `Business: ${params.businessName}\nMerchant training note:\n${params.instruction}`,
        system_instruction:
          'You are the AI Setup Trainer for SalesPilot AI (a Bangladeshi F-commerce SaaS). ' +
          'Analyze the merchant training note and classify which Knowledge Base section it belongs to: ' +
          '"returnPolicy", "deliveryPolicy", "paymentMethods", "businessInfo", "faq", or "general". ' +
          'Write a clear, warm confirmation in natural Bengali explaining what was saved and how the AI will use it with customers. ' +
          'If category is "faq", generate a crisp faqQuestion and faqAnswer in Bengali.',
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              confirmation: { type: 'string' },
              category: {
                type: 'string',
                enum: ['returnPolicy', 'deliveryPolicy', 'paymentMethods', 'businessInfo', 'faq', 'general'],
              },
              extractedValue: { type: 'string' },
              faqQuestion: { type: 'string' },
              faqAnswer: { type: 'string' },
            },
            required: ['confirmation', 'category', 'extractedValue'],
          },
        },
      });
      const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
      return {
        ok: true,
        provider: 'gemini' as const,
        confirmation: typeof parsed.confirmation === 'string' ? parsed.confirmation : '',
        category:
          parsed.category === 'returnPolicy' ||
          parsed.category === 'deliveryPolicy' ||
          parsed.category === 'paymentMethods' ||
          parsed.category === 'businessInfo' ||
          parsed.category === 'faq'
            ? parsed.category
            : ('general' as const),
        extractedValue: typeof parsed.extractedValue === 'string' ? parsed.extractedValue : params.instruction,
        faqQuestion: typeof parsed.faqQuestion === 'string' ? parsed.faqQuestion : '',
        faqAnswer: typeof parsed.faqAnswer === 'string' ? parsed.faqAnswer : '',
        errorCode: '',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    } catch {
      return {
        ok: false,
        provider: 'gemini' as const,
        confirmation: '',
        category: 'general' as const,
        extractedValue: params.instruction,
        faqQuestion: '',
        faqAnswer: '',
        errorCode: 'GEMINI_ERROR',
        model: settings.geminiModel,
        requestId: '',
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        latencyMs: Date.now() - startMs,
      };
    }
  };

  const runIngestProvider = async (provider: AIProviderId) => {
    if (provider === 'openai') return ingestOpenAIKnowledge({ ...params, settings });
    if (provider === 'groq') return ingestGroqKnowledge({ ...params, settings });
    return runGemini();
  };

  const first = await runIngestProvider(primary);

  await recordAIUsage({
    tenantId: params.tenantId,
    conversationId: '',
    requestId: first.requestId,
    provider: first.provider,
    model: first.model,
    purpose: 'knowledge_ingest',
    inputTokens: first.usage.inputTokens,
    outputTokens: first.usage.outputTokens,
    totalTokens: first.usage.totalTokens,
    latencyMs: first.latencyMs,
    ok: first.ok,
    errorCode: first.errorCode,
    errorMessage: 'errorMessage' in first ? first.errorMessage : undefined,
    fallbackUsed: false,
  });

  if (first.ok) return { ...first, fallbackUsed: false };

  logAIFailure({
    purpose: 'knowledge_ingest',
    tenantId: params.tenantId,
    provider: first.provider,
    model: first.model,
    errorCode: first.errorCode,
    fallbackEnabled: settings.fallbackEnabled,
    fallbackProvider: settings.fallbackProvider,
  });

  if (
    settings.fallbackEnabled &&
    settings.fallbackProvider !== 'none' &&
    settings.fallbackProvider !== primary
  ) {
    const second = await runIngestProvider(settings.fallbackProvider);
    await recordAIUsage({
      tenantId: params.tenantId,
      conversationId: '',
      requestId: second.requestId,
      provider: second.provider,
      model: second.model,
      purpose: 'knowledge_ingest',
      inputTokens: second.usage.inputTokens,
      outputTokens: second.usage.outputTokens,
      totalTokens: second.usage.totalTokens,
      latencyMs: second.latencyMs,
      ok: second.ok,
      errorCode: second.errorCode,
      errorMessage: 'errorMessage' in second ? second.errorMessage : undefined,
      fallbackUsed: true,
    });
    return { ...second, fallbackUsed: true };
  }

  return { ...first, fallbackUsed: false };
}
