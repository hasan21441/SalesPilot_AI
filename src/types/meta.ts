export type FacebookConnectionStatus =
  | 'Connected'
  | 'Token Expired'
  | 'Reauthorization Required'
  | 'Permission Missing'
  | 'Disconnected';

export interface MetaConfigStatus {
  configured: boolean;
  encryptionReady: boolean;
  readyToConnect: boolean;
  graphApiVersion: string;
  redirectUri: string;
  requiredPermissions: string[];
  missingEnvVars: string[];
}

export interface MetaAvailablePage {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  pageTasks: string[];
  hasRequiredTasks: boolean;
  missingTasks: string[];
  alreadyConnectedByMe: boolean;
  connectedByOtherTenant: boolean;
}

export interface MetaAvailablePagesResponse {
  hasPendingSelection: boolean;
  grantedPermissions: string[];
  declinedPermissions: string[];
  missingPermissions: string[];
  pages: MetaAvailablePage[];
}

export interface ConnectedFacebookPage {
  pageId: string;
  pageName: string;
  pagePicture: string;
  pageCategory: string;
  tenantId: string;
  connectedBy: string;
  connectionStatus: FacebookConnectionStatus;
  grantedPermissions: string[];
  pageTasks: string[];
  tokenSecretReference: string;
  tokenExpiresAt: string;
  lastTokenValidationAt: string;
  aiAgentEnabled: boolean;
  connectedAt: string;
  updatedAt: string;
}

export interface PageAISettings {
  pageId: string;
  customInstructions: string;
  welcomeMessage: string;
  businessNameOverride: string;
  autoReplyDelaySec: number;
  autoCollectOrderOverride?: boolean;
  updatedAt: string;
}

export interface PageWebhookStatus {
  ok: boolean;
  pageId: string;
  subscribed: boolean;
  fields: string[];
  appMatched: boolean;
  error?: string;
  checkedAt: string;
  message?: string;
}
