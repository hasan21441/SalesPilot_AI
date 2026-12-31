export type UserRole = 'owner';

export type UserStatus = 'active' | 'suspended';

export interface UserProfile {
  uid: string;
  tenantId: string;
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterUserInput {
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  password: string;
}

export interface UpdateUserProfileInput {
  fullName: string;
  businessName: string;
  phone: string;
  businessDescription?: string;
  address?: string;
}
