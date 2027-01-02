import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  fsListCollection,
  fsPatchDoc,
  fsTimestamp,
  getAdminContext,
  sanitizeDocId,
  type ServerFirestoreContext,
} from './firestoreAdmin.ts';

/**
 * Immutable Server-Generated Super Admin Audit Logging Service (Phase 8).
 *
 * Security invariants:
 * - Never stores passwords, access tokens, API keys, private keys, cookies, or payment secrets.
 * - Writes to Firestore `auditLogs/{logId}` when Admin Firestore context is configured.
 * - When Admin Firestore credentials are not yet configured, records durably in
 *   `.data/audit-logs.jsonl` (mode 0600) so no administrative action is ever silently dropped.
 * - Client SDK write access to `auditLogs` is strictly denied in firestore.rules.
 */

export type AuditActionType =
  | 'admin_login'
  | 'client_activated'
  | 'client_suspended'
  | 'client_reactivated'
  | 'client_edited'
  | 'client_soft_deleted'
  | 'client_recovered'
  | 'client_permanently_deleted'
  | 'credits_added'
  | 'credits_deducted'
  | 'credits_bonus_granted'
  | 'credits_balance_set'
  | 'unlimited_ai_updated'
  | 'client_plan_changed'
  | 'client_subscription_updated'
  | 'subscription_plan_saved'
  | 'credit_pricing_updated'
  | 'credit_refund'
  | 'package_created'
  | 'package_updated'
  | 'package_toggled'
  | 'manual_billing_config_updated'
  | 'system_settings_updated'
  | 'ai_provider_settings_updated'
  | 'api_credentials_updated'
  | 'page_ai_disabled'
  | 'page_ai_enabled'
  | 'payment_status_verified'
  | 'payment_approved'
  | 'payment_rejected'
  | 'payment_correction_note'
  | 'admin_added'
  | 'admin_role_updated'
  | 'admin_removed'
  | 'credit_report_exported'
  | 'revenue_report_exported'
  | 'support_request_updated'
  | 'assistant_settings_updated'
  | 'sales_agent_toggled'
  | 'sales_agent_config_updated'
  | 'notification_dismissed';

export interface AuditLogEntry {
  logId: string;
  adminId: string;
  adminEmail: string;
  action: AuditActionType;
  targetType:
    | 'client'
    | 'page'
    | 'credit'
    | 'payment'
    | 'package'
    | 'subscription'
    | 'billing'
    | 'setting'
    | 'admin'
    | 'system'
    | 'support'
    | 'notification';
  targetId: string;
  previousValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: string;
  timestamp: string;
  metadata: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN =
  /token|secret|password|apikey|api_key|privatekey|private_key|authorization|signature|cookie|credential|card|cvv|pin/i;

export function sanitizeAuditPayload(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[depth_limit]';
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (value.length > 400) return `${value.slice(0, 400)}...`;
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeAuditPayload(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeAuditPayload(val, depth + 1);
      }
    }
    return out;
  }
  return String(value).slice(0, 120);
}

function getLocalAuditFilePath(): string {
  const configured = (process.env['AUDIT_LOG_PATH'] || '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), '.data', 'audit-logs.jsonl');
}

function appendLocalAuditLog(entry: AuditLogEntry): void {
  const filePath = getLocalAuditFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Best-effort POSIX permission lock
  }
}

function readLocalAuditLogs(maxItems = 200): AuditLogEntry[] {
  const filePath = getLocalAuditFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const lines = fs
      .readFileSync(filePath, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const out: AuditLogEntry[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < maxItems; i--) {
      try {
        const parsed = JSON.parse(lines[i]) as AuditLogEntry;
        if (parsed && parsed.logId && parsed.action) out.push(parsed);
      } catch {
        // Skip malformed line
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function recordAdminAuditLog(
  input: {
    adminId: string;
    adminEmail: string;
    action: AuditActionType;
    targetType: AuditLogEntry['targetType'];
    targetId: string;
    previousValue?: Record<string, unknown> | null;
    newValue?: Record<string, unknown> | null;
    reason: string;
    metadata?: Record<string, unknown>;
  },
  preferredCtx?: ServerFirestoreContext | null
): Promise<AuditLogEntry> {
  const nowIso = new Date().toISOString();
  const logId = sanitizeDocId(`log_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`);

  const entry: AuditLogEntry = {
    logId,
    adminId: sanitizeDocId(input.adminId),
    adminEmail: input.adminEmail.trim().slice(0, 180),
    action: input.action,
    targetType: input.targetType,
    targetId: String(input.targetId || '').trim().slice(0, 160),
    previousValue: input.previousValue
      ? (sanitizeAuditPayload(input.previousValue) as Record<string, unknown>)
      : null,
    newValue: input.newValue
      ? (sanitizeAuditPayload(input.newValue) as Record<string, unknown>)
      : null,
    reason: String(input.reason || '').trim().slice(0, 300),
    timestamp: nowIso,
    metadata: input.metadata
      ? (sanitizeAuditPayload(input.metadata) as Record<string, unknown>)
      : {},
  };

  let wroteFirestore = false;
  const ctx = preferredCtx || (await getAdminContext().catch(() => null));
  if (ctx) {
    try {
      await fsPatchDoc(ctx, `auditLogs/${logId}`, {
        ...entry,
        timestamp: fsTimestamp(nowIso),
      });
      wroteFirestore = true;
    } catch {
      wroteFirestore = false;
    }
  }

  if (!wroteFirestore) {
    try {
      appendLocalAuditLog(entry);
    } catch {
      // Never break request flow on audit append failure, log minimal event
      console.error(JSON.stringify({ scope: 'audit_log', outcome: 'persist_failed', action: entry.action }));
    }
  }

  return entry;
}

export async function listAuditLogs(
  ctx: ServerFirestoreContext | null,
  options?: { action?: string; targetType?: string; search?: string; maxItems?: number }
): Promise<{ logs: AuditLogEntry[]; source: 'firestore' | 'merged_local' | 'local_fallback' }> {
  const maxItems = Math.min(300, Math.max(10, options?.maxItems ?? 150));
  let fsLogs: AuditLogEntry[] = [];
  let fsLoaded = false;

  if (ctx) {
    try {
      const docs = await fsListCollection(ctx, 'auditLogs', maxItems);
      fsLogs = docs.map((d) => ({
        logId: String(d.logId || d.__id || ''),
        adminId: String(d.adminId || ''),
        adminEmail: String(d.adminEmail || ''),
        action: String(d.action || 'system_settings_updated') as AuditActionType,
        targetType: String(d.targetType || 'system') as AuditLogEntry['targetType'],
        targetId: String(d.targetId || ''),
        previousValue:
          d.previousValue && typeof d.previousValue === 'object'
            ? (d.previousValue as Record<string, unknown>)
            : null,
        newValue:
          d.newValue && typeof d.newValue === 'object'
            ? (d.newValue as Record<string, unknown>)
            : null,
        reason: String(d.reason || ''),
        timestamp: String(d.timestamp || ''),
        metadata:
          d.metadata && typeof d.metadata === 'object'
            ? (d.metadata as Record<string, unknown>)
            : {},
      }));
      fsLoaded = true;
    } catch {
      fsLoaded = false;
    }
  }

  const localLogs = readLocalAuditLogs(maxItems);
  const byId = new Map<string, AuditLogEntry>();
  for (const item of [...fsLogs, ...localLogs]) {
    if (item.logId && !byId.has(item.logId)) {
      byId.set(item.logId, item);
    }
  }

  let items = Array.from(byId.values()).sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  if (options?.action && options.action !== 'all') {
    items = items.filter((i) => i.action === options.action);
  }
  if (options?.targetType && options.targetType !== 'all') {
    items = items.filter((i) => i.targetType === options.targetType);
  }
  if (options?.search?.trim()) {
    const q = options.search.trim().toLowerCase();
    items = items.filter(
      (i) =>
        i.logId.toLowerCase().includes(q) ||
        i.adminEmail.toLowerCase().includes(q) ||
        i.adminId.toLowerCase().includes(q) ||
        i.targetId.toLowerCase().includes(q) ||
        i.reason.toLowerCase().includes(q) ||
        i.action.toLowerCase().includes(q)
    );
  }

  const source: 'firestore' | 'merged_local' | 'local_fallback' =
    fsLoaded && localLogs.length > 0 ? 'merged_local' : fsLoaded ? 'firestore' : 'local_fallback';

  return { logs: items.slice(0, maxItems), source };
}
