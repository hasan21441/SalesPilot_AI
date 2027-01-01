import { getMetaGraphApiVersion, getMetaRedirectUri } from './metaOAuth.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';
import { claimWebhookEventId, type ServerFirestoreContext } from './firestoreAdmin.ts';
import { recordApiSentMessageId } from './messengerService.ts';

/**
 * Official Modular Instagram Business Messaging Integration (Meta Graph API).
 *
 * Compliance invariants:
 * - Uses ONLY official Meta Graph API endpoints (`graph.facebook.com/{version}/{igUserId}/messages`).
 * - Zero scraping, zero unofficial automation, zero fake "connected" status.
 * - Explicitly enforces Meta's 24-hour standard messaging window check.
 * - Computes all 6 independent readiness checks honestly before returning `status: 'connected'`.
 */

export const REQUIRED_INSTAGRAM_PERMISSIONS = [
  'instagram_basic',
  'instagram_manage_messages',
  'pages_show_list',
  'pages_manage_metadata',
] as const;

export const META_24_HOUR_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ChannelMandatoryChecks {
  oauthAuthorized: boolean;
  tokenValid: boolean;
  webhookVerified: boolean;
  webhookSubscribed: boolean;
  messagingPermissionAvailable: boolean;
  salesAgentActive: boolean;
}

export interface ChannelIntegrationReadiness {
  platform: 'facebook_messenger' | 'instagram_business';
  configured: boolean;
  webhookVerifyConfigured: boolean;
  readyForOAuth: boolean;
  connectedAccountsCount: number;
  status: 'unconfigured' | 'ready_for_oauth' | 'action_required' | 'connected';
  checks: ChannelMandatoryChecks;
  graphApiVersion: string;
  redirectUri: string;
  webhookPath: string;
  requiredPermissions: string[];
  missingEnvVars: string[];
  blockers?: string[];
  appReviewRequirements: string[];
  lastCheckedAt: string;
}

export function isWithinMeta24HourWindow(
  lastCustomerMessageIso: string | undefined | null,
  nowMs = Date.now()
): { withinWindow: boolean; remainingHours: number; expired: boolean } {
  if (!lastCustomerMessageIso) {
    return { withinWindow: false, remainingHours: 0, expired: true };
  }
  const parsed = Date.parse(lastCustomerMessageIso);
  if (!Number.isFinite(parsed)) {
    return { withinWindow: false, remainingHours: 0, expired: true };
  }
  const elapsed = nowMs - parsed;
  if (elapsed < 0 || elapsed <= META_24_HOUR_WINDOW_MS) {
    const remainingMs = Math.max(0, META_24_HOUR_WINDOW_MS - Math.max(0, elapsed));
    return {
      withinWindow: true,
      remainingHours: Math.round((remainingMs / 3_600_000) * 10) / 10,
      expired: false,
    };
  }
  return { withinWindow: false, remainingHours: 0, expired: true };
}

export function computeStrictChannelStatus(params: {
  readyForOAuth: boolean;
  checks: ChannelMandatoryChecks;
}): ChannelIntegrationReadiness['status'] {
  const { checks, readyForOAuth } = params;
  const allMandatoryPassed =
    checks.oauthAuthorized &&
    checks.tokenValid &&
    checks.webhookVerified &&
    checks.webhookSubscribed &&
    checks.messagingPermissionAvailable &&
    checks.salesAgentActive;

  if (allMandatoryPassed) return 'connected';
  if (checks.oauthAuthorized) return 'action_required';
  if (readyForOAuth) return 'ready_for_oauth';
  return 'unconfigured';
}

export function buildFacebookMessengerReadiness(params: {
  missingEnvVars: string[];
  requiredPermissions: string[];
  oauthAuthorized: boolean;
  tokenValid: boolean;
  webhookVerified: boolean;
  webhookSubscribed: boolean;
  messagingPermissionAvailable: boolean;
  salesAgentActive: boolean;
  connectedAccountsCount: number;
  blockers?: string[];
}): ChannelIntegrationReadiness {
  const readyForOAuth =
    Boolean(getPlatformCredential('META_APP_ID')) &&
    Boolean(getPlatformCredential('META_APP_SECRET'));
  const checks: ChannelMandatoryChecks = {
    oauthAuthorized: params.oauthAuthorized,
    tokenValid: params.tokenValid,
    webhookVerified: params.webhookVerified,
    webhookSubscribed: params.webhookSubscribed,
    messagingPermissionAvailable: params.messagingPermissionAvailable,
    salesAgentActive: params.salesAgentActive,
  };

  return {
    platform: 'facebook_messenger',
    configured: readyForOAuth,
    webhookVerifyConfigured: Boolean(getPlatformCredential('META_VERIFY_TOKEN')),
    readyForOAuth,
    connectedAccountsCount: params.connectedAccountsCount,
    status: computeStrictChannelStatus({ readyForOAuth, checks }),
    checks,
    graphApiVersion: getMetaGraphApiVersion(),
    redirectUri: getMetaRedirectUri(),
    webhookPath: '/api/webhooks/messenger',
    requiredPermissions: params.requiredPermissions,
    missingEnvVars: params.missingEnvVars,
    blockers: params.blockers || [],
    appReviewRequirements: [
      'Facebook Page must be linked and authorized via official Meta OAuth.',
      'Meta App Review approval is required for pages_messaging and pages_manage_metadata in Live Mode.',
      'Webhook subscription must verify hub.verify_token and X-Hub-Signature-256 on raw body.',
      'Standard replies must follow Meta\'s 24-hour customer messaging window.',
    ],
    lastCheckedAt: new Date().toISOString(),
  };
}

export function getInstagramIntegrationReadiness(params: {
  connectedInstagramCount: number;
  oauthAuthorized: boolean;
  tokenValid: boolean;
  webhookVerified: boolean;
  webhookSubscribed: boolean;
  messagingPermissionAvailable: boolean;
  salesAgentActive: boolean;
  blockers?: string[];
}): ChannelIntegrationReadiness {
  const appId = getPlatformCredential('META_APP_ID');
  const appSecret = getPlatformCredential('META_APP_SECRET');
  const verifyToken = getPlatformCredential('META_VERIFY_TOKEN');
  const missing: string[] = [];
  if (!appId) missing.push('META_APP_ID');
  if (!appSecret) missing.push('META_APP_SECRET');
  if (!verifyToken) missing.push('META_VERIFY_TOKEN');

  const readyForOAuth = Boolean(appId && appSecret);
  const checks: ChannelMandatoryChecks = {
    oauthAuthorized: params.oauthAuthorized,
    tokenValid: params.tokenValid,
    webhookVerified: params.webhookVerified,
    webhookSubscribed: params.webhookSubscribed,
    messagingPermissionAvailable: params.messagingPermissionAvailable,
    salesAgentActive: params.salesAgentActive,
  };

  return {
    platform: 'instagram_business',
    configured: readyForOAuth,
    webhookVerifyConfigured: Boolean(verifyToken),
    readyForOAuth,
    connectedAccountsCount: params.connectedInstagramCount,
    status: computeStrictChannelStatus({ readyForOAuth, checks }),
    checks,
    graphApiVersion: getMetaGraphApiVersion(),
    redirectUri: getMetaRedirectUri(),
    webhookPath: '/api/webhooks/instagram',
    requiredPermissions: [...REQUIRED_INSTAGRAM_PERMISSIONS],
    missingEnvVars: missing,
    blockers: params.blockers || [],
    appReviewRequirements: [
      'Instagram account must be a Professional (Business or Creator) account linked to a Facebook Page.',
      'Facebook Page permissions alone do NOT authorize Instagram messaging — instagram_basic and instagram_manage_messages must be granted explicitly.',
      'Meta App Review approval is required for instagram_manage_messages in Live Mode.',
      'Meta App Dashboard → Webhooks must subscribe the "instagram" object with "messages" field to your callback URL.',
      'Standard replies must follow Meta\'s 24-hour customer messaging window.',
    ],
    lastCheckedAt: new Date().toISOString(),
  };
}

function isRetryableIgError(httpStatus: number, metaCode?: number): boolean {
  if (httpStatus >= 500) return true;
  return metaCode === 2 || metaCode === 4 || metaCode === 17 || metaCode === 32 || metaCode === 613;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function sendInstagramDirectMessage(params: {
  igUserId: string;
  recipientIgsid: string;
  accessToken: string;
  text: string;
  tenantId?: string;
  source?: 'ai' | 'human_dashboard';
  firestoreCtx?: ServerFirestoreContext | null;
}): Promise<{
  ok: boolean;
  messageId: string;
  errorCode: string;
  errorMessage: string;
  tokenInvalid?: boolean;
}> {
  const igUserId = params.igUserId.trim();
  const recipientIgsid = params.recipientIgsid.trim();
  const accessToken = params.accessToken.trim();
  const cleanText = params.text.trim().slice(0, 1000);

  if (!igUserId || !recipientIgsid || !accessToken || !cleanText) {
    return {
      ok: false,
      messageId: '',
      errorCode: 'INSTAGRAM_INVALID_PARAMS',
      errorMessage: 'Instagram মেসেজ পাঠানোর প্রয়োজনীয় তথ্য অসম্পূর্ণ।',
    };
  }

  const version = getMetaGraphApiVersion();
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/messages`;
  let lastCode = 'INSTAGRAM_SEND_FAILED';
  let lastMessage = 'Instagram মেসেজ পাঠানো যায়নি।';

  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipient: { id: recipientIgsid },
          messaging_type: 'RESPONSE',
          message: { text: cleanText },
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        message_id?: string;
        error?: { message?: string; code?: number; error_subcode?: number };
      };

      if (resp.ok && json.message_id) {
        const messageId = String(json.message_id);
        if (params.tenantId) {
          recordApiSentMessageId(
            messageId,
            igUserId,
            params.tenantId,
            params.source || 'ai'
          );
          if (params.firestoreCtx) {
            await claimWebhookEventId(
              params.firestoreCtx,
              params.tenantId,
              `sent_${messageId}`,
              `sent_ig_${params.source || 'ai'}`
            ).catch(() => {});
          }
        }
        return {
          ok: true,
          messageId,
          errorCode: '',
          errorMessage: '',
        };
      }

      const code = json.error?.code;
      lastCode = code ? `META_IG_${code}` : `META_IG_HTTP_${resp.status}`;
      if (code === 190) {
        return {
          ok: false,
          messageId: '',
          errorCode: lastCode,
          errorMessage: 'Instagram অ্যাক্সেস টোকেনের মেয়াদ শেষ বা বাতিল হয়ে গেছে। পুনরায় সংযোগ করুন।',
          tokenInvalid: true,
        };
      }
      if (code === 10 || json.error?.error_subcode === 2018278) {
        return {
          ok: false,
          messageId: '',
          errorCode: lastCode,
          errorMessage: 'Instagram-এর ২৪ ঘণ্টার মেসেজিং উইন্ডো শেষ হয়ে গেছে।',
        };
      }
      lastMessage = (json.error?.message || 'Instagram message send failed').slice(0, 220);

      if (attempt < 2 && isRetryableIgError(resp.status, code)) {
        await sleep(350 * (attempt + 1));
        continue;
      }

      return {
        ok: false,
        messageId: '',
        errorCode: lastCode,
        errorMessage: lastMessage,
      };
    } catch (err) {
      lastCode = 'INSTAGRAM_NETWORK_ERROR';
      lastMessage = err instanceof Error ? err.message.slice(0, 200) : 'Instagram request failed';
      if (attempt < 2) {
        await sleep(350 * (attempt + 1));
        continue;
      }
    }
  }

  return {
    ok: false,
    messageId: '',
    errorCode: lastCode,
    errorMessage: lastMessage,
  };
}

export async function fetchInstagramCustomerProfile(
  igsid: string,
  accessToken: string
): Promise<{ name: string; username: string; profilePic: string }> {
  if (!igsid || !accessToken) return { name: '', username: '', profilePic: '' };
  try {
    const version = getMetaGraphApiVersion();
    const url = `https://graph.facebook.com/${version}/${encodeURIComponent(
      igsid
    )}?fields=name,username,profile_pic`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return { name: '', username: '', profilePic: '' };
    const data = (await resp.json()) as {
      name?: string;
      username?: string;
      profile_pic?: string;
    };
    const username = (data.username || '').trim();
    const displayName = (data.name || (username ? `@${username}` : '')).trim();
    return {
      name: displayName.slice(0, 140),
      username: username.slice(0, 100),
      profilePic:
        typeof data.profile_pic === 'string' && data.profile_pic.startsWith('https://')
          ? data.profile_pic.slice(0, 800)
          : '',
    };
  } catch {
    return { name: '', username: '', profilePic: '' };
  }
}
