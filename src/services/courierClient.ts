import type { User } from 'firebase/auth';

export interface SafeCourierConfig {
  connected: boolean;
  provider: 'steadfast';
  apiKeyLast4: string;
  merchantId: string;
  storeId: string;
  pickupAddress: string;
  contactPhone: string;
  pickupInfo: string;
  updatedAt: string;
}

export interface BookOrderOverride {
  orderId: string;
  recipientName?: string;
  recipientPhone?: string;
  recipientAddress?: string;
  codAmount?: number;
  note?: string;
}

export interface BookOrderResponse {
  orderId: string;
  ok: boolean;
  consignmentId?: string;
  trackingCode?: string;
  trackingUrl?: string;
  deliveryStatus?: string;
  bookedAt?: string;
  error?: string;
  errorCode?: string;
}

export interface BulkBookResponse {
  ok: boolean;
  succeeded: number;
  failed: number;
  total: number;
  results: BookOrderResponse[];
  error?: string;
}

export interface TrackOrderResponse {
  ok: boolean;
  deliveryStatus?: string;
  message?: string;
  consignmentId?: string;
  trackingCode?: string;
  trackingUrl?: string;
  checkedAt?: string;
  error?: string;
}

export async function fetchSteadfastConfig(
  user: User
): Promise<{ ok: boolean; config?: SafeCourierConfig; error?: string }> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/config', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: SafeCourierConfig;
    error?: string;
  };
  if (!resp.ok || !data.config) {
    return { ok: false, error: data.error || 'কুরিয়ার সেটিংস লোড করা যায়নি।' };
  }
  return { ok: true, config: data.config };
}

export async function saveSteadfastConfig(
  user: User,
  payload: {
    apiKey?: string;
    secretKey?: string;
    merchantId: string;
    storeId: string;
    pickupAddress: string;
    contactPhone: string;
    pickupInfo: string;
  }
): Promise<{ ok: boolean; config?: SafeCourierConfig; message?: string; error?: string }> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/config', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: SafeCourierConfig;
    message?: string;
    error?: string;
  };
  if (!resp.ok) {
    return { ok: false, error: data.error || 'কুরিয়ার তথ্য সংরক্ষণ করা যায়নি।' };
  }
  return { ok: true, config: data.config, message: data.message };
}

export async function disconnectSteadfastConfig(
  user: User
): Promise<{ ok: boolean; config?: SafeCourierConfig; message?: string; error?: string }> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/config', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: SafeCourierConfig;
    message?: string;
    error?: string;
  };
  if (!resp.ok) {
    return { ok: false, error: data.error || 'সংযোগ বিচ্ছিন্ন করা যায়নি।' };
  }
  return { ok: true, config: data.config, message: data.message };
}

export async function bookSingleSteadfastOrder(
  user: User,
  payload: BookOrderOverride
): Promise<BookOrderResponse> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/book', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as BookOrderResponse;
  return {
    ...data,
    orderId: data.orderId || payload.orderId,
    ok: Boolean(resp.ok && data.ok),
    error: data.error || (!resp.ok ? 'কুরিয়ার বুকিং ব্যর্থ হয়েছে।' : undefined),
  };
}

export async function bookBulkSteadfastOrders(
  user: User,
  orderIds: string[]
): Promise<BulkBookResponse> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/book-bulk', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderIds }),
  });
  const data = (await resp.json().catch(() => ({}))) as BulkBookResponse;
  if (!resp.ok && !Array.isArray(data.results)) {
    return {
      ok: false,
      succeeded: 0,
      failed: orderIds.length,
      total: orderIds.length,
      results: [],
      error: data.error || 'বাল্ক কুরিয়ার বুকিং ব্যর্থ হয়েছে।',
    };
  }
  return data;
}

export async function trackSteadfastOrder(
  user: User,
  orderId: string
): Promise<TrackOrderResponse> {
  const token = await user.getIdToken();
  const resp = await fetch('/api/courier/steadfast/track', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ orderId }),
  });
  const data = (await resp.json().catch(() => ({}))) as TrackOrderResponse;
  return {
    ...data,
    ok: Boolean(resp.ok && data.ok),
    error: data.error || (!resp.ok ? data.message || 'ট্র্যাকিং তথ্য পাওয়া যায়নি।' : undefined),
  };
}

export async function downloadServerOrdersCsv(
  user: User,
  filters: {
    status?: string;
    courierStatus?: string;
    from?: string;
    to?: string;
    ids?: string[];
  }
): Promise<{ ok: boolean; error?: string }> {
  const token = await user.getIdToken();
  const params = new URLSearchParams();
  if (filters.status && filters.status !== 'all') params.set('status', filters.status);
  if (filters.courierStatus && filters.courierStatus !== 'all') {
    params.set('courierStatus', filters.courierStatus);
  }
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  if (filters.ids && filters.ids.length > 0) params.set('ids', filters.ids.join(','));

  const resp = await fetch(`/api/orders/export-csv?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: err.error || 'CSV ডাউনলোড করা যায়নি।' };
  }

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `salespilot-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return { ok: true };
}
