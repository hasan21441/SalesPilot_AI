export type ProductStockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export interface CatalogProduct {
  productId: string;
  tenantId: string;
  ownerId: string;
  productName: string;
  productDescription: string;
  category: string;
  regularPrice: number;
  discountPrice?: number;
  /** Private merchant field — MUST NEVER be exposed to AI agents or customers */
  costPrice?: number;
  productImages: string[];
  stockQuantity: number;
  stockStatus: ProductStockStatus;
  sku: string;
  deliveryCharge: number;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  isActive: boolean;
  accentTone: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Customer- and AI-safe product representation.
 * Explicitly strips `costPrice`, `ownerId`, and internal merchant metadata.
 */
export interface CustomerSafeProduct {
  productId: string;
  tenantId: string;
  productName: string;
  productDescription: string;
  category: string;
  regularPrice: number;
  discountPrice?: number;
  effectivePrice: number;
  productImages: string[];
  stockQuantity: number;
  stockStatus: ProductStockStatus;
  sku: string;
  deliveryCharge: number;
  deliveryChargeInside: number;
  deliveryChargeOutside: number;
  isActive: boolean;
}

export interface DeliverySettings {
  tenantId: string;
  ownerId: string;
  insideDhakaCharge: number;
  outsideDhakaCharge: number;
  freeDeliveryThreshold?: number;
  defaultDeliveryCharge: number;
  updatedAt: string;
}

export interface KnowledgeBaseBusiness {
  tenantId: string;
  ownerId: string;
  businessName: string;
  businessDescription: string;
  businessAddress: string;
  contactPhone: string;
  operatingHours: string;
  updatedAt: string;
}

export interface KnowledgeBaseDelivery {
  tenantId: string;
  ownerId: string;
  deliveryLocations: string;
  deliveryTime: string;
  deliveryChargesInfo: string;
  courierInfo: string;
  updatedAt: string;
}

export interface KnowledgeBaseReturnPolicy {
  tenantId: string;
  ownerId: string;
  returnConditions: string;
  refundPolicy: string;
  exchangePolicy: string;
  updatedAt: string;
}

export interface KnowledgeBasePaymentMethods {
  tenantId: string;
  ownerId: string;
  cashOnDelivery: boolean;
  bkash: boolean;
  bkashNote: string;
  nagad: boolean;
  nagadNote: string;
  bankTransfer: boolean;
  bankTransferNote: string;
  otherMethods: string;
  updatedAt: string;
}

export interface KnowledgeBaseAIInstructions {
  tenantId: string;
  ownerId: string;
  instructions: string;
  updatedAt: string;
}

export interface TenantFAQItem {
  faqId: string;
  tenantId: string;
  ownerId: string;
  question: string;
  answer: string;
  category: string;
  createdAt: string;
  updatedAt: string;
}

export interface TenantKnowledgeBaseBundle {
  business: KnowledgeBaseBusiness;
  delivery: KnowledgeBaseDelivery;
  returnPolicy: KnowledgeBaseReturnPolicy;
  paymentMethods: KnowledgeBasePaymentMethods;
  aiInstructions: KnowledgeBaseAIInstructions;
}

export type AISpeakingStyle = 'friendly' | 'professional' | 'casual' | 'formal' | 'sales_oriented';
export type AIResponseLanguage = 'bn' | 'banglish' | 'en' | 'auto';
export type AIResponseLength = 'short' | 'medium' | 'detailed';

export interface AIPersonalitySettings {
  tenantId: string;
  ownerId: string;
  agentName: string;
  speakingStyle: AISpeakingStyle;
  responseLanguage: AIResponseLanguage;
  greetingMessage: string;
  customInstructions: string;
  responseLength: AIResponseLength;
  updatedAt: string;
}
