import { auth } from '../lib/firebase';
import type { AIAgentConfig, KnowledgeBaseData, ProductItem } from '../types/saas';

async function getAiAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('AI ফিচার ব্যবহার করতে অনুগ্রহ করে প্রথমে লগইন করুন।');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export interface GenerateReplyResponse {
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
}

export interface KnowledgeIngestResponse {
  confirmation: string;
  category:
    | 'returnPolicy'
    | 'deliveryPolicy'
    | 'paymentMethods'
    | 'businessInfo'
    | 'faq'
    | 'general';
  extractedValue: string;
  faqQuestion: string;
  faqAnswer: string;
}

export async function generateLiveAIReply(params: {
  businessName: string;
  message: string;
  aiConfig: AIAgentConfig;
  products: ProductItem[];
  knowledgeBase: KnowledgeBaseData;
  history?: Array<{ sender: 'customer' | 'ai' | 'agent'; text: string }>;
  channel?: 'messenger' | 'whatsapp' | 'instagram' | 'web_chat';
  signal?: AbortSignal;
}): Promise<GenerateReplyResponse> {
  const headers = await getAiAuthHeaders();
  const res = await fetch('/api/ai/generate-reply', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      businessName: params.businessName,
      message: params.message,
      channel: params.channel ?? 'messenger',
      language: params.aiConfig.language,
      tone: params.aiConfig.tone,
      welcomeMessage: params.aiConfig.welcomeMessage,
      businessSummary: params.aiConfig.businessSummary,
      takeoverKeywords: params.aiConfig.takeoverKeywords,
      autoCollectOrder: params.aiConfig.autoCollectOrder,
      products: params.products.map((p) => ({
        productId: p.id,
        name: p.name,
        regularPrice: p.regularPrice,
        discountPrice: p.discountPrice,
        stockStatus: p.stockStatus,
        stockQuantity: p.stockQty,
        deliveryChargeInside: p.deliveryChargeInside,
        deliveryChargeOutside: p.deliveryChargeOutside,
        description: p.description,
      })),
      knowledgeBase: params.knowledgeBase,
      history: params.history ?? [],
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<GenerateReplyResponse> & {
    error?: string;
  };
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error(data.error || 'অল্প সময়ে অনেক বেশি অনুরোধ করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।');
    }
    if (res.status === 504) {
      throw new Error(data.error || 'AI সার্ভার থেকে উত্তর আসতে সময় বেশি লেগেছে। আবার চেষ্টা করুন।');
    }
    throw new Error(data.error || 'AI উত্তর আনতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
  }
  return data as GenerateReplyResponse;
}

export async function ingestMerchantKnowledge(params: {
  businessName: string;
  instruction: string;
  signal?: AbortSignal;
}): Promise<KnowledgeIngestResponse> {
  const headers = await getAiAuthHeaders();
  const res = await fetch('/api/ai/knowledge/ingest', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      businessName: params.businessName,
      instruction: params.instruction,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Partial<KnowledgeIngestResponse> & {
    error?: string;
  };
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error(data.error || 'অল্প সময়ে অনেক বেশি অনুরোধ করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।');
    }
    throw new Error(data.error || 'তথ্য সংরক্ষণ ও বিশ্লেষণে সমস্যা হয়েছে।');
  }
  return data as KnowledgeIngestResponse;
}
