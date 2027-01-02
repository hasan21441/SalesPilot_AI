/**
 * Pure, hardened CSV export helper shared between browser and Express server.
 *
 * Security & compatibility features:
 * - UTF-8 BOM (\uFEFF) so Microsoft Excel renders Bengali text properly.
 * - Full RFC-4180 double-quote escaping for commas, quotes, and newlines.
 * - Formula injection protection: prefixes cells starting with =, +, -, @, \t, or \r
 *   (even after leading spaces) with a single quote (').
 */

export interface CsvExportOrderRow {
  orderId: string;
  orderNumber?: string;
  customerName: string;
  phone: string;
  address: string;
  items?: Array<{ productName: string; quantity: number }>;
  productSummary?: string;
  totalQuantity?: number;
  subtotal?: number;
  deliveryCharge?: number;
  totalAmount: number;
  paymentMethod?: string;
  status: string;
  courierProvider?: string;
  courierConsignmentId?: string;
  courierTrackingCode?: string;
  createdAt?: string;
}

const FORMULA_PREFIX_REGEX = /^[\s]*[=+\-@\t\r]/;

export function neutralizeCsvFormula(value: string): string {
  if (!value) return '';
  if (FORMULA_PREFIX_REGEX.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function escapeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '""';
  const asString = String(raw);
  const safe = neutralizeCsvFormula(asString);
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export const ORDER_CSV_HEADERS = [
  'Order ID',
  'Customer Name',
  'Phone',
  'Delivery Address',
  'Product Names',
  'Product Quantities',
  'Subtotal',
  'Delivery Charge',
  'Total Amount',
  'Payment Method',
  'Order Status',
  'Courier Provider',
  'Consignment ID',
  'Tracking Code',
  'Order Date',
] as const;

export function buildOrdersCsv(orders: CsvExportOrderRow[]): string {
  const headerLine = ORDER_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');

  const lines = orders.map((order) => {
    const productNames =
      Array.isArray(order.items) && order.items.length > 0
        ? order.items.map((i) => i.productName).join(' | ')
        : order.productSummary || '';

    const productQuantities =
      Array.isArray(order.items) && order.items.length > 0
        ? order.items.map((i) => `${i.productName}: ${i.quantity}`).join(' | ')
        : String(order.totalQuantity ?? 1);

    const subtotal =
      typeof order.subtotal === 'number' && Number.isFinite(order.subtotal)
        ? order.subtotal
        : Math.max(0, Number(order.totalAmount || 0) - Number(order.deliveryCharge || 0));

    const deliveryCharge =
      typeof order.deliveryCharge === 'number' && Number.isFinite(order.deliveryCharge)
        ? order.deliveryCharge
        : 0;

    const cells: unknown[] = [
      order.orderNumber || order.orderId,
      order.customerName,
      order.phone,
      order.address,
      productNames,
      productQuantities,
      subtotal,
      deliveryCharge,
      order.totalAmount,
      order.paymentMethod || 'cod',
      order.status,
      order.courierProvider || '',
      order.courierConsignmentId || '',
      order.courierTrackingCode || '',
      order.createdAt || '',
    ];

    return cells.map((c) => escapeCsvCell(c)).join(',');
  });

  // Prepend UTF-8 BOM for proper Bengali rendering in Microsoft Excel
  return `\uFEFF${[headerLine, ...lines].join('\r\n')}`;
}

export interface CsvCreditTransactionRow {
  transactionId: string;
  tenantId: string;
  businessName?: string;
  type: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  description: string;
  referenceId: string;
  createdAt: string;
}

export const CREDIT_CSV_HEADERS = [
  'Transaction ID',
  'Tenant ID',
  'Business Name',
  'Type',
  'Amount',
  'Balance Before',
  'Balance After',
  'Description',
  'Reference ID',
  'Created At',
] as const;

export function buildCreditTransactionsCsv(rows: CsvCreditTransactionRow[]): string {
  const headerLine = CREDIT_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');
  const lines = rows.map((row) =>
    [
      row.transactionId,
      row.tenantId,
      row.businessName || '',
      row.type,
      row.amount,
      row.balanceBefore,
      row.balanceAfter,
      row.description,
      row.referenceId,
      row.createdAt,
    ]
      .map((cell) => escapeCsvCell(cell))
      .join(',')
  );
  return `\uFEFF${[headerLine, ...lines].join('\r\n')}`;
}

export interface CsvRevenuePaymentRow {
  paymentId: string;
  tenantId: string;
  businessName?: string;
  ownerEmail?: string;
  customerName?: string;
  senderNumber?: string;
  gateway: string;
  packageId: string;
  paymentTargetType?: string;
  subscriptionPlanId?: string;
  credits: number;
  amount: number;
  currency: string;
  gatewayTransactionId?: string;
  paymentReference: string;
  paymentStatus: string;
  reviewedBy?: string;
  verifiedAt?: string;
  createdAt: string;
}

export const REVENUE_CSV_HEADERS = [
  'Payment ID',
  'Tenant ID',
  'Business Name',
  'Customer Name',
  'Email',
  'Method / Gateway',
  'Target Type',
  'Package / Plan ID',
  'Sender Number',
  'Transaction ID (TxID)',
  'Amount (BDT)',
  'Credits',
  'Status',
  'Reviewed By',
  'Verified At',
  'Submitted At',
] as const;

export function buildRevenuePaymentsCsv(rows: CsvRevenuePaymentRow[]): string {
  const headerLine = REVENUE_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');
  const lines = rows.map((row) =>
    [
      row.paymentId,
      row.tenantId,
      row.businessName || '',
      row.customerName || '',
      row.ownerEmail || '',
      row.gateway,
      row.paymentTargetType || 'credits',
      row.subscriptionPlanId || row.packageId,
      row.senderNumber || '',
      row.gatewayTransactionId || row.paymentReference,
      row.amount,
      row.credits,
      row.paymentStatus,
      row.reviewedBy || '',
      row.verifiedAt || '',
      row.createdAt,
    ]
      .map((cell) => escapeCsvCell(cell))
      .join(',')
  );
  return `\uFEFF${[headerLine, ...lines].join('\r\n')}`;
}
