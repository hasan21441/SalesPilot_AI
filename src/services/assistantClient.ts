import type { User } from 'firebase/auth';

export const ASSISTANT_WELCOME_MESSAGE_BN =
  'স্বাগতম! আমি আপনার SalesPilot AI Assistant। আপনার Subscription, Credit, Dashboard Setup অথবা Technical সমস্যায় সাহায্য করতে প্রস্তুত।';

export interface AssistantChatMessage {
  messageId: string;
  tenantId: string;
  role: 'user' | 'assistant';
  text: string;
  toolsUsed?: string[];
  createdAt: string;
}

export interface AssistantUsageStats {
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  quotaExceeded: boolean;
  quotaReason?: string;
}

export interface SupportRequestTicket {
  ticketId: string;
  tenantId: string;
  businessName: string;
  userEmail: string;
  type: 'human_support' | 'plan_upgrade';
  subject: string;
  details: string;
  desiredPackageId?: string;
  urgency: 'normal' | 'high';
  status: 'open' | 'in_progress' | 'resolved';
  adminNote?: string;
  handledBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantHistoryPayload {
  ok: boolean;
  assistantEnabled: boolean;
  maintenanceMode: boolean;
  welcomeMessage: string;
  messages: AssistantChatMessage[];
  quota: AssistantUsageStats;
}

export interface AssistantDonePayload {
  ok: true;
  replyText: string;
  toolsUsed: string[];
  quota: AssistantUsageStats;
  model: string;
  requestId: string;
  latencyMs: number;
  ticketCreated?: SupportRequestTicket | null;
}

async function getBearerHeader(user: User): Promise<Record<string, string>> {
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function fetchAssistantHistory(user: User): Promise<AssistantHistoryPayload> {
  const headers = await getBearerHeader(user);
  const res = await fetch('/api/assistant/history', {
    method: 'GET',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AssistantHistoryPayload> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'সহায়ক চ্যাটের তথ্য লোড করা যায়নি।');
  }
  return {
    ok: Boolean(data.ok),
    assistantEnabled: data.assistantEnabled !== false,
    maintenanceMode: Boolean(data.maintenanceMode),
    welcomeMessage: data.welcomeMessage || ASSISTANT_WELCOME_MESSAGE_BN,
    messages: Array.isArray(data.messages) ? data.messages : [],
    quota: data.quota || {
      dailyUsed: 0,
      dailyLimit: 50,
      monthlyUsed: 0,
      monthlyLimit: 500,
      quotaExceeded: false,
    },
  };
}

export async function resetAssistantHistory(
  user: User
): Promise<{ welcomeMessage: string; quota?: AssistantUsageStats }> {
  const headers = await getBearerHeader(user);
  const res = await fetch('/api/assistant/history', {
    method: 'DELETE',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    welcomeMessage?: string;
    quota?: AssistantUsageStats;
  };
  if (!res.ok) {
    throw new Error(data.error || 'চ্যাট রিসেট করা যায়নি।');
  }
  return {
    welcomeMessage: data.welcomeMessage || ASSISTANT_WELCOME_MESSAGE_BN,
    quota: data.quota,
  };
}

export async function fetchTenantSupportRequests(
  user: User
): Promise<SupportRequestTicket[]> {
  const headers = await getBearerHeader(user);
  const res = await fetch('/api/assistant/support-requests', {
    method: 'GET',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    tickets?: SupportRequestTicket[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'সাপোর্ট টিকিট লোড করা যায়নি।');
  }
  return Array.isArray(data.tickets) ? data.tickets : [];
}

export async function streamAssistantChat(params: {
  user: User;
  message: string;
  signal?: AbortSignal;
  onDelta: (delta: string) => void;
  onDone: (payload: AssistantDonePayload) => void;
  onError: (err: { error: string; errorCode?: string; quota?: AssistantUsageStats }) => void;
}): Promise<void> {
  const headers = await getBearerHeader(params.user);
  const res = await fetch('/api/assistant/chat?stream=1', {
    method: 'POST',
    headers: {
      ...headers,
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ message: params.message }),
    signal: params.signal,
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  // Handle non-streaming error or JSON fallback cleanly
  if (!res.ok || !contentType.includes('text/event-stream')) {
    const json = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      errorCode?: string;
      quota?: AssistantUsageStats;
      replyText?: string;
      toolsUsed?: string[];
      model?: string;
      requestId?: string;
      latencyMs?: number;
      ticketCreated?: SupportRequestTicket | null;
    };

    if (res.ok && json.ok && typeof json.replyText === 'string') {
      params.onDone({
        ok: true,
        replyText: json.replyText,
        toolsUsed: Array.isArray(json.toolsUsed) ? json.toolsUsed : [],
        quota: json.quota || {
          dailyUsed: 0,
          dailyLimit: 50,
          monthlyUsed: 0,
          monthlyLimit: 500,
          quotaExceeded: false,
        },
        model: json.model || '',
        requestId: json.requestId || '',
        latencyMs: Number(json.latencyMs) || 0,
        ticketCreated: json.ticketCreated ?? null,
      });
      return;
    }

    params.onError({
      error: json.error || 'AI Assistant উত্তর দিতে পারেনি। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।',
      errorCode: json.errorCode,
      quota: json.quota,
    });
    return;
  }

  if (!res.body) {
    params.onError({
      error: 'সার্ভার থেকে লাইভ স্ট্রিম পাওয়া যায়নি।',
      errorCode: 'STREAM_UNAVAILABLE',
    });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let receivedTerminalEvent = false;

  const processBlock = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      return;
    }

    if (eventName === 'delta') {
      if (typeof parsed.delta === 'string' && parsed.delta) {
        params.onDelta(parsed.delta);
      }
    } else if (eventName === 'done') {
      receivedTerminalEvent = true;
      params.onDone({
        ok: true,
        replyText: typeof parsed.replyText === 'string' ? parsed.replyText : '',
        toolsUsed: Array.isArray(parsed.toolsUsed) ? parsed.toolsUsed.map(String) : [],
        quota: (parsed.quota as AssistantUsageStats) || {
          dailyUsed: 0,
          dailyLimit: 50,
          monthlyUsed: 0,
          monthlyLimit: 500,
          quotaExceeded: false,
        },
        model: typeof parsed.model === 'string' ? parsed.model : '',
        requestId: typeof parsed.requestId === 'string' ? parsed.requestId : '',
        latencyMs: Number(parsed.latencyMs) || 0,
        ticketCreated: (parsed.ticketCreated as SupportRequestTicket | null | undefined) ?? null,
      });
    } else if (eventName === 'error') {
      receivedTerminalEvent = true;
      params.onError({
        error:
          typeof parsed.error === 'string' && parsed.error
            ? parsed.error
            : 'AI Assistant উত্তর তৈরি করতে পারেনি।',
        errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : undefined,
        quota: parsed.quota as AssistantUsageStats | undefined,
      });
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        if (block.trim()) processBlock(block);
      }
    }
    if (done) {
      if (buffer.trim()) processBlock(buffer);
      break;
    }
  }

  if (!receivedTerminalEvent) {
    params.onError({
      error: 'সংযোগ অসম্পূর্ণ অবস্থায় শেষ হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।',
      errorCode: 'STREAM_INCOMPLETE',
    });
  }
}
