import type { User } from 'firebase/auth';
import { fetchWithFirebaseAuth } from '../lib/authedFetch';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, withFirestoreRetry } from '../lib/firebase';

export interface CommentKeywordRuleItem {
  id: string;
  keywords: string[];
  matchMode: 'contains' | 'exact';
  publicReply: string;
  privateReply: string;
  useAI: boolean;
  enabled: boolean;
}

export interface CommentAutomationRecord {
  automationId: string;
  tenantId: string;
  pageId: string;
  pageName: string;
  enabled: boolean;
  selectedPostIds: string[];
  publicReplyEnabled: boolean;
  publicReplyTemplate: string;
  privateReplyEnabled: boolean;
  privateReplyTemplate: string;
  aiReplyEnabled: boolean;
  keywordRules: CommentKeywordRuleItem[];
  fallbackPublicReply: string;
  fallbackPrivateReply: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CommentLogRecord {
  logId: string;
  pageId: string;
  pageName: string;
  postId: string;
  commentId: string;
  commenterName: string;
  commentText: string;
  matchedKeyword: string;
  usedAI: boolean;
  publicReplyStatus: 'sent' | 'failed' | 'skipped';
  publicReplyError: string;
  privateReplyStatus: 'sent' | 'failed' | 'skipped' | 'skipped_policy_expired' | 'skipped_duplicate';
  privateReplyError: string;
  createdAt: string;
}

export interface FacebookPostItem {
  id: string;
  message: string;
  createdTime: string;
  permalinkUrl: string;
}

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `auto_${Date.now()}`;
}

export async function listCommentAutomations(uid: string): Promise<CommentAutomationRecord[]> {
  const path = `tenants/${uid}/commentAutomations`;
  try {
    const q = query(
      collection(db, 'tenants', uid, 'commentAutomations'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const snap = await withFirestoreRetry(() => getDocs(q));
    const list: CommentAutomationRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      list.push({
        automationId: d.automationId || docSnap.id,
        tenantId: d.tenantId,
        pageId: d.pageId || '',
        pageName: d.pageName || '',
        enabled: Boolean(d.enabled),
        selectedPostIds: Array.isArray(d.selectedPostIds) ? d.selectedPostIds : [],
        publicReplyEnabled: Boolean(d.publicReplyEnabled),
        publicReplyTemplate: d.publicReplyTemplate || '',
        privateReplyEnabled: Boolean(d.privateReplyEnabled),
        privateReplyTemplate: d.privateReplyTemplate || '',
        aiReplyEnabled: Boolean(d.aiReplyEnabled),
        keywordRules: Array.isArray(d.keywordRules) ? d.keywordRules : [],
        fallbackPublicReply: d.fallbackPublicReply || '',
        fallbackPrivateReply: d.fallbackPrivateReply || '',
        createdAt: d.createdAt?.toDate?.()?.toISOString?.() || '',
        updatedAt: d.updatedAt?.toDate?.()?.toISOString?.() || '',
      });
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function saveCommentAutomation(
  uid: string,
  record: CommentAutomationRecord,
  isNew: boolean
): Promise<void> {
  const id = safeId(record.automationId);
  const path = `tenants/${uid}/commentAutomations/${id}`;
  const ref = doc(db, 'tenants', uid, 'commentAutomations', id);

  const normalizedRules = (record.keywordRules || []).slice(0, 40).map((r, i) => ({
    id: r.id || `rule_${i}`,
    keywords: (r.keywords || []).map((k) => k.trim()).filter(Boolean),
    matchMode: r.matchMode === 'exact' ? 'exact' : 'contains',
    publicReply: (r.publicReply || '').slice(0, 600),
    privateReply: (r.privateReply || '').slice(0, 1000),
    useAI: Boolean(r.useAI),
    enabled: r.enabled !== false,
  }));

  try {
    const payload = {
      automationId: id,
      tenantId: uid,
      ownerId: uid,
      pageId: safeId(record.pageId),
      pageName: (record.pageName || '').slice(0, 160),
      enabled: Boolean(record.enabled),
      selectedPostIds: (record.selectedPostIds || []).slice(0, 50),
      publicReplyEnabled: Boolean(record.publicReplyEnabled),
      publicReplyTemplate: (record.publicReplyTemplate || '').slice(0, 1000),
      privateReplyEnabled: Boolean(record.privateReplyEnabled),
      privateReplyTemplate: (record.privateReplyTemplate || '').slice(0, 1500),
      aiReplyEnabled: Boolean(record.aiReplyEnabled),
      keywordRules: normalizedRules,
      fallbackPublicReply: (record.fallbackPublicReply || '').slice(0, 1000),
      fallbackPrivateReply: (record.fallbackPrivateReply || '').slice(0, 1500),
      updatedAt: serverTimestamp(),
      ...(isNew ? { createdAt: serverTimestamp() } : {}),
    };
    await setDoc(ref, payload, { merge: !isNew });
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteCommentAutomation(uid: string, automationId: string): Promise<void> {
  const id = safeId(automationId);
  const path = `tenants/${uid}/commentAutomations/${id}`;
  try {
    await deleteDoc(doc(db, 'tenants', uid, 'commentAutomations', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function listCommentLogs(uid: string, maxItems = 40): Promise<CommentLogRecord[]> {
  try {
    const q = query(
      collection(db, 'tenants', uid, 'commentLogs'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(maxItems)
    );
    const snap = await getDocs(q);
    const items: CommentLogRecord[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      items.push({
        logId: d.logId || docSnap.id,
        pageId: d.pageId || '',
        pageName: d.pageName || '',
        postId: d.postId || '',
        commentId: d.commentId || '',
        commenterName: d.commenterName || 'Facebook User',
        commentText: d.commentText || '',
        matchedKeyword: d.matchedKeyword || '',
        usedAI: Boolean(d.usedAI),
        publicReplyStatus: d.publicReplyStatus || 'skipped',
        publicReplyError: d.publicReplyError || '',
        privateReplyStatus: d.privateReplyStatus || 'skipped',
        privateReplyError: d.privateReplyError || '',
        createdAt: d.createdAt?.toDate?.()?.toISOString?.() || '',
      });
    });
    return items;
  } catch {
    // Fallback without orderBy if index isn't built yet
    try {
      const q = query(
        collection(db, 'tenants', uid, 'commentLogs'),
        where('ownerId', '==', uid),
        limit(maxItems)
      );
      const snap = await getDocs(q);
      const items: CommentLogRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        items.push({
          logId: d.logId || docSnap.id,
          pageId: d.pageId || '',
          pageName: d.pageName || '',
          postId: d.postId || '',
          commentId: d.commentId || '',
          commenterName: d.commenterName || 'Facebook User',
          commentText: d.commentText || '',
          matchedKeyword: d.matchedKeyword || '',
          usedAI: Boolean(d.usedAI),
          publicReplyStatus: d.publicReplyStatus || 'skipped',
          publicReplyError: d.publicReplyError || '',
          privateReplyStatus: d.privateReplyStatus || 'skipped',
          privateReplyError: d.privateReplyError || '',
          createdAt: d.createdAt?.toDate?.()?.toISOString?.() || '',
        });
      });
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return items;
    } catch {
      return [];
    }
  }
}

export async function fetchPagePostsFromServer(
  user: User,
  pageId: string
): Promise<{ ok: boolean; posts: FacebookPostItem[]; error?: string }> {
  const resp = await fetchWithFirebaseAuth(
    `/api/meta/pages/${encodeURIComponent(pageId)}/posts`,
    { method: 'GET' },
    { user }
  );
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    posts?: FacebookPostItem[];
    error?: string;
  };
  if (!resp.ok) {
    return {
      ok: false,
      posts: [],
      error: data.error || 'পোস্ট তালিকা লোড করা যায়নি।',
    };
  }
  return {
    ok: true,
    posts: Array.isArray(data.posts) ? data.posts : [],
  };
}
