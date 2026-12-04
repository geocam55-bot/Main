import { Tenant, Branch, Truck, User, DeliveryRecord } from './types';

export const TENANTS: Tenant[] = [
  {
    id: 'rona_atlantic',
    name: 'RONA Atlantic Logistics',
    code: 'RONA',
    description: 'Corporate logistics tracking for RONA distributor and dealer stores in Atlantic Canada.',
    logoBadge: '🏢',
    regionalFocus: 'Atlantic Canada (Dartmouth, Tantallon, Halifax, PEI)',
    primaryColor: 'blue'
  }
];

export const DEFAULT_BRANCHES: Branch[] = [];

export const DEFAULT_TRUCKS: Truck[] = [];

export const DEFAULT_USERS: User[] = [];

export const DEFAULT_DELIVERIES: DeliveryRecord[] = [];

