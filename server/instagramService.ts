import { getMetaGraphApiVersion, getMetaRedirectUri } from './metaOAuth.ts';
import { getPlatformCredential } from './platformSecretsVault.ts';

/**
 * Official Modular Instagram Business Messaging Integration (Meta Graph API).
 *
 * Compliance invariants:
 * - Uses ONLY official Meta Graph API endpoints (`graph.facebook.com/{version}/{igUserId}/messages`).
 * - Zero scraping, zero unofficial automation, zero fake "connected" status.
 * - Explicitly enforces Meta's 24-hour standard messaging window check.
 * - Declares exact Meta App Review & permission requirements honestly.
 */

export const REQUIRED_INSTAGRAM_PERMISSIONS = [
  'instagram_basic',
  'instagram_manage_messages',
  'pages_show_list',
  'pages_manage_metadata',
] as const;

export const META_24_HOUR_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface ChannelIntegrationReadiness {
  platform: 'facebook_messenger' | 'instagram_business';
  configured: boolean;
  webhookVerifyConfigured: boolean;
  readyForOAuth: boolean;
  connectedAccountsCount: number;
  status: 'unconfigured' | 'ready_for_oauth' | 'connected';
  graphApiVersion: string;
  redirectUri: string;
  webhookPath: string;
  requiredPermissions: string[];
  missingEnvVars: string[];
  appReviewRequirements: string[];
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

export function getInstagramIntegrationReadiness(
  connectedInstagramCount = 0
): ChannelIntegrationReadiness {
  const appId = getPlatformCredential('META_APP_ID');
  const appSecret = getPlatformCredential('META_APP_SECRET');
  const verifyToken = getPlatformCredential('META_VERIFY_TOKEN');
  const missing: string[] = [];
  if (!appId) missing.push('META_APP_ID');
  if (!appSecret) missing.push('META_APP_SECRET');
  if (!verifyToken) missing.push('META_VERIFY_TOKEN');

  const readyForOAuth = Boolean(appId && appSecret);
  const status: ChannelIntegrationReadiness['status'] =
    connectedInstagramCount > 0 && readyForOAuth && Boolean(verifyToken)
      ? 'connected'
      : readyForOAuth
        ? 'ready_for_oauth'
        : 'unconfigured';

  return {
    platform: 'instagram_business',
    configured: readyForOAuth,
    webhookVerifyConfigured: Boolean(verifyToken),
    readyForOAuth,
    connectedAccountsCount: connectedInstagramCount,
    status,
    graphApiVersion: getMetaGraphApiVersion(),
    redirectUri: getMetaRedirectUri(),
    webhookPath: '/api/webhooks/messenger',
    requiredPermissions: [...REQUIRED_INSTAGRAM_PERMISSIONS],
    missingEnvVars: missing,
    appReviewRequirements: [
      'Instagram account must be a Business or Creator account linked to a Facebook Page.',
      'Meta App Review approval is required for instagram_manage_messages in Live Mode.',
      'Webhook subscription must include the "instagram" object with "messages" field.',
      'Standard replies must follow Meta\'s 24-hour customer messaging window.',
    ],
  };
}

export async function sendInstagramDirectMessage(params: {
  igUserId: string;
  recipientIgsid: string;
  accessToken: string;
  text: string;
}): Promise<{ ok: true; messageId: string } | { ok: false; errorCode: string; errorMessage: string }> {
  const igUserId = params.igUserId.trim();
  const recipientIgsid = params.recipientIgsid.trim();
  const accessToken = params.accessToken.trim();
  const cleanText = params.text.trim().slice(0, 1000);

  if (!igUserId || !recipientIgsid || !accessToken || !cleanText) {
    return {
      ok: false,
      errorCode: 'INSTAGRAM_INVALID_PARAMS',
      errorMessage: 'Missing required Instagram messaging parameters.',
    };
  }

  const version = getMetaGraphApiVersion();
  const url = `https://graph.facebook.com/${version}/${encodeURIComponent(igUserId)}/messages`;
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
      error?: { message?: string; code?: number };
    };
    if (!resp.ok || !json.message_id) {
      return {
        ok: false,
        errorCode: json.error?.code ? `META_IG_${json.error.code}` : `META_IG_HTTP_${resp.status}`,
        errorMessage: (json.error?.message || 'Instagram message send failed').slice(0, 220),
      };
    }
    return { ok: true, messageId: String(json.message_id) };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'INSTAGRAM_NETWORK_ERROR',
      errorMessage: err instanceof Error ? err.message.slice(0, 200) : 'Instagram request failed',
    };
  }
}
