import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Download,
  ExternalLink,
  Lock,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { ChannelGlyph } from '../components/ChannelGlyph';
import { AppLink } from '../components/AppLink';
import { useApp } from '../context/AppContext';
import type { OrderRecord, OrderStatus } from '../types/saas';
import { buildOrdersCsv } from '../utils/csvExport';
import {
  bookBulkSteadfastOrders,
  bookSingleSteadfastOrder,
  downloadServerOrdersCsv,
  trackSteadfastOrder,
  type TrackOrderResponse,
} from '../services/courierClient';

const STATUS_META: Record<OrderStatus, { labelBn: string; cls: string }> = {
  Pending: { labelBn: 'পেন্ডিং', cls: 'bg-amber-50 text-amber-700' },
  Confirmed: { labelBn: 'কনফার্মড', cls: 'bg-emerald-50 text-emerald-700' },
  Processing: { labelBn: 'প্রসেসিং', cls: 'bg-blue-50 text-blue-700' },
  Shipped: { labelBn: 'শিপড', cls: 'bg-indigo-50 text-indigo-700' },
  Delivered: { labelBn: 'ডেলিভারড', cls: 'bg-green-50 text-green-800' },
  Cancelled: { labelBn: 'বাতিল', cls: 'bg-rose-50 text-rose-700' },
};

const PAYMENT_LABEL_BN: Record<string, string> = {
  cod: 'ক্যাশ অন ডেলিভারি (COD)',
  bkash: 'বিকাশ (bKash)',
  nagad: 'নগদ (Nagad)',
  bank_transfer: 'ব্যাংক ট্রান্সফার',
  other: 'অন্যান্য',
};

const ALL_STATUSES: OrderStatus[] = [
  'Pending',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

const COURIER_STATUS_META: Record<
  NonNullable<OrderRecord['courierBookingStatus']>,
  { labelBn: string; cls: string }
> = {
  not_booked: { labelBn: 'বুক করা হয়নি', cls: 'bg-gray-100 text-gray-600' },
  pending: { labelBn: 'প্রসেসিং', cls: 'bg-amber-50 text-amber-700' },
  booked: { labelBn: 'বুকড', cls: 'bg-emerald-50 text-emerald-700' },
  failed: { labelBn: 'ব্যর্থ', cls: 'bg-rose-50 text-rose-700' },
  cancelled: { labelBn: 'বাতিল', cls: 'bg-gray-200 text-gray-700' },
};

export function OrdersView() {
  const {
    user,
    orders,
    setOrders,
    tenant,
    isCloudSynced,
    persistOrder,
    removeOrderCloud,
    showToast,
  } = useApp();
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [courierFilter, setCourierFilter] = useState<
    'all' | NonNullable<OrderRecord['courierBookingStatus']>
  >('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [detailOrder, setDetailOrder] = useState<OrderRecord | null>(null);
  const [bulkStatus, setBulkStatus] = useState<OrderStatus>('Confirmed');
  const [dateRange, setDateRange] = useState('সব সময়');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Phase 6: Steadfast Courier booking & tracking state
  const [bookingOrder, setBookingOrder] = useState<{
    order: OrderRecord;
    recipientName: string;
    recipientPhone: string;
    recipientAddress: string;
    codAmount: string;
    note: string;
  } | null>(null);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [bulkBookingSubmitting, setBulkBookingSubmitting] = useState(false);
  const [trackingModal, setTrackingModal] = useState<{
    order: OrderRecord;
    loading: boolean;
    data?: TrackOrderResponse;
  } | null>(null);

  const [newOrder, setNewOrder] = useState({
    customerName: '',
    phone: '',
    address: '',
    productSummary: '',
    quantity: '1',
    deliveryCharge: '80',
    totalAmount: '',
  });

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (courierFilter !== 'all') {
        const cSt = o.courierBookingStatus || 'not_booked';
        if (cSt !== courierFilter) return false;
      }
      if (dateFrom && o.createdAt && o.createdAt.slice(0, 10) < dateFrom) return false;
      if (dateTo && o.createdAt && o.createdAt.slice(0, 10) > dateTo) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          o.customerName.toLowerCase().includes(q) ||
          o.orderNumber.toLowerCase().includes(q) ||
          o.phone.includes(q) ||
          o.productSummary.toLowerCase().includes(q) ||
          (o.courierConsignmentId || '').toLowerCase().includes(q) ||
          (o.courierTrackingCode || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [orders, statusFilter, courierFilter, dateFrom, dateTo, searchQuery]);

  const totalAmountAll = orders.reduce((s, o) => s + o.totalAmount, 0);
  const pendingCount = orders.filter((o) => o.status === 'Pending').length;
  const confirmedCount = orders.filter((o) => o.status === 'Confirmed').length;
  const cancelledCount = orders.filter((o) => o.status === 'Cancelled').length;

  const toggleSelectAll = () => {
    if (selectedIds.length === filtered.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filtered.map((o) => o.id));
    }
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleStatusChange = (id: string, status: OrderStatus) => {
    const existing = orders.find((o) => o.id === id);
    if (existing) {
      const updated = { ...existing, status, edited: true };
      void persistOrder(updated, false);
    }
    setOrders((prev) =>
      prev.map((o) => (o.id === id ? { ...o, status, edited: true } : o))
    );
    setDetailOrder((curr) => (curr && curr.id === id ? { ...curr, status, edited: true } : curr));
    showToast(
      `অর্ডার স্ট্যাটাস "${STATUS_META[status].labelBn}" এ আপডেট হয়েছে।`
    );
  };

  const handleBulkStatusApply = () => {
    if (selectedIds.length === 0) return;
    orders
      .filter((o) => selectedIds.includes(o.id))
      .forEach((o) => {
        void persistOrder({ ...o, status: bulkStatus, edited: true }, false);
      });
    setOrders((prev) =>
      prev.map((o) =>
        selectedIds.includes(o.id) ? { ...o, status: bulkStatus, edited: true } : o
      )
    );
    showToast(
      `${selectedIds.length}টি অর্ডার "${STATUS_META[bulkStatus].labelBn}" এ আপডেট হয়েছে।`
    );
    setSelectedIds([]);
  };

  const openBookingModal = (order: OrderRecord) => {
    setBookingOrder({
      order,
      recipientName: order.customerName,
      recipientPhone: order.phone,
      recipientAddress: order.address,
      codAmount: String(order.totalAmount),
      note: order.customerNote || '',
    });
  };

  const handleConfirmSingleBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingOrder) return;
    if (!user || !isCloudSynced) {
      showToast('কুরিয়ার বুকিং করতে আগে লগইন ও ইমেইল যাচাই করুন।', 'warning');
      return;
    }

    setBookingSubmitting(true);
    const res = await bookSingleSteadfastOrder(user, {
      orderId: bookingOrder.order.id,
      recipientName: bookingOrder.recipientName.trim(),
      recipientPhone: bookingOrder.recipientPhone.trim(),
      recipientAddress: bookingOrder.recipientAddress.trim(),
      codAmount: Number(bookingOrder.codAmount),
      note: bookingOrder.note.trim(),
    });
    setBookingSubmitting(false);

    if (!res.ok) {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === bookingOrder.order.id
            ? { ...o, courierProvider: 'steadfast', courierBookingStatus: 'failed', courierLastError: res.error }
            : o
        )
      );
      showToast(res.error || 'কুরিয়ার বুকিং ব্যর্থ হয়েছে।', 'warning');
      return;
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === bookingOrder.order.id
          ? {
              ...o,
              courierProvider: 'steadfast',
              courierBookingStatus: 'booked',
              courierConsignmentId: res.consignmentId,
              courierTrackingCode: res.trackingCode,
              courierTrackingUrl: res.trackingUrl,
              courierBookedAt: res.bookedAt,
              courierDeliveryStatus: res.deliveryStatus,
              courierLastError: '',
            }
          : o
      )
    );
    showToast(`Steadfast বুকিং সফল! Consignment ID: ${res.consignmentId}`);
    setBookingOrder(null);
  };

  const handleBulkCourierBooking = async () => {
    if (selectedIds.length === 0) return;
    if (!user || !isCloudSynced) {
      showToast('বাল্ক কুরিয়ার বুকিং করতে আগে লগইন ও ইমেইল যাচাই করুন।', 'warning');
      return;
    }
    setBulkBookingSubmitting(true);
    const res = await bookBulkSteadfastOrders(user, selectedIds);
    setBulkBookingSubmitting(false);

    if (res.results && res.results.length > 0) {
      const byId = new Map(res.results.map((r) => [r.orderId, r]));
      setOrders((prev) =>
        prev.map((o) => {
          const item = byId.get(o.id);
          if (!item) return o;
          if (item.ok) {
            return {
              ...o,
              courierProvider: 'steadfast',
              courierBookingStatus: 'booked',
              courierConsignmentId: item.consignmentId,
              courierTrackingCode: item.trackingCode,
              courierTrackingUrl: item.trackingUrl,
              courierBookedAt: item.bookedAt,
              courierDeliveryStatus: item.deliveryStatus,
              courierLastError: '',
            };
          }
          return {
            ...o,
            courierProvider: 'steadfast',
            courierBookingStatus: o.courierBookingStatus === 'booked' ? 'booked' : 'failed',
            courierLastError: item.error,
          };
        })
      );
    }

    if (res.error && res.succeeded === 0) {
      showToast(res.error, 'warning');
    } else {
      showToast(`বাল্ক বুকিং সম্পন্ন: ${res.succeeded}টি সফল, ${res.failed}টি ব্যর্থ।`, res.failed > 0 ? 'warning' : 'success');
      if (res.failed === 0) setSelectedIds([]);
    }
  };

  const handleOpenTracking = async (order: OrderRecord) => {
    setTrackingModal({ order, loading: true });
    if (!user || !isCloudSynced) {
      setTrackingModal({
        order,
        loading: false,
        data: {
          ok: false,
          error: 'লাইভ ট্র্যাকিং দেখতে লগইন ও ইমেইল যাচাই প্রয়োজন।',
        },
      });
      return;
    }
    const res = await trackSteadfastOrder(user, order.id);
    if (res.ok && res.deliveryStatus) {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? {
                ...o,
                courierDeliveryStatus: res.deliveryStatus,
                courierLastTrackingAt: res.checkedAt,
              }
            : o
        )
      );
    }
    setTrackingModal({ order, loading: false, data: res });
  };

  const handleDatePreset = (preset: string) => {
    setDateRange(preset);
    const today = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === 'আজ') {
      setDateFrom(fmt(today));
      setDateTo(fmt(today));
    } else if (preset === 'গত ৭ দিন') {
      const from = new Date(today.getTime() - 6 * 86_400_000);
      setDateFrom(fmt(from));
      setDateTo(fmt(today));
    } else if (preset === 'গত ৩০ দিন') {
      const from = new Date(today.getTime() - 29 * 86_400_000);
      setDateFrom(fmt(from));
      setDateTo(fmt(today));
    } else {
      setDateFrom('');
      setDateTo('');
    }
  };

  const handleExportCsv = async () => {
    const idsToExport = selectedIds.length > 0 ? selectedIds : undefined;
    if (user && isCloudSynced) {
      const serverRes = await downloadServerOrdersCsv(user, {
        status: statusFilter,
        courierStatus: courierFilter,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        ids: idsToExport,
      });
      if (serverRes.ok) {
        showToast(
          idsToExport
            ? `নির্বাচিত ${idsToExport.length}টি অর্ডার CSV হিসেবে ডাউনলোড হয়েছে।`
            : 'ফিল্টারকৃত অর্ডারসমূহ CSV হিসেবে ডাউনলোড হয়েছে।'
        );
        return;
      }
    }

    // Safe local fallback using identical hardened UTF-8 BOM + formula-injection helper
    const targetOrders = idsToExport
      ? filtered.filter((o) => idsToExport.includes(o.id))
      : filtered;
    const csv = buildOrdersCsv(
      targetOrders.map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        phone: o.phone,
        address: o.address,
        items: o.items?.map((i) => ({ productName: i.productName, quantity: i.quantity })),
        productSummary: o.productSummary,
        totalQuantity: o.quantity,
        subtotal: o.subtotal,
        deliveryCharge: o.deliveryCharge,
        totalAmount: o.totalAmount,
        paymentMethod: o.paymentMethod,
        status: o.status,
        courierProvider: o.courierProvider,
        courierConsignmentId: o.courierConsignmentId,
        courierTrackingCode: o.courierTrackingCode,
        createdAt: o.createdAt,
      }))
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `salespilot-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(`${targetOrders.length}টি অর্ডার CSV হিসেবে ডাউনলোড হয়েছে।`);
  };

  const handleCreateOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newOrder.totalAmount);
    if (
      !newOrder.customerName.trim() ||
      !newOrder.phone.trim() ||
      !newOrder.productSummary.trim() ||
      !amount
    ) {
      showToast('সব প্রয়োজনীয় তথ্য সঠিকভাবে পূরণ করুন।', 'warning');
      return;
    }
    const created: OrderRecord = {
      id: `ord_${Date.now()}`,
      tenantId: tenant.tenantId,
      orderNumber: String(Math.floor(1000 + Math.random() * 8999)),
      customerName: newOrder.customerName.trim(),
      phone: newOrder.phone.trim(),
      address: newOrder.address.trim() || 'ঢাকা',
      productSummary: newOrder.productSummary.trim(),
      quantity: Number(newOrder.quantity) || 1,
      deliveryCharge: Number(newOrder.deliveryCharge) || 80,
      totalAmount: amount,
      status: 'Pending',
      channel: 'facebook',
      dateLabel: 'আজ',
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setOrders((prev) => [created, ...prev]);
    void persistOrder(created, true);
    setCreateOpen(false);
    setNewOrder({
      customerName: '',
      phone: '',
      address: '',
      productSummary: '',
      quantity: '1',
      deliveryCharge: '80',
      totalAmount: '',
    });
    showToast(isCloudSynced ? 'নতুন অর্ডার ক্লাউডে যুক্ত হয়েছে।' : 'নতুন অর্ডার যুক্ত হয়েছে।');
  };

  const handleSaveDetailEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailOrder) return;
    const updated = { ...detailOrder, edited: true };
    setOrders((prev) => prev.map((o) => (o.id === detailOrder.id ? updated : o)));
    void persistOrder(updated, false);
    showToast(`অর্ডার #${detailOrder.orderNumber} এর তথ্য আপডেট হয়েছে।`);
    setDetailOrder(null);
  };

  const handleDeleteOrder = (id: string) => {
    setOrders((prev) => prev.filter((o) => o.id !== id));
    void removeOrderCloud(id);
    setSelectedIds((prev) => prev.filter((x) => x !== id));
    setDetailOrder(null);
    showToast('অর্ডার তালিকা থেকে মুছে ফেলা হয়েছে।', 'info');
  };

  return (
    <div className="space-y-4">
      {/* Top Header Bar matching Screenshot 4 */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <AppLink
            to="/dashboard"
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white inline-flex items-center justify-center text-gray-700 hover:bg-gray-50 shrink-0"
            aria-label="Back to Overview"
          >
            <ArrowLeft size={18} />
          </AppLink>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 leading-tight">অর্ডার</h1>
            <p className="text-xs sm:text-sm text-gray-500 tabular-nums">
              মোট {orders.length}টা · ৳{totalAmountAll.toLocaleString('en-US')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 h-10 rounded-xl border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 text-xs font-semibold"
            title="CSV ডাউনলোড"
          >
            <Download size={15} />
            CSV
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen((s) => !s)}
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white inline-flex items-center justify-center text-gray-700 hover:bg-gray-50"
            aria-label="Search orders"
          >
            <Search size={18} />
          </button>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setCourierFilter('all');
              setDateRange('সব সময়');
              setDateFrom('');
              setDateTo('');
              setSearchQuery('');
              showToast('সব ফিল্টার রিসেট করা হয়েছে।', 'info');
            }}
            className="w-10 h-10 rounded-xl border border-gray-200 bg-white inline-flex items-center justify-center text-gray-700 hover:bg-gray-50"
            title="ফিল্টার রিসেট"
          >
            <SlidersHorizontal size={18} />
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 h-10 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold whitespace-nowrap"
          >
            <Plus size={17} />
            নতুন
          </button>
        </div>
      </div>

      {/* Summary Counts Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-gray-200/80 px-4 py-3">
          <div className="text-xs text-gray-500">মোট অর্ডার</div>
          <div className="text-xl font-bold tabular-nums text-gray-900 mt-0.5">{orders.length}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 px-4 py-3">
          <div className="text-xs text-gray-500">পেন্ডিং</div>
          <div className="text-xl font-bold tabular-nums text-amber-700 mt-0.5">{pendingCount}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 px-4 py-3">
          <div className="text-xs text-gray-500">কনফার্মড</div>
          <div className="text-xl font-bold tabular-nums text-emerald-700 mt-0.5">{confirmedCount}</div>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200/80 px-4 py-3">
          <div className="text-xs text-gray-500">বাতিল</div>
          <div className="text-xl font-bold tabular-nums text-rose-600 mt-0.5">{cancelledCount}</div>
        </div>
      </div>

      {/* Search bar */}
      {searchOpen && (
        <div className="relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="কাস্টমারের নাম, ফোন নম্বর, অর্ডার ID বা পণ্যের নাম লিখুন..."
            className="w-full bg-white border border-gray-200 rounded-xl pl-10 pr-4 py-2.5 text-sm outline-none focus:border-[#D9571A]"
          />
        </div>
      )}

      {/* Date Range + Status Segmented Filter Strip matching Screenshot 4 */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <div className="relative shrink-0">
          <Calendar
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500"
          />
          <select
            value={dateRange}
            onChange={(e) => handleDatePreset(e.target.value)}
            aria-label="Date range"
            className="pl-8 pr-7 py-2 rounded-full border border-gray-200 bg-white text-xs sm:text-sm font-medium text-gray-700 outline-none"
          >
            <option>সব সময়</option>
            <option>আজ</option>
            <option>গত ৭ দিন</option>
            <option>গত ৩০ দিন</option>
          </select>
        </div>

        <select
          value={courierFilter}
          onChange={(e) =>
            setCourierFilter(
              e.target.value as 'all' | NonNullable<OrderRecord['courierBookingStatus']>
            )
          }
          aria-label="Courier status filter"
          className="px-3.5 py-2 rounded-full border border-gray-200 bg-white text-xs sm:text-sm font-medium text-gray-700 outline-none shrink-0"
        >
          <option value="all">কুরিয়ার: সব</option>
          <option value="not_booked">বুক হয়নি</option>
          <option value="booked">বুকড</option>
          <option value="pending">প্রসেসিং</option>
          <option value="failed">ব্যর্থ</option>
        </select>

        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`px-4 py-2 rounded-full border text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
            statusFilter === 'all'
              ? 'border-[#D9571A] bg-[#FFF5EE] text-[#D9571A]'
              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          সব {orders.length}
        </button>

        {ALL_STATUSES.map((st) => {
          const count = orders.filter((o) => o.status === st).length;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-4 py-2 rounded-full border text-xs sm:text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                statusFilter === st
                  ? 'border-[#D9571A] bg-[#FFF5EE] text-[#D9571A] font-semibold'
                  : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              {STATUS_META[st].labelBn} {count}
            </button>
          );
        })}
      </div>

      {/* Orders List / Table Container */}
      <div className="bg-white rounded-2xl border border-gray-200/90 overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={filtered.length > 0 && selectedIds.length === filtered.length}
              onChange={toggleSelectAll}
              className="w-4 h-4 rounded border-gray-300 text-[#D9571A] focus:ring-[#D9571A]"
            />
            <span>এই পেজের সব সিলেক্ট করুন</span>
          </label>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#D9571A] tabular-nums">
                {selectedIds.length}টি নির্বাচিত
              </span>
              <button
                type="button"
                disabled={bulkBookingSubmitting}
                onClick={handleBulkCourierBooking}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                <Truck size={13} />
                {bulkBookingSubmitting ? 'পাঠানো হচ্ছে...' : 'নির্বাচিত অর্ডার কুরিয়ারে পাঠান'}
              </button>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold"
              >
                <Download size={13} /> CSV
              </button>
              <select
                value={bulkStatus}
                onChange={(e) => setBulkStatus(e.target.value as OrderStatus)}
                aria-label="Bulk status"
                className="px-2.5 py-1 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 outline-none"
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_META[st].labelBn}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleBulkStatusApply}
                className="px-3 py-1 rounded-lg bg-[#D9571A] hover:bg-[#B8420E] text-white text-xs font-semibold"
              >
                আপডেট
              </button>
            </div>
          )}
        </div>

        {/* Mobile Card View matching Screenshot 4 */}
        <div className="divide-y divide-gray-100 md:hidden">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-sm text-gray-500">কোনো অর্ডার পাওয়া যায়নি।</div>
          ) : (
            filtered.map((ord) => {
              const st = STATUS_META[ord.status];
              return (
                <div key={ord.id} className="p-4 flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(ord.id)}
                    onChange={() => toggleOne(ord.id)}
                    className="w-4.5 h-4.5 mt-1 rounded border-gray-300 text-[#D9571A] shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setDetailOrder(ord)}
                      className="w-full text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-[15px] text-gray-900 truncate">
                            {ord.customerName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${st.cls}`}
                          >
                            {st.labelBn}
                          </span>
                        </div>
                        <span className="font-bold text-[15px] text-gray-900 tabular-nums shrink-0">
                          ৳{ord.totalAmount.toLocaleString('en-US')}
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center justify-between gap-2 mt-1">
                      <button
                        type="button"
                        onClick={() => setDetailOrder(ord)}
                        className="min-w-0 flex-1 space-y-1.5 text-left"
                      >
                        <p className="text-xs text-gray-600 truncate">{ord.productSummary}</p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
                          <ChannelGlyph channel={ord.channel} size="xs" />
                          <span className="font-mono">#{ord.orderNumber}</span>
                          <span>·</span>
                          <span>{ord.dateLabel}</span>
                          {ord.source === 'messenger_ai' && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFF5EE] text-[#D9571A] text-[10px] font-semibold">
                              Messenger AI
                            </span>
                          )}
                          {ord.edited && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-medium">
                              <Pencil size={10} /> Edited
                            </span>
                          )}
                        </div>
                      </button>

                      <a
                        href={`tel:${ord.phone}`}
                        className="w-10 h-10 rounded-full border border-emerald-200 bg-emerald-50/60 text-emerald-700 inline-flex items-center justify-center shrink-0"
                        aria-label={`Call ${ord.customerName}`}
                      >
                        <Phone size={16} />
                      </a>
                    </div>
                    <div className="flex items-center justify-end gap-2 mt-2.5 pt-2 border-t border-gray-100">
                      {ord.courierBookingStatus === 'booked' && ord.courierConsignmentId ? (
                        <button
                          type="button"
                          onClick={() => void handleOpenTracking(ord)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-[11px] font-semibold"
                        >
                          <Truck size={12} /> Tracking ({ord.courierConsignmentId})
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openBookingModal(ord)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FDF2EB] text-[#D9571A] text-[11px] font-semibold"
                        >
                          <Truck size={12} /> কুরিয়ার বুকিং
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-gray-50 text-xs font-semibold text-gray-500 border-b border-gray-100">
              <tr>
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3 whitespace-nowrap">অর্ডার ID</th>
                <th className="px-4 py-3 whitespace-nowrap">কাস্টমার</th>
                <th className="px-4 py-3 whitespace-nowrap">ফোন</th>
                <th className="px-4 py-3">পণ্য</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">মোট মূল্য</th>
                <th className="px-4 py-3 whitespace-nowrap">স্ট্যাটাস</th>
                <th className="px-4 py-3 whitespace-nowrap">কুরিয়ার</th>
                <th className="px-4 py-3 whitespace-nowrap">তারিখ</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">অ্যাকশন</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-8 text-center text-gray-500">
                    কোনো অর্ডার পাওয়া যায়নি।
                  </td>
                </tr>
              ) : (
                filtered.map((ord) => {
                  const cStatus = ord.courierBookingStatus || 'not_booked';
                  const cMeta = COURIER_STATUS_META[cStatus];
                  return (
                  <tr key={ord.id} className="hover:bg-gray-50/80 transition-colors">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(ord.id)}
                        onChange={() => toggleOne(ord.id)}
                        className="w-4 h-4 rounded border-gray-300 text-[#D9571A]"
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDetailOrder(ord)}
                        className="inline-flex items-center gap-1.5 font-mono text-xs text-[#D9571A] hover:underline"
                      >
                        <ChannelGlyph channel={ord.channel} size="xs" />#{ord.orderNumber}
                      </button>
                      {ord.source === 'messenger_ai' && (
                        <div className="mt-0.5">
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-[#FFF5EE] text-[#D9571A] text-[10px] font-semibold">
                            Messenger AI
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setDetailOrder(ord)}
                        className="hover:text-[#D9571A] transition-colors"
                      >
                        {ord.customerName}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-gray-600 tabular-nums whitespace-nowrap">
                      {ord.phone}
                    </td>
                    <td className="px-4 py-3 text-gray-600 max-w-[260px] truncate">
                      {ord.productSummary}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-gray-900 tabular-nums whitespace-nowrap">
                      ৳{ord.totalAmount.toLocaleString('en-US')}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <select
                        value={ord.status}
                        aria-label={`Change status for ${ord.orderNumber}`}
                        onChange={(e) => handleStatusChange(ord.id, e.target.value as OrderStatus)}
                        className={`px-2.5 py-1 rounded-full text-xs font-semibold outline-none cursor-pointer ${
                          STATUS_META[ord.status].cls
                        }`}
                      >
                        {ALL_STATUSES.map((st) => (
                          <option key={st} value={st} className="bg-white text-gray-900">
                            {STATUS_META[st].labelBn}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="space-y-1">
                        <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${cMeta.cls}`}>
                          {cMeta.labelBn}
                        </span>
                        {ord.courierConsignmentId && (
                          <div className="text-[10px] font-mono text-gray-500">
                            CID: {ord.courierConsignmentId}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">
                      {ord.dateLabel}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {ord.courierBookingStatus === 'booked' && (ord.courierConsignmentId || ord.courierTrackingCode) ? (
                          <button
                            type="button"
                            onClick={() => void handleOpenTracking(ord)}
                            className="px-2.5 h-8 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-semibold hover:bg-emerald-100"
                          >
                            Tracking
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openBookingModal(ord)}
                            className="px-2.5 h-8 rounded-full border border-[#FBCBB0] bg-[#FDF2EB] text-[#D9571A] text-[11px] font-semibold hover:bg-[#FDE7D8]"
                          >
                            কুরিয়ার বুকিং
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailOrder(ord)}
                          className="w-8 h-8 rounded-full border border-gray-200 bg-white text-gray-600 inline-flex items-center justify-center hover:text-[#D9571A] hover:border-[#FBCBB0]"
                          aria-label={`Edit ${ord.orderNumber}`}
                        >
                          <Pencil size={13} />
                        </button>
                        <a
                          href={`tel:${ord.phone}`}
                          className="w-8 h-8 rounded-full border border-emerald-200 bg-emerald-50/70 text-emerald-700 inline-flex items-center justify-center hover:bg-emerald-100"
                          aria-label={`Call ${ord.customerName}`}
                        >
                          <Phone size={14} />
                        </a>
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Detail / Edit Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <form
            onSubmit={handleSaveDetailEdit}
            className="bg-white rounded-2xl border border-gray-200 max-w-lg w-full p-6 space-y-4 shadow-xl max-h-[92vh] overflow-y-auto modal-panel-enter"
          >
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <ChannelGlyph channel={detailOrder.channel} size="sm" />
                <div>
                  <h3 className="text-lg font-bold text-gray-900 font-mono">
                    অর্ডার #{detailOrder.orderNumber}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {detailOrder.dateLabel}
                    {detailOrder.source === 'messenger_ai'
                      ? ' · Messenger AI অর্ডার'
                      : isCloudSynced
                      ? ' · ক্লাউড রেকর্ড'
                      : ' · ম্যানুয়াল অর্ডার'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrder(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">কাস্টমারের নাম</label>
                <input
                  type="text"
                  value={detailOrder.customerName}
                  onChange={(e) => setDetailOrder({ ...detailOrder, customerName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">ফোন নম্বর</label>
                <input
                  type="tel"
                  value={detailOrder.phone}
                  onChange={(e) => setDetailOrder({ ...detailOrder, phone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1 flex items-center gap-1">
                <MapPin size={12} /> ডেলিভারি ঠিকানা
              </label>
              <input
                type="text"
                value={detailOrder.address}
                onChange={(e) => setDetailOrder({ ...detailOrder, address: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">পণ্য</label>
              <input
                type="text"
                value={detailOrder.productSummary}
                onChange={(e) => setDetailOrder({ ...detailOrder, productSummary: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
              />
            </div>

            {detailOrder.items && detailOrder.items.length > 0 && (
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
                <div className="text-xs font-semibold text-gray-700">অর্ডারকৃত পণ্যের তালিকা (সার্ভার যাচাইকৃত)</div>
                <div className="space-y-1.5">
                  {detailOrder.items.map((it, idx) => (
                    <div key={`${it.productId}_${idx}`} className="flex items-center justify-between text-xs text-gray-700">
                      <span className="truncate pr-2">
                        {it.productName} × {it.quantity} (৳{it.unitPrice})
                      </span>
                      <span className="font-semibold tabular-nums shrink-0">
                        ৳{it.lineTotal.toLocaleString('en-US')}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="pt-2 border-t border-gray-200 grid grid-cols-2 gap-1 text-[11px] text-gray-600">
                  <div>
                    এলাকা:{' '}
                    <span className="font-medium text-gray-900">
                      {detailOrder.deliveryArea === 'inside_dhaka' ? 'ঢাকার ভিতরে' : 'ঢাকার বাইরে'}
                    </span>
                  </div>
                  <div className="text-right">
                    পেমেন্ট:{' '}
                    <span className="font-medium text-gray-900">
                      {PAYMENT_LABEL_BN[detailOrder.paymentMethod || 'cod'] || 'COD'}
                    </span>
                  </div>
                  {typeof detailOrder.subtotal === 'number' && (
                    <div>সাবটোটাল: ৳{detailOrder.subtotal.toLocaleString('en-US')}</div>
                  )}
                  {detailOrder.customerNote && (
                    <div className="col-span-2 text-gray-700">নোট: {detailOrder.customerNote}</div>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">পরিমাণ</label>
                <input
                  type="number"
                  min={1}
                  value={detailOrder.quantity}
                  onChange={(e) =>
                    setDetailOrder({ ...detailOrder, quantity: Number(e.target.value) || 1 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">ডেলিভারি (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={detailOrder.deliveryCharge}
                  onChange={(e) =>
                    setDetailOrder({ ...detailOrder, deliveryCharge: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">মোট মূল্য (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={detailOrder.totalAmount}
                  onChange={(e) =>
                    setDetailOrder({ ...detailOrder, totalAmount: Number(e.target.value) || 0 })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 text-sm font-bold tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">অর্ডার স্ট্যাটাস</label>
              <select
                value={detailOrder.status}
                onChange={(e) =>
                  setDetailOrder({ ...detailOrder, status: e.target.value as OrderStatus })
                }
                className="w-full px-3 py-2.5 rounded-xl border border-gray-200 text-sm font-medium outline-none focus:border-[#D9571A]"
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {STATUS_META[st].labelBn}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => handleDeleteOrder(detailOrder.id)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50"
              >
                <Trash2 size={14} /> মুছুন
              </button>
              <div className="flex items-center gap-2">
                <a
                  href={`tel:${detailOrder.phone}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-emerald-200 text-emerald-700 bg-emerald-50 text-xs font-semibold"
                >
                  <Phone size={14} /> কল
                </a>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-xs sm:text-sm font-semibold"
                >
                  আপডেট করুন
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Create Order Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <form
            onSubmit={handleCreateOrder}
            className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 space-y-3.5 shadow-xl modal-panel-enter"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-900">নতুন অর্ডার যুক্ত করুন</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>
            <input
              type="text"
              placeholder="কাস্টমারের নাম"
              value={newOrder.customerName}
              onChange={(e) => setNewOrder({ ...newOrder, customerName: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <input
              type="tel"
              placeholder="ফোন নম্বর (যেমন: 01711-XXXXXX)"
              value={newOrder.phone}
              onChange={(e) => setNewOrder({ ...newOrder, phone: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <input
              type="text"
              placeholder="ঠিকানা"
              value={newOrder.address}
              onChange={(e) => setNewOrder({ ...newOrder, address: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <input
              type="text"
              placeholder="পণ্যের নাম"
              value={newOrder.productSummary}
              onChange={(e) => setNewOrder({ ...newOrder, productSummary: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm outline-none focus:border-[#D9571A]"
            />
            <div className="grid grid-cols-3 gap-2.5">
              <input
                type="number"
                min={1}
                placeholder="পরিমাণ"
                value={newOrder.quantity}
                onChange={(e) => setNewOrder({ ...newOrder, quantity: e.target.value })}
                className="px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
              <input
                type="number"
                min={0}
                placeholder="ডেলিভারি"
                value={newOrder.deliveryCharge}
                onChange={(e) => setNewOrder({ ...newOrder, deliveryCharge: e.target.value })}
                className="px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
              <input
                type="number"
                placeholder="মোট (৳)"
                value={newOrder.totalAmount}
                onChange={(e) => setNewOrder({ ...newOrder, totalAmount: e.target.value })}
                className="px-3 py-2.5 rounded-xl border border-gray-200 text-sm tabular-nums outline-none focus:border-[#D9571A]"
              />
            </div>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700"
              >
                বাতিল
              </button>
              <button
                type="submit"
                className="flex-1 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold"
              >
                অর্ডার তৈরি করুন
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Steadfast Courier Booking Confirmation Modal */}
      {bookingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <form
            onSubmit={handleConfirmSingleBooking}
            className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 space-y-4 shadow-xl modal-panel-enter"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <Truck size={20} className="text-[#D9571A]" /> Steadfast কুরিয়ার বুকিং
                </h3>
                <p className="text-xs text-gray-500 mt-0.5 font-mono">
                  অর্ডার #{bookingOrder.order.orderNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBookingOrder(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">কাস্টমারের নাম</label>
                <input
                  type="text"
                  required
                  value={bookingOrder.recipientName}
                  onChange={(e) =>
                    setBookingOrder({ ...bookingOrder, recipientName: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">মোবাইল নম্বর (১১ ডিজিট)</label>
                <input
                  type="tel"
                  required
                  value={bookingOrder.recipientPhone}
                  onChange={(e) =>
                    setBookingOrder({ ...bookingOrder, recipientPhone: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 tabular-nums outline-none focus:border-[#D9571A]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">ডেলিভারি ঠিকানা</label>
                <textarea
                  rows={2}
                  required
                  value={bookingOrder.recipientAddress}
                  onChange={(e) =>
                    setBookingOrder({ ...bookingOrder, recipientAddress: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-gray-200 outline-none focus:border-[#D9571A]"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">COD কালেকশন (৳)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={bookingOrder.codAmount}
                    onChange={(e) =>
                      setBookingOrder({ ...bookingOrder, codAmount: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 font-bold tabular-nums outline-none focus:border-[#D9571A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">নোট (ঐচ্ছিক)</label>
                  <input
                    type="text"
                    value={bookingOrder.note}
                    onChange={(e) => setBookingOrder({ ...bookingOrder, note: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-gray-200 outline-none focus:border-[#D9571A]"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setBookingOrder(null)}
                className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={bookingSubmitting}
                className="flex-1 py-2.5 rounded-xl bg-[#D9571A] hover:bg-[#B8420E] text-white text-sm font-semibold disabled:opacity-60"
              >
                {bookingSubmitting ? 'বুক হচ্ছে...' : 'কনফার্ম বুকিং'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Steadfast Live Tracking Modal */}
      {trackingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[3px] modal-backdrop-enter">
          <div className="bg-white rounded-2xl border border-gray-200 max-w-md w-full p-6 space-y-4 shadow-xl modal-panel-enter">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-gray-900">কুরিয়ার ট্র্যাকিং তথ্য</h3>
              <button
                type="button"
                onClick={() => setTrackingModal(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1">
              <div>অর্ডার ID: <span className="font-mono font-semibold">#{trackingModal.order.orderNumber}</span></div>
              <div>Consignment ID: <span className="font-mono font-semibold">{trackingModal.order.courierConsignmentId || '—'}</span></div>
              <div>Tracking Code: <span className="font-mono font-semibold">{trackingModal.order.courierTrackingCode || '—'}</span></div>
            </div>

            {trackingModal.loading ? (
              <div className="text-sm text-gray-500 py-4 text-center">Steadfast থেকে লাইভ স্ট্যাটাস আনা হচ্ছে...</div>
            ) : trackingModal.data?.ok ? (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                <div className="text-xs font-semibold">বর্তমান ডেলিভারি স্ট্যাটাস</div>
                <div className="text-lg font-bold">{trackingModal.data.deliveryStatus}</div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                {trackingModal.data?.error || 'লাইভ ট্র্যাকিং তথ্য এখন পাওয়া যায়নি।'}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {trackingModal.order.courierTrackingUrl ? (
                <a
                  href={trackingModal.order.courierTrackingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#FDF2EB] text-[#D9571A] text-xs font-semibold hover:bg-[#FDE7D8]"
                >
                  Steadfast-এ দেখুন <ExternalLink size={13} />
                </a>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setTrackingModal(null)}
                className="px-5 py-2 rounded-xl bg-gray-900 text-white text-xs font-semibold"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
