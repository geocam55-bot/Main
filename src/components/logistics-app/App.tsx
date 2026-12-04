/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { DeliveryRecord, Truck, Branch, User, Tenant, userHasRole } from './types';
import { TENANTS } from './data';
import { 
  getFrontendSupabase, 
  initializeFrontendSupabase,
  checkSupabaseStatusDirect, 
  fetchTenantsDirect, 
  saveTenantDirect, 
  deleteTenantDirect, 
  fetchTenantStateDirect, 
  saveTenantStateDirect, 
  saveUserDirect,
  saveTruckDirect,
  saveDeliveryDirect,
  saveUserHeartbeatDirect,
  deleteRecordDirect, 
  clearAllDirect,
  deserializeType,
  serializeToType
} from './lib/supabaseClient';
import { isTruckAssignedToBranch } from './lib/mapHelpers';
import { renderUserAvatarHelper } from './lib/avatarHelper';
import { FLEET_COMPLETE_TRUCKS } from './truckSpecs';
import { rolloverUncompletedDeliveries } from './lib/schedulingUtils';
import { extractVehicleNumber } from './lib/mapHelpers';
import { 
  Map as MapIcon, LayoutDashboard, Scan, ClipboardList, Layers3, Store, Shield, Users, 
  ChevronDown, Trash2, Truck as TruckIcon, LogOut, Landmark, UserCheck, Key,
  Database, RefreshCw, FileDown, AlertTriangle, ShieldAlert, Camera, Sliders, User as UserIcon,
  Compass, Sparkles, Activity, Menu, X, Settings, Calendar as CalendarIcon, Building2, Radio,
  Sun, Moon, Monitor, Palette, ExternalLink, Package, FileText
} from 'lucide-react';
import { useTheme, type ThemeMode } from '../ThemeProvider';
import { PROSPACES_LOGISTICS_LOGO, PROSPACES_LOGISTICS_LOGO_DARK, LOGO_BASE64 } from '../LogoBase64';
import { getAppSessionToken, clearAppSessionToken, getUserAccessToken } from '../../utils/server-headers';

const LiveDashboard = lazy(() => import('./components/LiveDashboard'));
const ScanStation = lazy(() => import('./components/ScanStation'));
const DeliveryQueue = lazy(() => import('./components/DeliveryQueue'));
const ArchitectureView = lazy(() => import('./components/ArchitectureView'));
const FleetSetup = lazy(() => import('./components/FleetSetup'));
const StoresSetup = lazy(() => import('./components/StoresSetup'));
const UsersSetup = lazy(() => import('./components/UsersSetup'));
const LoginScreen = lazy(() => import('./components/LoginScreen'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const SuperAdminTenantsView = lazy(() => import('./components/SuperAdminTenantsView'));
const UserProfileModal = lazy(() => import('./components/UserProfileModal'));
const GpsSetup = lazy(() => import('./components/GpsSetup'));
const EnterpriseHub = lazy(() => import('./components/EnterpriseHub'));
const TelematicsDashboard = lazy(() => import('./components/TelematicsDashboard'));
const DriverMobileApp = lazy(() => import('./components/DriverMobileApp'));
const DriverTruckSelectModal = lazy(() => import('./components/DriverTruckSelectModal'));
const CargoManifestReport = lazy(() => import('./components/CargoManifestReport').then(m => ({ default: m.CargoManifestReport })));
const CustomerTrackingPortal = lazy(() => import('../CustomerTrackingPortal'));
const EnvironmentSettingsPanel = lazy(() => import('../settings/EnvironmentSettingsPanel').then(m => ({ default: m.EnvironmentSettingsPanel })));

const prospacesLogo = PROSPACES_LOGISTICS_LOGO || '/logistics-logo.png';
const prospacesLogoDark = PROSPACES_LOGISTICS_LOGO_DARK || '/logistics-logo-dark.png';

function readStoredSupabaseAccessToken(): string | null {
  try {
    const raw = localStorage.getItem('prospaces_main_auth_token');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const token = parsed?.access_token || parsed?.currentSession?.access_token;
    return typeof token === 'string' && token.split('.').length === 3 ? token : null;
  } catch {
    return null;
  }
}

// Custom fetch utility to automatically inject auth & custom Supabase headers
async function customFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : (input && 'url' in (input as any) ? (input as any).url : ''));
  if (url && (url.startsWith('/api/') || url.includes('/api/'))) {
    init = init || {};
    if (!init.credentials) {
      init.credentials = 'same-origin';
    }
    const headers = new Headers(init.headers || {});
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', 'XMLHttpRequest');
    }
    const appTok = getAppSessionToken();
    if (appTok) {
      if (!headers.has('X-App-Session')) headers.set('X-App-Session', appTok);
      if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${appTok}`);
    }
    const userJwt = (await getUserAccessToken().catch(() => null)) || readStoredSupabaseAccessToken();
    if (userJwt && !headers.has('X-User-Token')) {
      headers.set('X-User-Token', userJwt);
    }
    const savedUrl = localStorage.getItem('prospaces_custom_supabase_url');
    const savedKey = localStorage.getItem('prospaces_custom_supabase_key');
    if (
      savedUrl && savedKey &&
      savedUrl.trim() !== "" && savedUrl !== "null" && savedUrl !== "undefined" && savedUrl !== "Default" &&
      savedKey.trim() !== "" && savedKey !== "null" && savedKey !== "undefined"
    ) {
      if (!headers.has('x-custom-supabase-url')) {
        headers.set('x-custom-supabase-url', savedUrl.trim());
      }
      if (!headers.has('x-custom-supabase-key')) {
        headers.set('x-custom-supabase-key', savedKey.trim());
      }
    }
    init.headers = headers;
  }
  return window.fetch(input, init);
}

// Resilient localStorage wrapper to prevent QuotaExceededError crashes
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    const originalSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key: string, value: string) => {
      try {
        originalSetItem(key, value);
      } catch (err: any) {
        console.warn(`[LocalStorage Quota Exceeded] Key "${key}" exceeded storage quota. Clearing old cache keys and retrying...`, err);
        try {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (k && (k.startsWith('prospaces_deliveries_tenant_') || k.startsWith('prospaces_trucks_tenant_')) && k !== key) {
              localStorage.removeItem(k);
            }
          }
          originalSetItem(key, value);
        } catch (retryErr) {
          console.error(`[LocalStorage Quota Error] Failed to persist "${key}" after cache eviction:`, retryErr);
        }
      }
    };
  }
} catch (e) {}

const getThemeClasses = (color: string) => {
  // Always return the classic corporate blue styling to match previous design
  return {
    bg: 'bg-blue-800',
    hoverBg: 'hover:bg-blue-900',
    activeBtn: 'bg-blue-800 text-white shadow-sm',
    bannerBg: 'bg-blue-900/60 border-blue-950',
    text: 'text-blue-800',
    border: 'border-blue-900',
    borderLight: 'border-blue-200/60',
    accentBg: 'bg-blue-50 text-blue-800 hover:bg-blue-100',
    accentText: 'text-blue-855',
    pills: 'bg-blue-100 text-blue-800 border-blue-200',
    badge: 'bg-white/20 text-white border-white/10'
  };
};

function deduplicateUsers(usersList: User[]): User[] {
  const seenEmails = new Set<string>();
  const seenIds = new Set<string>();
  const deduped: User[] = [];
  
  for (const rawUser of usersList) {
    if (!rawUser || !rawUser.id) continue;
    const cleanId = rawUser.id.trim();
    if (cleanId === 'USR-21607') continue; // User USR-21607 was deleted and should not exist in the tenant

    const cleanEmail = (rawUser.email || '').trim().toLowerCase();
    
    if (seenIds.has(cleanId)) continue;
    if (cleanEmail && seenEmails.has(cleanEmail)) {
      continue;
    }
    
    seenIds.add(cleanId);
    if (cleanEmail) seenEmails.add(cleanEmail);

    const u = { ...rawUser };
    const isGeorge = cleanId === 'USR-10524' || cleanEmail.includes('george.campbell');
    if (isGeorge) {
      if (u.role === 'SUPER_ADMIN') {
        u.role = 'Admin';
      }
    }
    // Filter out SUPER_ADMIN from tenant user list roles so it remains developer/owner only
    if (Array.isArray(u.roles)) {
      u.roles = u.roles.filter(r => String(r).toUpperCase() !== 'SUPER_ADMIN');
    }
    if (u.role === 'SUPER_ADMIN' && cleanEmail !== 'superadmin@prospaces.com') {
      u.role = 'Admin';
    }

    deduped.push(u);
  }
  return deduped;
}

function getFallbackDriverName(idOrName: string, currentDriver?: string): string {
  if (currentDriver && !['no driver', 'unassigned', 'driver', ''].includes(currentDriver.trim().toLowerCase())) {
    return currentDriver;
  }
  return 'No Driver';
}

function deduplicateTrucks(trucksList: Truck[]): Truck[] {
  const map = new Map<string, Truck>();

  for (const truck of trucksList) {
    if (!truck || !truck.id) continue;
    
    const idKey = String(truck.id).toLowerCase().trim();
    const nameKey = String(truck.name || truck.id).toLowerCase().trim();
    const unitNum = extractVehicleNumber(truck.id) || extractVehicleNumber(truck.name);

    let existingKey: string | undefined;
    if (map.has(idKey)) {
      existingKey = idKey;
    } else {
      // Standard UI trucks (which have UUIDs) should never be randomly merged together.
      const isFCVehicle = !/^[0-9a-f]{8}-/i.test(idKey) && idKey.length < 20;

      if (isFCVehicle) {
        for (const [k, v] of map.entries()) {
          const vNameKey = String(v.name || v.id).toLowerCase().trim();
          const vUnitNum = extractVehicleNumber(v.id) || extractVehicleNumber(v.name);
          if (
            vNameKey === nameKey || 
            (unitNum && vUnitNum && unitNum === vUnitNum)
          ) {
            existingKey = k;
            break;
          }
        }
      }
    }

    if (!existingKey) {
      const fallbackDriver = truck.driver !== undefined ? (truck.driver.trim() || 'No Driver') : getFallbackDriverName(truck.id || truck.name, truck.driver);
      map.set(idKey, { ...truck, driver: fallbackDriver });
    } else {
      const existing = map.get(existingKey)!;
      let driverName = existing.driver || 'No Driver';
      if (truck.driver !== undefined && truck.driver !== null) {
        driverName = truck.driver.trim() || 'No Driver';
      }

      const assignedDriverId = truck.assignedDriverId !== undefined ? truck.assignedDriverId : existing.assignedDriverId;
      const branchId = truck.branchId || (truck as any).branch_id || existing.branchId || (existing as any).branch_id || '';

      const gpsLat = truck.gpsLat !== undefined && !isNaN(truck.gpsLat) ? truck.gpsLat : (existing.gpsLat ?? truck.lat);
      const gpsLng = truck.gpsLng !== undefined && !isNaN(truck.gpsLng) ? truck.gpsLng : (existing.gpsLng ?? truck.lng);
      const lat = truck.lat !== undefined && !isNaN(truck.lat) ? truck.lat : (existing.lat ?? gpsLat);
      const lng = truck.lng !== undefined && !isNaN(truck.lng) ? truck.lng : (existing.lng ?? gpsLng);
      const gpsSpeed = typeof truck.gpsSpeed === 'number' ? truck.gpsSpeed : existing.gpsSpeed;
      const gpsIdlingMins = typeof truck.gpsIdlingMins === 'number' ? truck.gpsIdlingMins : existing.gpsIdlingMins;
      const gpsLastHandshake = (truck.gpsLastHandshake && existing.gpsLastHandshake && truck.gpsLastHandshake < existing.gpsLastHandshake) ? existing.gpsLastHandshake : (truck.gpsLastHandshake || existing.gpsLastHandshake);

      map.set(existingKey, {
        ...existing,
        ...truck,
        id: truck.id || existing.id,
        name: truck.name || existing.name,
        driver: driverName,
        assignedDriverId,
        branchId,
        gpsLat,
        gpsLng,
        lat,
        lng,
        gpsSpeed,
        gpsIdlingMins,
        gpsLastHandshake
      });
    }
  }

  return Array.from(map.values()).map(truck => ({
    ...truck,
    driver: truck.driver ? truck.driver.trim() : 'No Driver'
  }));
}

export default function App({ onLogout }: { onLogout?: () => void } = {}) {
  // Dynamically update title, favicon, apple-touch-icon, and PWA manifest for Logistics / Driver
  useEffect(() => {
    const isDriver = window.location.pathname.toLowerCase().includes('/driver');
    document.title = isDriver ? 'ProSpaces Driver Portal' : 'ProSpaces Logistics & Fleet';

    const updateIcon = (selector: string, href: string) => {
      let link = document.querySelector(selector) as HTMLLinkElement;
      if (!link) {
        link = document.createElement('link');
        if (selector.includes('icon')) link.rel = 'icon';
        document.head.appendChild(link);
      }
      link.href = href;
    };

    updateIcon("link[rel*='icon']", '/logistics-favicon.jpg');
    updateIcon("link[rel='apple-touch-icon']", '/logistics-logo.png');

    const origin = window.location.origin || 'https://www.prospacescrm.com';
    const manifestObj = {
      name: isDriver ? 'ProSpaces Driver Portal' : 'ProSpaces Logistics & Fleet',
      short_name: isDriver ? 'Driver' : 'Logistics',
      start_url: origin + (isDriver ? '/driver' : '/logistics'),
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#2563eb',
      icons: [
        {
          src: origin + '/logistics-logo.png',
          sizes: '192x192 512x512',
          type: 'image/png',
          purpose: 'any maskable'
        }
      ]
    };

    const stringManifest = JSON.stringify(manifestObj);
    const blob = new Blob([stringManifest], { type: 'application/json' });
    const manifestURL = URL.createObjectURL(blob);

    let manifestLink = document.querySelector("link[rel='manifest']") as HTMLLinkElement;
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      document.head.appendChild(manifestLink);
    }
    manifestLink.href = manifestURL;

    return () => {
      URL.revokeObjectURL(manifestURL);
    };
  }, []);

  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const savedTab = localStorage.getItem('prospaces_active_tab');
      if (savedTab) return savedTab;

      const path = window.location.pathname.toLowerCase();
      const search = new URLSearchParams(window.location.search);
      const tabParam = search.get('tab') || search.get('view');
      const hash = window.location.hash.toLowerCase();

      if (path.includes('/driver') || tabParam === 'driver' || tabParam === 'epod' || tabParam === 'driver-app' || hash.includes('driver')) {
        return 'driver';
      }
      if (tabParam) return tabParam;
    } catch (e) {}
    return 'telematics';
  });

  useEffect(() => {
    try {
      localStorage.setItem('prospaces_active_tab', activeTab);
    } catch (e) {}
  }, [activeTab]);

  // Keep activeTab synchronized if URL parameters or history changes
  useEffect(() => {
    const handleUrlSync = () => {
      try {
        const path = window.location.pathname.toLowerCase();
        const search = new URLSearchParams(window.location.search);
        const tabParam = search.get('tab') || search.get('view');
        const hash = window.location.hash.toLowerCase();
        if (path.includes('/driver') || tabParam === 'driver' || tabParam === 'epod' || tabParam === 'driver-app' || hash.includes('driver')) {
          setActiveTab('driver');
        } else if (tabParam) {
          setActiveTab(tabParam);
        }
      } catch (e) {}
    };
    handleUrlSync();
    window.addEventListener('popstate', handleUrlSync);
    return () => window.removeEventListener('popstate', handleUrlSync);
  }, []);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);
  const [activeNavDropdown, setActiveNavDropdown] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState<boolean>(false);
  const [allTenants, setAllTenants] = useState<Tenant[]>(() => {
    const cached = localStorage.getItem('prospaces_all_tenants');
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch (e) {
        console.error("Failed parsing cached tenants list:", e);
      }
    }
    return TENANTS;
  });

  const [currentTenant, setCurrentTenant] = useState<Tenant | null>(() => {
    try {
      const cached = localStorage.getItem('prospaces_active_tenant');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed) {
          const tid = String(parsed.id || '').toLowerCase().trim();
          if (['prospaces', 'prospaces-dev', 'prospaces-prod', 'agfydicwfv8u0rqr5apc', 'default', 'null', 'undefined', 'rona', 'rona-atlantic', 'rona atlantic'].includes(tid) || tid.startsWith('rona') || !parsed.id) {
            parsed.id = 'rona_atlantic';
            parsed.name = 'RONA Atlantic Logistics';
            localStorage.setItem('prospaces_active_tenant', JSON.stringify(parsed));
          }
          return parsed;
        }
      }

      const activeUserStr = localStorage.getItem('prospaces_active_user');
      const crmUserStr = localStorage.getItem('prospaces_cached_user');
      if (activeUserStr || crmUserStr) {
        const crmUser = JSON.parse(activeUserStr || crmUserStr || '{}');
        if (crmUser && (crmUser.email || crmUser.id)) {
          const defaultTenant: Tenant = {
            id: 'rona_atlantic',
            name: 'RONA Atlantic Logistics',
            code: 'RONA',
            description: 'Corporate logistics tracking for RONA distributor and dealer stores in Atlantic Canada.',
            logoBadge: '🏢',
            regionalFocus: 'Atlantic Canada (Dartmouth, Tantallon, Halifax, PEI)',
            primaryColor: 'blue'
          };
          localStorage.setItem('prospaces_active_tenant', JSON.stringify(defaultTenant));
          return defaultTenant;
        }
      }
    } catch (e) {}

    return TENANTS[0] || {
      id: 'rona_atlantic',
      name: 'RONA Atlantic Logistics',
      code: 'RONA',
      description: 'Corporate logistics tracking for RONA distributor and dealer stores in Atlantic Canada.',
      logoBadge: '🏢',
      regionalFocus: 'Atlantic Canada (Dartmouth, Tantallon, Halifax, PEI)',
      primaryColor: 'blue'
    };
  });

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const cached = localStorage.getItem('prospaces_active_user');
      if (cached) {
        const u = JSON.parse(cached);
        if (u && (u.email || u.id)) {
          const isGeorge = u.id === 'USR-10524' || (u.email && u.email.toLowerCase().includes('george.campbell'));
          if (!isGeorge && (u.email === 'superadmin@prospaces.com' || u.id === 'USR-SUPER-ADMIN-01' || ['super_admin', 'superadmin'].includes(String(u.role).toLowerCase()))) {
            u.role = 'SUPER_ADMIN';
          }
          if (isGeorge) {
            u.role = 'Admin';
            if (Array.isArray(u.roles)) {
              u.roles = u.roles.filter((r: any) => String(r).toUpperCase() !== 'SUPER_ADMIN');
            }
          }
          if (!u.name) {
            u.name = u.full_name || (u.email ? u.email.split('@')[0] : "User");
          }
          return u;
        }
      }

      const crmUserStr = localStorage.getItem('prospaces_cached_user');
      if (crmUserStr) {
        const crmUser = JSON.parse(crmUserStr);
        if (crmUser && (crmUser.email || crmUser.id)) {
          const isCrmGeorge = crmUser.id === 'USR-10524' || (crmUser.email && crmUser.email.toLowerCase().includes('george.campbell'));
          const autoUserRole = !isCrmGeorge && (crmUser.role === 'SUPER_ADMIN' || crmUser.role === 'Super_Admin' || crmUser.role === 'super_admin' || crmUser.email === 'superadmin@prospaces.com')
            ? "SUPER_ADMIN"
            : ((crmUser.role === 'admin' || crmUser.role === 'Admin' || isCrmGeorge) ? "Admin" : (crmUser.role || "User"));
          const autoUser: User = {
            id: crmUser.id,
            name: crmUser.full_name || crmUser.name || (crmUser.email ? crmUser.email.split('@')[0] : ''),
            email: crmUser.email || '',
            role: autoUserRole as any,
            phone: crmUser.phone || '',
            status: "Active",
            associatedStoreId: crmUser.associatedStoreId || ''
          };
          localStorage.setItem('prospaces_active_user', JSON.stringify(autoUser));
          return autoUser;
        }
      }
    } catch (e) {}

    return null;
  });

  // State to switch between Super Admin Tenant Maintenance and Tenant Application Workspace
  const [superAdminViewMode, setSuperAdminViewMode] = useState<'tenant_maintenance' | 'app_workspace'>('tenant_maintenance');

  // Keep active user and tenant in sync with localStorage updates
  useEffect(() => {
    const syncUserAndTenant = () => {
      try {
        const activeUserStr = localStorage.getItem('prospaces_active_user');
        const activeTenantStr = localStorage.getItem('prospaces_active_tenant');

        if (activeUserStr && activeTenantStr) {
          const u = JSON.parse(activeUserStr);
          const t = JSON.parse(activeTenantStr);
          if (u) {
            const isGeorge = u.id === 'USR-10524' || (u.email && u.email.toLowerCase().includes('george.campbell'));
            if (!isGeorge && (u.email === 'superadmin@prospaces.com' || u.id === 'USR-SUPER-ADMIN-01' || ['super_admin', 'superadmin'].includes(String(u.role).toLowerCase()))) {
              u.role = 'SUPER_ADMIN';
            }
            if (isGeorge) {
              u.role = 'Admin';
              if (Array.isArray(u.roles)) {
                u.roles = u.roles.filter((r: any) => String(r).toUpperCase() !== 'SUPER_ADMIN');
              }
            }
            if (!currentUser || currentUser.email !== u.email || currentUser.id !== u.id || currentUser.role !== u.role) {
              setCurrentUser(u);
            }
          }
          if (t && (!currentTenant || currentTenant.id !== t.id)) {
            setCurrentTenant(t);
          }
        }
      } catch (e) {}
    };

    window.addEventListener('storage', syncUserAndTenant);
    return () => window.removeEventListener('storage', syncUserAndTenant);
  }, [currentUser, currentTenant]);

  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>(() => {
    try {
      const tid = (typeof window !== 'undefined' && localStorage.getItem('prospaces_active_tenant')) ? JSON.parse(localStorage.getItem('prospaces_active_tenant')!).id : 'rona_atlantic';
      const cached = localStorage.getItem(`prospaces_deliveries_tenant_${tid}`);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [trucks, setTrucks] = useState<Truck[]>(() => {
    try {
      const tid = (typeof window !== 'undefined' && localStorage.getItem('prospaces_active_tenant')) ? JSON.parse(localStorage.getItem('prospaces_active_tenant')!).id : 'rona_atlantic';
      const cached = localStorage.getItem(`prospaces_trucks_tenant_${tid}`);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [branches, setBranches] = useState<Branch[]>(() => {
    try {
      const tid = (typeof window !== 'undefined' && localStorage.getItem('prospaces_active_tenant')) ? JSON.parse(localStorage.getItem('prospaces_active_tenant')!).id : 'rona_atlantic';
      const cached = localStorage.getItem(`prospaces_branches_tenant_${tid}`);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [users, setUsers] = useState<User[]>(() => {
    try {
      const tid = (typeof window !== 'undefined' && localStorage.getItem('prospaces_active_tenant')) ? JSON.parse(localStorage.getItem('prospaces_active_tenant')!).id : 'rona_atlantic';
      const cached = localStorage.getItem(`prospaces_users_tenant_${tid}`);
      if (cached) return JSON.parse(cached);
    } catch {}
    return [];
  });
  const [isFleetDropdownOpen, setIsFleetDropdownOpen] = useState(false);

  // User Profile Menu & Modal states
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileActiveTab, setProfileActiveTab] = useState<'info' | 'photo' | 'appearance' | 'password'>('info');
  const { themeMode, setThemeMode } = useTheme();

  // User Password Change states
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changePasswordError, setChangePasswordError] = useState<string | null>(null);
  const [changePasswordSuccess, setChangePasswordSuccess] = useState<string | null>(null);
  const [changePasswordLoading, setChangePasswordLoading] = useState(false);

  // Custom Supabase Database credentials state
  const [showDbConfig, setShowDbConfig] = useState(false);
  const [customDbUrl, setCustomDbUrl] = useState(() => localStorage.getItem('prospaces_custom_supabase_url') || '');
  const [customDbKey, setCustomDbKey] = useState(() => localStorage.getItem('prospaces_custom_supabase_key') || '');
  const [configSaving, setConfigSaving] = useState(false);
  const [configMsg, setConfigMsg] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  const [isDbInitializing, setIsDbInitializing] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [diagnosticsModal, setDiagnosticsModal] = useState<{
    show: boolean;
    title: string;
    connected: boolean;
    url?: string;
    isServiceRoleKeyAnon?: boolean;
    error?: string | null;
  } | null>(null);

  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.nav-dropdown-container')) {
        setActiveNavDropdown(null);
      }
    };
    if (activeNavDropdown) {
      document.addEventListener('mousedown', handleGlobalClick);
      document.addEventListener('touchstart', handleGlobalClick);
    }
    return () => {
      document.removeEventListener('mousedown', handleGlobalClick);
      document.removeEventListener('touchstart', handleGlobalClick);
    };
  }, [activeNavDropdown]);

  // Load custom credentials from localStorage on mount and register them with the backend memory store.
  // Performs a startup check to automatically verify Supabase connection
  useEffect(() => {
    const runStartupCheck = async () => {
      try {
        const res = await fetch("/api/supabase-status");
        if (res.ok) {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            const data = await res.json();
            if (data.configured && data.url && data.anonKey) {
              initializeFrontendSupabase(data.url, data.anonKey);
            }
          }
        }
      } catch (err) {
        console.debug("Startup check direct mode:", err);
      } finally {
        setIsDbInitializing(false);
        setLoadTrigger(prev => prev + 1);
        checkSupabaseStatus();
      }
    };

    runStartupCheck();
  }, []);

  // Keep a ref of live states for the geolocation watchPosition callback to avoid stale closures and constant watcher restarts
  const stateRef = useRef({ deliveries, trucks, branches, users, currentTenant });
  useEffect(() => {
    stateRef.current = { deliveries, trucks, branches, users, currentTenant };
  }, [deliveries, trucks, branches, users, currentTenant]);

  // Fallback state redirect for restricted role views
  useEffect(() => {
    if (!currentUser) return;
    const isAdmin = userHasRole(currentUser, 'Admin') || userHasRole(currentUser, 'SUPER_ADMIN');
    const isDispatcher = userHasRole(currentUser, 'Dispatcher');
    const isDriver = userHasRole(currentUser, 'Driver');
    const isPicker = userHasRole(currentUser, 'Picker');
    const isUser = !isAdmin && !isDispatcher && !isDriver && !isPicker;

    if (isAdmin) return;

    if (isDispatcher) {
      const dispatcherAllowedTabs = [
        'telematics',
        'dashboard',
        'queue',
        'document-import',
        'cargo-manifest-report',
        'scanner',
        'driver',
        'driver-app',
        'driver-mobile',
        'epod',
        'inspections',
        'fuel',
      ];
      if (!dispatcherAllowedTabs.includes(activeTab)) {
        setActiveTab('telematics');
      }
    } else if (isDriver && !isPicker) {
      if (!['driver', 'driver-app', 'driver-mobile', 'epod', 'inspections', 'fuel', 'scanner'].includes(activeTab)) {
        setActiveTab('driver');
      }
    } else if (isPicker && !isDriver) {
      if (activeTab !== 'scanner') {
        setActiveTab('scanner');
      }
    } else if (isDriver && isPicker) {
      if (!['driver', 'driver-app', 'driver-mobile', 'epod', 'inspections', 'fuel', 'scanner'].includes(activeTab)) {
        setActiveTab('driver');
      }
    } else if (isUser) {
      if (!['dashboard', 'telematics', 'queue', 'driver', 'driver-app', 'driver-mobile', 'epod'].includes(activeTab)) {
        setActiveTab('dashboard');
      }
    }
  }, [currentUser, activeTab]);

  // Driver Live GPS Geolocation Sync to database with strict driver/tenant validation
  useEffect(() => {
    // Strictly restrict GPS position tracking ONLY to active, assigned company drivers
    if (!currentUser || !userHasRole(currentUser, 'Driver')) return;

    // Reject inactive/suspended driver accounts immediately
    if (currentUser.status && ['Suspended', 'Terminated', 'Inactive'].includes(currentUser.status)) {
      console.warn(`GPS tracking disabled: Driver ${currentUser.name} account status is ${currentUser.status}.`);
      return;
    }

    if (!navigator.geolocation) {
      console.warn("Device geolocation is not supported by this browser.");
      return;
    }

    const successHandler = (position: GeolocationPosition) => {
      const { deliveries: latestDeliveries, trucks: latestTrucks, branches: latestBranches, users: latestUsers, currentTenant: latestTenant } = stateRef.current;
      
      // 1. Tenant boundary check
      if (!latestTenant) {
        console.warn("GPS update rejected: No active tenant loaded.");
        return;
      }

      // 2. Strict Role & Active Status Re-Verification
      if (!userHasRole(currentUser, 'Driver')) {
        console.warn(`GPS update rejected: Current user ${currentUser.name} does not have the Driver role.`);
        return;
      }

      const activeUserRecord = latestUsers.find(u => 
        u.id === currentUser.id || 
        (u.email && u.email.toLowerCase() === currentUser.email.toLowerCase())
      );
      if (activeUserRecord && activeUserRecord.status && ['Suspended', 'Terminated', 'Inactive'].includes(activeUserRecord.status)) {
        console.warn(`GPS update rejected: Driver ${currentUser.name} account status is ${activeUserRecord.status}.`);
        return;
      }

      // 3. Find assigned vehicle for this company driver in current tenant's fleet
      const driverTruck = latestTrucks.find(t => {
        if (!t.id) return false;
        // Tenant boundary check if tenantId is present on truck
        if (t.tenantId && t.tenantId !== latestTenant.id) return false;

        const isDriverMatch = t.driver && t.driver.trim().toLowerCase() === currentUser.name.trim().toLowerCase();
        const isDriverIdMatch = t.assignedDriverId && t.assignedDriverId === currentUser.id;
        return isDriverMatch || isDriverIdMatch;
      });

      if (!driverTruck) {
        console.warn(`GPS update rejected: Driver ${currentUser.name} is not assigned to any active vehicle in tenant ${latestTenant.id}.`);
        return;
      }

      // 4. Validate Vehicle ID against current tenant's fleet
      const isVehicleInTenantFleet = latestTrucks.some(t => 
        t.id === driverTruck.id && 
        (!t.tenantId || t.tenantId === latestTenant.id)
      );

      if (!isVehicleInTenantFleet) {
        console.warn(`GPS update rejected: Vehicle ID ${driverTruck.id} is not registered in tenant ${latestTenant.id}'s fleet.`);
        return;
      }

      if (!driverTruck.driver || driverTruck.driver.trim().toLowerCase() === 'no driver') {
        console.warn(`GPS update rejected: Vehicle ${driverTruck.name || driverTruck.id} has no assigned active driver.`);
        return;
      }

      if (driverTruck.isActive === false) {
        console.warn(`GPS update rejected: Vehicle ${driverTruck.name || driverTruck.id} is set to inactive.`);
        return;
      }

      // 5. Coordinate Extraction & Validation
      const { latitude, longitude } = position.coords;
      if (typeof latitude !== 'number' || typeof longitude !== 'number' || isNaN(latitude) || isNaN(longitude)) {
        console.warn("GPS update rejected: Invalid coordinate values.");
        return;
      }

      const previousLat = (driverTruck as any).lat ?? (driverTruck as any).gpsLat;
      const previousLng = (driverTruck as any).lng ?? (driverTruck as any).gpsLng;

      // Update position if moved by more than ~5 meters (0.00005 deg)
      const latDiff = previousLat !== undefined ? Math.abs(previousLat - latitude) : 1;
      const lngDiff = previousLng !== undefined ? Math.abs(previousLng - longitude) : 1;

      if (latDiff > 0.00005 || lngDiff > 0.00005) {
        console.log(`Live GPS tracked for company driver ${currentUser.name} on vehicle ${driverTruck.id}: ${latitude}, ${longitude}`);
        
        const nowIso = new Date().toISOString();
        const updatedTruck: Truck = {
          ...driverTruck,
          lat: latitude,
          lng: longitude,
          gpsLat: latitude,
          gpsLng: longitude,
          gpsLastHandshake: nowIso,
          gpsSource: 'mobile',
          tenantId: latestTenant.id
        };
        
        // Update local state and sync
        const updatedTrucks = latestTrucks.map(t => t.id === updatedTruck.id ? updatedTruck : t);
        setTrucks(updatedTrucks);

        if (realtimeChannelRef.current) {
          realtimeChannelRef.current.send({
            type: 'broadcast',
            event: 'gps_update',
            payload: { 
              truckId: updatedTruck.id, 
              tenantId: latestTenant.id,
              driverName: currentUser.name,
              lat: latitude, 
              lng: longitude 
            }
          }).catch(console.error);
        }

        // Mobile GPS update broadcasted live to in-memory state and Realtime channel
      }
    };

    const errorHandler = (err: GeolocationPositionError) => {
      console.warn("Live GPS device lock failed:", err.message);
    };

    const watchId = navigator.geolocation.watchPosition(successHandler, errorHandler, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 0
    });

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentUser]);

  // Driver Truck Selection Modal state
  const [showDriverTruckModal, setShowDriverTruckModal] = useState(false);

  // Derive driver's currently assigned truck from state
  const driverAssignedTruck = React.useMemo(() => {
    if (!currentUser) return null;
    const driverNameNorm = (currentUser.name || '').trim().toLowerCase();
    const driverIdNorm = currentUser.id;

    try {
      const savedTruckId = localStorage.getItem(`prospaces_driver_selected_truck_${currentUser.id}`) || localStorage.getItem('prospaces_driver_active_truck');
      if (savedTruckId && savedTruckId !== 'UNASSIGNED') {
        const found = trucks.find(t => 
          t.id === savedTruckId || 
          (t.name && t.name.toLowerCase().trim() === savedTruckId.toLowerCase().trim()) ||
          (extractVehicleNumber(t.id) && extractVehicleNumber(t.id) === extractVehicleNumber(savedTruckId))
        );
        if (found) return found;
      }
    } catch (e) {}

    return trucks.find(t => {
      const tDrvNorm = (t.driver || '').trim().toLowerCase();
      const isDriverMatch = tDrvNorm !== 'no driver' && tDrvNorm !== 'unassigned' && tDrvNorm === driverNameNorm;
      const isIdMatch = t.assignedDriverId && t.assignedDriverId === driverIdNorm;
      return isDriverMatch || isIdMatch;
    });
  }, [trucks, currentUser]);

  // Auto-prompt Driver for Truck Selection on session login if user has Driver role
  useEffect(() => {
    if (currentUser && userHasRole(currentUser, 'Driver')) {
      const todayKey = new Date().toISOString().split('T')[0];
      const promptedKey = `driver_truck_modal_prompted_${currentUser.id}_${todayKey}`;
      if (!sessionStorage.getItem(promptedKey)) {
        setShowDriverTruckModal(true);
        sessionStorage.setItem(promptedKey, 'true');
      }
    }
  }, [currentUser?.id, currentUser?.role, currentUser?.roles]);

  // Trigger login session handlers
  const handleLoginSuccess = (tenant: Tenant, user: User) => {
    // Populate immediately with cached tenant state if available, or defaults, so UI never flashes 0 Regs • 0 Vehs
    const tid = tenant?.id || 'rona_atlantic';
    let initialBranches: Branch[] = [];
    let initialTrucks: Truck[] = [];
    let initialUsers: User[] = [];
    let initialDeliveries: DeliveryRecord[] = [];

    try {
      const cachedB = localStorage.getItem(`prospaces_branches_tenant_${tid}`);
      const cachedT = localStorage.getItem(`prospaces_trucks_tenant_${tid}`);
      const cachedU = localStorage.getItem(`prospaces_users_tenant_${tid}`);
      const cachedD = localStorage.getItem(`prospaces_deliveries_tenant_${tid}`);
      if (cachedB) initialBranches = JSON.parse(cachedB);
      if (cachedT) initialTrucks = JSON.parse(cachedT);
      if (cachedU) initialUsers = JSON.parse(cachedU);
      if (cachedD) initialDeliveries = JSON.parse(cachedD);
    } catch (e) {}

    setBranches(initialBranches);
    setTrucks(initialTrucks);
    setUsers(initialUsers);
    setDeliveries(initialDeliveries);
    setCurrentTenant(tenant);
    setCurrentUser(user);
    sessionStorage.setItem('prospaces_session_active', 'true');
    localStorage.setItem('prospaces_active_tenant', JSON.stringify(tenant));
    localStorage.setItem('prospaces_active_user', JSON.stringify(user));

    if (userHasRole(user, 'Driver')) {
      setShowDriverTruckModal(true);
    }
  };

  const handleConfirmTruckAssignment = async (selectedTruckId: string) => {
    if (!currentUser || !currentTenant) return;

    const driverName = currentUser.name;
    const driverId = currentUser.id;

    let updatedTrucks: Truck[] = [];

    if (selectedTruckId === 'UNASSIGNED') {
      // Unassign driver from all trucks
      updatedTrucks = trucks.map(t => {
        const isThisDriver = 
          (t.driver && t.driver.trim().toLowerCase() === driverName.trim().toLowerCase()) ||
          (t.assignedDriverId && t.assignedDriverId === driverId);
        if (isThisDriver) {
          return { ...t, driver: 'No Driver', assignedDriverId: undefined };
        }
        return t;
      });
    } else {
      let existingList = [...trucks];
      const targetUnitNum = extractVehicleNumber(selectedTruckId);

      const targetTruck = existingList.find(t => {
        const tUNum = extractVehicleNumber(t.id) || extractVehicleNumber(t.name);
        return (
          t.id === selectedTruckId || 
          (t.name && t.name.toLowerCase().trim() === selectedTruckId.toLowerCase().trim()) ||
          (targetUnitNum && tUNum && targetUnitNum === tUNum)
        );
      });

      const targetId = targetTruck ? targetTruck.id : selectedTruckId;

      if (!targetTruck) {
        const spec = FLEET_COMPLETE_TRUCKS.find(s => {
          const sUNum = extractVehicleNumber(s.id) || extractVehicleNumber(s.name);
          return (
            s.id === selectedTruckId || 
            s.name.toLowerCase().trim() === selectedTruckId.toLowerCase().trim() ||
            (targetUnitNum && sUNum && targetUnitNum === sUNum)
          );
        });
        if (spec) {
          existingList.push({
            id: spec.id,
            tenantId: currentTenant.id,
            name: spec.name,
            type: spec.model.includes('Boom') ? '6X Boom Truck' : (spec.model.includes('Box') ? 'Box Truck' : 'Pickup / Flatbed'),
            status: 'Available',
            driver: 'No Driver',
            branchId: spec.branchId,
            homeDepot: spec.homeDepot,
            licensePlate: spec.licensePlate,
            lat: 44.68550,
            lng: -63.58250,
            gpsLat: 44.68550,
            gpsLng: -63.58250,
            gpsSpeed: 0,
            gpsIdlingMins: 0,
            gpsLastHandshake: new Date().toISOString()
          });
        }
      }

      updatedTrucks = existingList.map(t => {
        const tUNum = extractVehicleNumber(t.id) || extractVehicleNumber(t.name);
        const isMatch = 
          t.id === targetId || 
          (t.name && t.name.toLowerCase().trim() === targetId.toLowerCase().trim()) ||
          (targetUnitNum && tUNum && targetUnitNum === tUNum);

        if (isMatch) {
          return {
            ...t,
            driver: driverName,
            assignedDriverId: driverId
          };
        }
        const isThisDriver = 
          (t.driver && t.driver.trim().toLowerCase() === driverName.trim().toLowerCase()) ||
          (t.assignedDriverId && t.assignedDriverId === driverId);
        if (isThisDriver) {
          return { ...t, driver: 'No Driver', assignedDriverId: undefined };
        }
        return t;
      });
    }

    setTrucks(updatedTrucks);
    setShowDriverTruckModal(false);

    try {
      localStorage.setItem(`prospaces_driver_selected_truck_${driverId}`, selectedTruckId);
      localStorage.setItem('prospaces_driver_active_truck', selectedTruckId);
    } catch (e) {}

    // Explicitly write updated truck assignment directly to Supabase trucks table
    const supabase = getFrontendSupabase();
    if (supabase) {
      try {
        const serializedTrucks = updatedTrucks.map(t => ({
          id: t.id,
          tenantId: currentTenant.id,
          name: t.name,
          type: serializeToType(t.type, t.registrationDueDate, t.imageUrl),
          driver: t.driver,
          branchId: t.branchId,
          registrationDueDate: t.registrationDueDate || null
        }));
        await supabase.from("trucks").upsert(serializedTrucks);
        console.log("Written driver truck update directly to Supabase trucks table.");
      } catch (err) {
        console.error("Direct Supabase truck update write error:", err);
      }
    }

    await syncStateToSupabase(currentTenant.id, deliveries, updatedTrucks, branches, users);
  };

  const handleLogout = async () => {
    // 1. Immediately reset state synchronously so UI responds instantly
    setIsUserMenuOpen(false);
    setIsMobileNavOpen(false);
    setCurrentTenant(null);
    setCurrentUser(null);
    setShowLogin(true);
    setActiveTab('dashboard');
    setDeliveries([]);
    setTrucks([]);
    setBranches([]);
    setUsers([]);

    // 2. Comprehensive storage cleanup
    try {
      const keysToRemove = [
        'prospaces_active_tenant',
        'prospaces_active_user',
        'prospaces_cached_user',
        'prospaces_driver_auth',
        'prospaces_keep_logged_in',
        'prospaces_crm_user',
        'prospaces_user_session',
        'prospaces_session_active',
        'currentOrgId',
        'activeSpace',
        'sb-auth-token',
        'sb-refresh-token'
      ];
      keysToRemove.forEach(k => {
        localStorage.removeItem(k);
        sessionStorage.removeItem(k);
      });

      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith('sb-') || key.includes('-auth-token') || key.startsWith('prospaces_active_') || key.startsWith('prospaces_cached_') || key.startsWith('prospaces_driver_') || key.startsWith('prospaces_crm_'))) {
          localStorage.removeItem(key);
        }
      }

      sessionStorage.clear();
      clearAppSessionToken();
    } catch (err) {
      console.warn("Storage cleanup warning:", err);
    }

    // 3. Clear URL query parameters (like ?from=crm or ?tab=...)
    try {
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (e) {}

    // 4. Background non-blocking Supabase sign-out
    try {
      const supabase = getFrontendSupabase();
      if (supabase) {
        supabase.auth.signOut().catch(() => {});
      }
    } catch (e) {
      console.warn("Supabase sign out error:", e);
    }

    // 5. Trigger parent onLogout callback if provided
    if (onLogout) {
      try {
        onLogout();
      } catch (e) {}
    }
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !currentTenant) return;
    
    setChangePasswordError(null);
    setChangePasswordSuccess(null);
    
    const userCurrentDbPass = currentUser.password || "";
    if (currentPassword !== userCurrentDbPass) {
      setChangePasswordError("The current password you entered is incorrect.");
      return;
    }
    if (newPassword.trim() === '') {
      setChangePasswordError("New password cannot be empty.");
      return;
    }
    if (newPassword === '123456') {
      setChangePasswordError("For security reasons, '123456' is no longer allowed. Please choose a different password.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setChangePasswordError("New passwords do not match.");
      return;
    }
    
    setChangePasswordLoading(true);
    try {
      const updatedUser: User = { ...currentUser, password: newPassword };
      
      // Update local storage and React state immediately
      setCurrentUser(updatedUser);
      localStorage.setItem('prospaces_active_user', JSON.stringify(updatedUser));
      
      // Update in our users state list so that syncStateToSupabase writes the serialized phone payload
      const updatedUsersList = users.map(u => u.id === currentUser.id ? updatedUser : u);
      setUsers(updatedUsersList);
      
      await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, updatedUsersList);
      
      setChangePasswordSuccess("Your password has been changed successfully!");
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err: any) {
      console.error(err);
      setChangePasswordError("Failed to update password in database. Please try again.");
    } finally {
      setChangePasswordLoading(false);
    }
  };

  const handleUpdateProfile = async (updatedUser: User) => {
    if (!currentTenant) return;
    
    // Update local storage and React state immediately
    setCurrentUser(updatedUser);
    localStorage.setItem('prospaces_active_user', JSON.stringify(updatedUser));
    
    // Update in our users state list so that syncStateToSupabase writes the serialized payload
    const updatedUsersList = users.map(u => u.id === updatedUser.id ? updatedUser : u);
    setUsers(updatedUsersList);
    
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, updatedUsersList);
  };

  // Supabase Live Sync and Configuration Diagnostics
  const [supabaseStatus, setSupabaseStatus] = useState<{
    configured: boolean;
    connected: boolean;
    isServiceRoleKeyAnon?: boolean | null;
    error: string | null;
    url: string;
    schemaSql: string;
  } | null>(null);
  const [dismissedRlsWarning, setDismissedRlsWarning] = useState<boolean>(() => localStorage.getItem('prospaces_dismissed_rls_warning') === 'true');
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'IDLE' | 'SYNCING' | 'ERROR'>('IDLE');
  const lastMutationTimeRef = useRef<number>(0);
  const recentlyDeletedIdsRef = useRef<Set<string>>(new Set(['USR-21607']));
  const syncStatusRef = useRef<string>('IDLE');
  const isFirstLoadRef = useRef<boolean>(true);
  const isStateHydratedRef = useRef<boolean>(false);
  const isExpressBackendAvailableRef = useRef<boolean | null>(
    typeof window !== 'undefined' && (
      window.location.hostname.includes('prospacescrm.com') ||
      window.location.hostname.includes('vercel.app') ||
      window.location.hostname.includes('netlify.app')
    ) ? false : null
  );
  useEffect(() => {
    syncStatusRef.current = syncStatus;
  }, [syncStatus]);
  const [dbActive, setDbActive] = useState<boolean>(true);
  const [lastFetchError, setLastFetchError] = useState<string | null>(null);
  const [loadTrigger, setLoadTrigger] = useState<number>(0);

  // Persistent Manual Full Trucks state for Freight Board and Delivery Board
  const [manualFullTrucks, setManualFullTrucks] = useState<Record<string, boolean>>(() => {
    try {
      const tenantId = currentTenant?.id || 'default';
      const saved = localStorage.getItem(`prospaces_manual_full_trucks_${tenantId}`);
      if (saved) return JSON.parse(saved);
      const globalSaved = localStorage.getItem('prospaces_manual_full_trucks');
      return globalSaved ? JSON.parse(globalSaved) : {};
    } catch {
      return {};
    }
  });

  // Keep manualFullTrucks in sync when tenant changes or branches reload from database
  useEffect(() => {
    if (!currentTenant?.id) return;
    const tenantId = currentTenant.id;
    try {
      const saved = localStorage.getItem(`prospaces_manual_full_trucks_${tenantId}`);
      if (saved) {
        setManualFullTrucks(JSON.parse(saved));
        return;
      }
    } catch (e) {}
    if (branches && branches.length > 0 && (branches[0] as any)?.manualFullTrucks) {
      setManualFullTrucks((branches[0] as any).manualFullTrucks);
    }
  }, [currentTenant?.id, branches]);

  const handleForceRefreshLive = async () => {
    if (!currentTenant) return;
    const tenantId = currentTenant.id;
    setSyncStatus('SYNCING');
    
    // Clear local storage cache for this tenant
    localStorage.removeItem(`prospaces_deliveries_tenant_${tenantId}`);
    localStorage.removeItem(`prospaces_trucks_tenant_${tenantId}`);
    localStorage.removeItem(`prospaces_branches_tenant_${tenantId}`);
    localStorage.removeItem(`prospaces_users_tenant_${tenantId}`);
    
    // Trigger load state fresh
    setLoadTrigger(prev => prev + 1);
  };

  const handleSaveDbConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfigSaving(true);
    setConfigMsg(null);
    try {
      const url = customDbUrl.trim();
      const key = customDbKey.trim();

      if (!url || !key) {
        throw new Error("Both Supabase API URL and Supabase Key are required.");
      }

      if (!url.startsWith("http://") && !url.startsWith("https://")) {
        throw new Error("Supabase API URL must start with http:// or https://");
      }

      // Initialize frontend client
      initializeFrontendSupabase(url, key);

      // Save to localStorage
      localStorage.setItem('prospaces_custom_supabase_url', url);
      localStorage.setItem('prospaces_custom_supabase_key', key);

      // Send to backend server
      const res = await customFetch('/api/setup-custom-supabase', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url, key })
      });

      if (!res.ok) {
        throw new Error(`Failed to update backend configuration. Server status: ${res.status}`);
      }

      // Re-run status check
      const status = await checkSupabaseStatus();
      if (status.connected) {
        setConfigMsg({ type: 'success', text: "Successfully connected to your live Supabase database! Cache has been refreshed." });
        setLoadTrigger(prev => prev + 1);
      } else {
        setConfigMsg({ type: 'error', text: `Saved configuration, but connection test failed: ${status.error || 'Check credentials'}` });
      }
    } catch (err: any) {
      setConfigMsg({ type: 'error', text: err.message || "An unexpected error occurred during configuration." });
    } finally {
      setConfigSaving(false);
    }
  };

  const handleResetDbConfig = async () => {
    setConfigSaving(true);
    setConfigMsg(null);
    try {
      localStorage.removeItem('prospaces_custom_supabase_url');
      localStorage.removeItem('prospaces_custom_supabase_key');
      setCustomDbUrl('');
      setCustomDbKey('');
      
      // Reset frontend
      initializeFrontendSupabase('', '');

      // Reset backend
      await customFetch('/api/setup-custom-supabase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: '', key: '' })
      });

      const status = await checkSupabaseStatus();
      setConfigMsg({ type: 'success', text: "Reset connection to environment defaults." });
      setLoadTrigger(prev => prev + 1);
    } catch (err: any) {
      setConfigMsg({ type: 'error', text: err.message || "Reset failed." });
    } finally {
      setConfigSaving(false);
    }
  };

  const handlePushLocalToSupabase = async () => {
    if (!currentTenant) return;
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, users);
    setLoadTrigger(prev => prev + 1);
  };

  const runSupabaseRestDiagnostic = async () => {
    const url = (supabaseStatus?.url || localStorage.getItem('prospaces_custom_supabase_url') || "").trim().replace(/\/+$/, '');
    const anonKey = (supabaseStatus?.anonKey || localStorage.getItem('prospaces_custom_supabase_key') || "").trim();

    console.log("%c=== SUPABASE REST HEALTH DIAGNOSTIC START ===", "color: #10B981; font-weight: bold; font-size: 14px;");
    console.log("Target URL:", url);
    console.log("Target REST Endpoint:", url ? `${url}/rest/v1/` : "None");
    console.log("Key Prefix:", anonKey ? `${anonKey.substring(0, 10)}...` : "None");

    if (!url) {
      console.error("Diagnostic aborted: Supabase URL is empty or unconfigured.");
      console.log("%c=== SUPABASE REST HEALTH DIAGNOSTIC END ===", "color: #EF4444; font-weight: bold; font-size: 14px;");
      return { success: false, error: "Supabase URL is empty or unconfigured." };
    }

    try {
      const restUrl = `${url}/rest/v1/`;
      const headersObj: Record<string, string> = {
        "apikey": anonKey,
        "Authorization": `Bearer ${anonKey}`
      };

      console.log("Sending explicit fetch with headers:", {
        "apikey": anonKey ? "PRESENT" : "MISSING",
        "Authorization": anonKey ? "Bearer PRESENT" : "MISSING"
      });

      const startTime = performance.now();
      const response = await fetch(restUrl, {
        method: 'GET',
        headers: headersObj
      });
      const duration = (performance.now() - startTime).toFixed(1);

      console.log(`%cHTTP Response Status: ${response.status} ${response.statusText} (took ${duration}ms)`, "color: #3B82F6; font-weight: bold;");

      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      console.log("HTTP Response Headers:", headers);

      const text = await response.text();
      let parsedBody: any = null;
      try {
        parsedBody = JSON.parse(text);
        console.log("HTTP Response Body (JSON):", parsedBody);
      } catch {
        console.log("HTTP Response Body (Text):", text);
      }

      console.log("%c=== SUPABASE REST HEALTH DIAGNOSTIC SUCCESS ===", "color: #10B981; font-weight: bold; font-size: 14px;");
      
      return {
        success: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers,
        body: parsedBody || text,
        url,
        duration
      };
    } catch (err: any) {
      console.error("Diagnostic fetch failed:", err);
      console.log("%c=== SUPABASE REST HEALTH DIAGNOSTIC ERROR ===", "color: #EF4444; font-weight: bold; font-size: 14px;");
      return {
        success: false,
        error: err.message || String(err),
        url
      };
    }
  };

  const checkSupabaseStatus = async () => {
    if (isExpressBackendAvailableRef.current === false) {
      const direct = await checkSupabaseStatusDirect();
      const fallbackState = {
        configured: !!direct.active,
        connected: !!direct.success,
        isServiceRoleKeyAnon: true,
        error: direct.error || direct.details || null,
        url: "Default",
        schemaSql: ""
      };
      setSupabaseStatus(fallbackState);
      return fallbackState;
    }

    try {
      const res = await customFetch("/api/supabase-status");
      if (!res.ok) {
        throw new Error(`Server returned non-ok status: ${res.status}`);
      }
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        throw new Error("Server returned non-JSON content.");
      }
      const data = await res.json();
      isExpressBackendAvailableRef.current = true;
      setSupabaseStatus(data);
      if (data.configured && data.anonKey) {
        initializeFrontendSupabase(data.url, data.anonKey);
      }
      return data;
    } catch (e: any) {
      isExpressBackendAvailableRef.current = false;
      console.debug("Express endpoint /api/supabase-status offline. Using direct client lookup:", e.message || e);
      const direct = await checkSupabaseStatusDirect();
      const fallbackState = {
        configured: !!direct.active,
        connected: !!direct.success,
        isServiceRoleKeyAnon: true, // safe default fallback
        error: direct.error || direct.details || null,
        url: "Default",
        schemaSql: ""
      };
      setSupabaseStatus(fallbackState);
      return fallbackState;
    }
  };

  const syncStateToSupabase = async (
    tenantId: string,
    d: DeliveryRecord[],
    t: Truck[],
    b: Branch[],
    u: User[]
  ) => {
    // Prevent premature sync before live Supabase database state has finished hydrating
    if (!isStateHydratedRef.current) {
      console.log("[Sync Lock] Skipping syncStateToSupabase before live database state has finished hydrating from Supabase.");
      return;
    }

    lastMutationTimeRef.current = Date.now();
    // Save to browser cache immediately so that local fallback remains 100% persistent in cache
    localStorage.setItem(`prospaces_deliveries_tenant_${tenantId}`, JSON.stringify(d));
    localStorage.setItem(`prospaces_trucks_tenant_${tenantId}`, JSON.stringify(t));
    localStorage.setItem(`prospaces_branches_tenant_${tenantId}`, JSON.stringify(b));
    localStorage.setItem(`prospaces_users_tenant_${tenantId}`, JSON.stringify(u));

    setSyncStatus('SYNCING');

    if (isExpressBackendAvailableRef.current === false) {
      try {
        const directResult = await saveTenantStateDirect(tenantId, d, t, b, u);
        setSyncStatus('IDLE');
        if (directResult.supabaseActive) {
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Direct Sync Connected)`);
        } else {
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Saved Locally Only)`);
        }
      } catch (directErr) {
        console.error("Direct Supabase write fallback failed as well:", directErr);
        setSyncStatus('ERROR');
        setLastSyncTime(`${new Date().toLocaleTimeString()} (Offline Cache Saved)`);
      }
      return;
    }

    try {
      const res = await customFetch('/api/tenant/save-state', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          tenantId,
          deliveries: d,
          trucks: t,
          branches: b,
          users: u
        })
      });
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const body = await res.json();
          if (body.supabaseActive) {
            setSyncStatus('IDLE');
            setLastSyncTime(new Date().toLocaleTimeString());
            return;
          }
          // If server did not confirm active Supabase persistence, fall through to direct client sync
        }
      }
      if (res.status === 401 || res.status === 403) {
        setSyncStatus('ERROR');
        setLastSyncTime(`${new Date().toLocaleTimeString()} (Permission Required)`);
        return;
      }
      throw new Error(`Server returned ${res.status}`);
    } catch (e) {
      isExpressBackendAvailableRef.current = false;
      console.debug("Express backend save-state offline, trying direct client-side save fallback");
      try {
        const directResult = await saveTenantStateDirect(tenantId, d, t, b, u);
        setSyncStatus('IDLE');
        if (directResult.supabaseActive) {
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Direct Sync Connected)`);
        } else {
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Saved Locally Only)`);
        }
      } catch (directErr) {
        console.error("Direct Supabase write fallback failed as well:", directErr);
        setSyncStatus('ERROR');
        setLastSyncTime(`${new Date().toLocaleTimeString()} (Offline Cache Saved)`);
      }
    }
  };

  // Hydrate state from Supabase dynamically on tenant switch or manual retry trigger
  useEffect(() => {
    if (!currentTenant) return;
    if (isDbInitializing) {
      console.log("Postponing state load until custom database initialization completes...");
      return;
    }

    const tenantId = currentTenant.id;

    const loadState = async () => {
      // Prevent fetching if an active sync POST request is in flight or if a user mutation was made in the last 5 seconds
      if (syncStatusRef.current === 'SYNCING' || (Date.now() - lastMutationTimeRef.current < 5000)) {
        console.log("[Sync Lock] Skipping database state polling during active synchronization or recent mutation.");
        return;
      }

      setLastFetchError(null);
      try {
        // Run connectivity diagnostics in background to keep UI stats updated
        checkSupabaseStatus().catch(() => {});

        let data: any;
        if (isExpressBackendAvailableRef.current === false) {
          const directData = await fetchTenantStateDirect(tenantId);
          if (directData && directData.supabaseActive) {
            data = directData;
          } else {
            throw new Error("Direct client state fetch unavailable");
          }
        } else {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 6000);
            let res: Response;
            try {
              res = await customFetch(`/api/tenant/state?tenantId=${tenantId}&_t=${Date.now()}`, {
                signal: controller.signal
              });
            } finally {
              clearTimeout(timeoutId);
            }
            if (!res.ok) {
              throw new Error(`Server returned error status ${res.status}`);
            }
            const contentType = res.headers.get("content-type") || "";
            if (!contentType.includes("application/json")) {
              throw new Error("non-JSON response");
            }
            data = await res.json();
          } catch (apiErr) {
            isExpressBackendAvailableRef.current = false;
            console.debug("Express backend endpoint /api/tenant/state offline or 404. Trying direct client lookup");
            const directData = await fetchTenantStateDirect(tenantId);
            if (directData && directData.supabaseActive) {
              data = directData;
            } else {
              throw apiErr;
            }
          }
        }

        if (data.supabaseActive) {
          // Populate React state directly from live Supabase Tables and filter out recently deleted IDs
          const rawDeliveries = (data.deliveries || []).filter((d: any) => !recentlyDeletedIdsRef.current.has(d.id));
          const serverTrucks = Array.isArray(data.trucks) ? data.trucks : [];
          const filteredTrucks = serverTrucks.filter((t: any) => !recentlyDeletedIdsRef.current.has(t.id));
          const filteredBranches = (data.branches || []).filter((b: any) => !recentlyDeletedIdsRef.current.has(b.id));
          const filteredUsers = (data.users || []).filter((u: any) => !recentlyDeletedIdsRef.current.has(u.id));

          // Auto-rollover uncompleted past deliveries to the first available slot in the next day
          const { updatedDeliveries: filteredDeliveries, movedCount } = rolloverUncompletedDeliveries(rawDeliveries, filteredBranches);

          const isSunday = new Date().getDay() === 0;
          const dedupedTrucks = deduplicateTrucks(filteredTrucks).map((t: any) => {
            const hasNoDriver = !t.driver || ['no driver', 'unassigned', ''].includes(String(t.driver).trim().toLowerCase());
            if (isSunday || hasNoDriver) {
              return { ...t, status: (t.status === 'In Transit' || t.status === 'Driving' || t.status === 'MOVING') ? 'Parked' : (t.status || 'Parked') };
            }
            return t;
          });
          const dedupedUsers = deduplicateUsers(filteredUsers);

          setDeliveries(filteredDeliveries);
          // Preserve live telematics coordinates across state refreshes to eliminate vehicle jumping/bouncing
          setTrucks(prevTrucks => {
            if (!prevTrucks || prevTrucks.length === 0) return dedupedTrucks;
            return dedupedTrucks.map(t => {
              const existing = prevTrucks.find(pt => pt.id === t.id);
              if (existing && typeof existing.lat === 'number' && !isNaN(existing.lat)) {
                return {
                  ...t,
                  lat: existing.lat,
                  lng: existing.lng,
                  gpsLat: existing.gpsLat ?? existing.lat,
                  gpsLng: existing.gpsLng ?? existing.lng,
                  currentLatitude: existing.currentLatitude ?? existing.lat,
                  currentLongitude: existing.currentLongitude ?? existing.lng,
                  gpsStatus: existing.gpsStatus || t.gpsStatus,
                  gpsLastHandshake: existing.gpsLastHandshake || t.gpsLastHandshake,
                  gpsSpeed: existing.gpsSpeed ?? t.gpsSpeed,
                  speed: existing.speed ?? t.speed,
                  statusText: existing.statusText || t.statusText,
                  isDriving: existing.isDriving ?? t.isDriving,
                  isIdling: existing.isIdling ?? t.isIdling,
                  isParked: existing.isParked ?? t.isParked,
                };
              }
              return t;
            });
          });
          setBranches(filteredBranches);
          setUsers(dedupedUsers);

          if (currentUser && currentUser.email) {
            const curRoleNorm = String(currentUser.role || '').trim().toLowerCase();
            if (curRoleNorm === 'standard_user' || curRoleNorm === 'user' || !curRoleNorm) {
              const matchedLogUser = dedupedUsers.find(
                (du: any) =>
                  du?.email &&
                  String(du.email).trim().toLowerCase() === String(currentUser.email).trim().toLowerCase() &&
                  String(du.status || 'Active').trim().toLowerCase() !== 'inactive'
              );
              if (matchedLogUser) {
                const opsRoles = new Set(['dispatcher', 'driver', 'picker']);
                const matchedRoleNorm = String(matchedLogUser.role || '').trim().toLowerCase();
                const safeRoles = Array.isArray(matchedLogUser.roles)
                  ? matchedLogUser.roles.filter((r: any) => opsRoles.has(String(r || '').trim().toLowerCase()))
                  : [];
                const nextRole = opsRoles.has(matchedRoleNorm)
                  ? matchedLogUser.role
                  : (safeRoles[0] || currentUser.role);
                if (opsRoles.has(String(nextRole || '').trim().toLowerCase()) || safeRoles.length > 0) {
                  const syncedUser: User = {
                    ...currentUser,
                    role: nextRole as any,
                    ...(safeRoles.length > 0 ? { roles: safeRoles as any } : {}),
                    associatedStoreId: matchedLogUser.associatedStoreId || currentUser.associatedStoreId,
                  };
                  setCurrentUser(syncedUser);
                  try {
                    localStorage.setItem('prospaces_active_user', JSON.stringify(syncedUser));
                  } catch {}
                }
              }
            }
          }

          // If uncompleted deliveries were automatically rolled over, sync the updated schedule to Supabase
          if (movedCount > 0) {
            console.log(`[Auto-Rollover] Moved ${movedCount} uncompleted past deliveries to the first available slot in the next day.`);
            syncStateToSupabase(tenantId, filteredDeliveries, dedupedTrucks, filteredBranches, dedupedUsers);
          }

          // Keep localStorage updated with fresh live database state
          localStorage.setItem(`prospaces_deliveries_tenant_${tenantId}`, JSON.stringify(filteredDeliveries));
          localStorage.setItem(`prospaces_trucks_tenant_${tenantId}`, JSON.stringify(dedupedTrucks));
          localStorage.setItem(`prospaces_branches_tenant_${tenantId}`, JSON.stringify(filteredBranches));
          localStorage.setItem(`prospaces_users_tenant_${tenantId}`, JSON.stringify(dedupedUsers));

          isStateHydratedRef.current = true;
          setLastSyncTime(new Date().toLocaleTimeString());
          setDbActive(true);
          setSyncStatus('IDLE');
          return;
        } else {
          // Supabase is unconfigured/inactive. Fallback to Local/Session Storage mode with the backend-provided sample seed data.
          console.debug("Database dashboard reports unconfigured backend connector. Using local cache fallback.");
          if (data.error) {
            setLastFetchError(data.error);
          }
          const cachedDeliveries = localStorage.getItem(`prospaces_deliveries_tenant_${tenantId}`);
          const cachedTrucks = localStorage.getItem(`prospaces_trucks_tenant_${tenantId}`);
          const cachedBranches = localStorage.getItem(`prospaces_branches_tenant_${tenantId}`);
          const cachedUsers = localStorage.getItem(`prospaces_users_tenant_${tenantId}`);

          let rawDeliveries, rawTrucks, rawBranches, rawUsers;
          let loadedFromCache = false;

          const parsedCachedTrucks = cachedTrucks ? JSON.parse(cachedTrucks) : [];
          const availableTrucks = (Array.isArray(data.trucks) && data.trucks.length > 0)
            ? data.trucks
            : (Array.isArray(parsedCachedTrucks) && parsedCachedTrucks.length > 0 ? parsedCachedTrucks : []);

          if (isFirstLoadRef.current) {
            if (cachedBranches) {
              rawDeliveries = cachedDeliveries ? JSON.parse(cachedDeliveries) : [];
              rawTrucks = availableTrucks;
              rawBranches = JSON.parse(cachedBranches);
              rawUsers = cachedUsers ? JSON.parse(cachedUsers) : [];
              loadedFromCache = true;
            } else {
              rawDeliveries = (data.deliveries && data.deliveries.length > 0) ? data.deliveries : [];
              rawTrucks = availableTrucks;
              rawBranches = (data.branches && data.branches.length > 0) ? data.branches : [];
              rawUsers = (data.users && data.users.length > 0) ? data.users : [];
            }
            isFirstLoadRef.current = false;
          } else {
            rawDeliveries = (data.deliveries && data.deliveries.length > 0) ? data.deliveries : (cachedDeliveries ? JSON.parse(cachedDeliveries) : []);
            rawTrucks = availableTrucks;
            rawBranches = (data.branches && data.branches.length > 0) ? data.branches : (cachedBranches ? JSON.parse(cachedBranches) : []);
            rawUsers = (data.users && data.users.length > 0) ? data.users : (cachedUsers ? JSON.parse(cachedUsers) : []);
          }

          if (!rawBranches) rawBranches = [];
          if (!rawTrucks) rawTrucks = [];
          if (!rawUsers) rawUsers = [];

          // Keep localStorage warm with current state
          localStorage.setItem(`prospaces_deliveries_tenant_${tenantId}`, JSON.stringify(rawDeliveries));
          localStorage.setItem(`prospaces_trucks_tenant_${tenantId}`, JSON.stringify(rawTrucks));
          localStorage.setItem(`prospaces_branches_tenant_${tenantId}`, JSON.stringify(rawBranches));
          localStorage.setItem(`prospaces_users_tenant_${tenantId}`, JSON.stringify(rawUsers));

          const isSunday = new Date().getDay() === 0;
          const normalizedRawTrucks = deduplicateTrucks(rawTrucks.filter((t: any) => !recentlyDeletedIdsRef.current.has(t.id))).map((t: any) => {
            const hasNoDriver = !t.driver || ['no driver', 'unassigned', ''].includes(String(t.driver).trim().toLowerCase());
            if (isSunday || hasNoDriver) {
              return { ...t, status: (t.status === 'In Transit' || t.status === 'Driving' || t.status === 'MOVING') ? 'Parked' : (t.status || 'Parked') };
            }
            return t;
          });

          setDeliveries(rawDeliveries.filter((d: any) => !recentlyDeletedIdsRef.current.has(d.id)));
          setTrucks(prevTrucks => {
            if (!prevTrucks || prevTrucks.length === 0) return normalizedRawTrucks;
            return normalizedRawTrucks.map(t => {
              const existing = prevTrucks.find(pt => pt.id === t.id);
              if (existing && typeof existing.lat === 'number' && !isNaN(existing.lat)) {
                return {
                  ...t,
                  lat: existing.lat,
                  lng: existing.lng,
                  gpsLat: existing.gpsLat ?? existing.lat,
                  gpsLng: existing.gpsLng ?? existing.lng,
                  currentLatitude: existing.currentLatitude ?? existing.lat,
                  currentLongitude: existing.currentLongitude ?? existing.lng,
                  gpsStatus: existing.gpsStatus || t.gpsStatus,
                  gpsLastHandshake: existing.gpsLastHandshake || t.gpsLastHandshake,
                  gpsSpeed: existing.gpsSpeed ?? t.gpsSpeed,
                  speed: existing.speed ?? t.speed,
                  statusText: existing.statusText || t.statusText,
                  isDriving: existing.isDriving ?? t.isDriving,
                  isIdling: existing.isIdling ?? t.isIdling,
                  isParked: existing.isParked ?? t.isParked,
                };
              }
              return t;
            });
          });
          setBranches(rawBranches.filter((b: any) => !recentlyDeletedIdsRef.current.has(b.id)));
          setUsers(deduplicateUsers(rawUsers.filter((u: any) => !recentlyDeletedIdsRef.current.has(u.id))));
          isStateHydratedRef.current = true;
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Offline Local Cache)`);
          setDbActive(false);
          setSyncStatus('IDLE');

          // If we restored a custom state from the cache on boot, sync it back to the backend in-memory store
          if (loadedFromCache) {
            syncStateToSupabase(tenantId, rawDeliveries, rawTrucks, rawBranches, rawUsers);
          }
        }
      } catch (err: any) {
        console.error("Failed to fetch live Supabase tenant state:", err);
        setLastFetchError(err.message || String(err));
        setDbActive(false);
        setSyncStatus('ERROR');
        
        // Upgrade: Graceful, non-blocking local storage cache hydration so that the user is NOT stuck with a frozen/blank UI
        try {
          console.warn("Using offline / cached database hydration fallback to maintain interactive operations.");
          const cachedDeliveries = localStorage.getItem(`prospaces_deliveries_tenant_${tenantId}`);
          const cachedTrucks = localStorage.getItem(`prospaces_trucks_tenant_${tenantId}`);
          const cachedBranches = localStorage.getItem(`prospaces_branches_tenant_${tenantId}`);
          const cachedUsers = localStorage.getItem(`prospaces_users_tenant_${tenantId}`);

          let rawDeliveries = cachedDeliveries ? JSON.parse(cachedDeliveries) : [];
          let rawTrucks = cachedTrucks ? JSON.parse(cachedTrucks) : [];
          let rawBranches = cachedBranches ? JSON.parse(cachedBranches) : [];
          let rawUsers = cachedUsers ? JSON.parse(cachedUsers) : [];

          if (!rawBranches) rawBranches = [];
          if (!rawTrucks) rawTrucks = [];

          setDeliveries(rawDeliveries.filter((d: any) => !recentlyDeletedIdsRef.current.has(d.id)));
          setTrucks(deduplicateTrucks(rawTrucks.filter((t: any) => !recentlyDeletedIdsRef.current.has(t.id))));
          setBranches(rawBranches.filter((b: any) => !recentlyDeletedIdsRef.current.has(b.id)));
          setUsers(deduplicateUsers(rawUsers.filter((u: any) => !recentlyDeletedIdsRef.current.has(u.id))));
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Offline Local Fallback)`);
        } catch (fbErr) {
          console.error("Fallback state load failed:", fbErr);
          setDeliveries([]);
          setTrucks([]);
          setBranches([]);
          setUsers([]);
        }
      }
    };

    loadState();
  }, [currentTenant, loadTrigger, isDbInitializing]);

  // Periodic state polling to retrieve live driver GPS and order updates on desktop/other mobiles
  useEffect(() => {
    if (!currentTenant) return;
    if (currentUser?.role === 'SUPER_ADMIN') return;

    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        setLoadTrigger(prev => prev + 1);
      }
    }, 60000);

    return () => clearInterval(interval);
  }, [currentTenant, currentUser?.role]);

  const realtimeChannelRef = useRef<any>(null);

  // Setup Supabase Realtime Broadcast
  useEffect(() => {
    if (!currentTenant) return;
    const supabase = getFrontendSupabase();
    if (!supabase) return;

    const channelName = `tenant_${currentTenant.id}`;
    const channel = supabase.channel(channelName);

    channel.on(
      'broadcast',
      { event: 'gps_update' },
      (payload) => {
        const data = payload.payload;
        if (data && data.truckId) {
          const nowIso = new Date().toISOString();
          setTrucks(prevTrucks => prevTrucks.map(t => {
            if (t.id === data.truckId) {
              return { 
                ...t, 
                lat: data.lat, 
                lng: data.lng,
                gpsLat: data.lat,
                gpsLng: data.lng,
                gpsLastHandshake: nowIso,
                gpsStatus: 'Connected'
              };
            }
            return t;
          }));
        }
      }
    );

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        console.log('Subscribed to Realtime Broadcast for tenant updates');
      }
    });

    realtimeChannelRef.current = channel;

    return () => {
      supabase.removeChannel(channel);
      realtimeChannelRef.current = null;
    };
  }, [currentTenant]);

  // Continuous live telematics polling from Fleet Complete API using authorized token
  useEffect(() => {
    if (!currentTenant) return;

    const fetchLiveFleetTelemetry = async () => {
      try {
        const res = await customFetch(`/api/vehicles?tenantId=${encodeURIComponent(currentTenant.id)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.success && Array.isArray(data.vehicles) && data.vehicles.length > 0) {
          const liveVehicles: any[] = data.vehicles;
          const isLiveGateway = data.fleetCompleteConnected !== false;
          setTrucks(prevTrucks => {
            let hasChanges = false;
            const updated = prevTrucks.map(truck => {
              const trkUNum = extractVehicleNumber(truck.id) || extractVehicleNumber(truck.name);
              const matchedLive = liveVehicles.find(v => {
                const vUNum = extractVehicleNumber(v.name || v.id);
                return (
                  v.id === truck.id ||
                  (v.name && truck.name && v.name.trim().toLowerCase() === truck.name.trim().toLowerCase()) ||
                  (trkUNum && vUNum && trkUNum === vUNum) ||
                  (v.vin && truck.vin && v.vin === truck.vin) ||
                  (v.hardwareId && truck.gpsDeviceId && v.hardwareId === truck.gpsDeviceId)
                );
              });

              if (matchedLive && typeof matchedLive.lat === 'number' && typeof matchedLive.lng === 'number') {
                const speed = typeof matchedLive.speed === 'number' ? matchedLive.speed : 0;
                const idlingMins = typeof matchedLive.idlingMins === 'number' ? matchedLive.idlingMins : 0;
                const isLiveUnit = isLiveGateway && matchedLive.source !== 'database_fallback';
                const nextGpsStatus = isLiveUnit ? 'Connected' : (truck.gpsStatus || 'Offline');
                const handshake = matchedLive.timestamp || truck.gpsLastHandshake || new Date().toISOString();

                const coordsChanged = truck.lat !== matchedLive.lat || truck.lng !== matchedLive.lng;
                const speedChanged = (truck.gpsSpeed ?? truck.speed ?? 0) !== speed;
                const statusChanged = truck.gpsStatus !== nextGpsStatus;
                if (!coordsChanged && !speedChanged && !statusChanged) {
                  return truck;
                }

                hasChanges = true;
                return {
                  ...truck,
                  lat: matchedLive.lat,
                  lng: matchedLive.lng,
                  gpsLat: matchedLive.lat,
                  gpsLng: matchedLive.lng,
                  currentLatitude: matchedLive.lat,
                  currentLongitude: matchedLive.lng,
                  gpsSpeed: speed,
                  speed: speed,
                  gpsIdlingMins: idlingMins,
                  gpsStatus: nextGpsStatus,
                  gpsLastHandshake: handshake,
                  gpsSource: 'truck',
                  isDriving: speed > 0,
                  isIdling: speed === 0 && idlingMins > 0,
                  isParked: speed === 0 && idlingMins === 0,
                  statusText: speed > 0 ? `${speed} km/h` : (idlingMins > 0 ? 'Idling' : 'Parked')
                };
              }
              return truck;
            });
            return hasChanges ? updated : prevTrucks;
          });
        }
      } catch (_) {
        // Silently continue polling
      }
    };

    fetchLiveFleetTelemetry();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchLiveFleetTelemetry();
      }
    }, 15000); // Continuous live query every 15 seconds

    return () => clearInterval(interval);
  }, [currentTenant]);

  const lastGpsDbSyncRef = useRef<number>(Date.now());
  const lastHeartbeatRef = useRef<number>(0);

  // Periodic user online heartbeat
  useEffect(() => {
    if (!currentUser || !currentTenant) return;
    if (currentUser.role === 'SUPER_ADMIN') return;
    const now = Date.now();
    // Throttle heartbeat to once every 10 seconds
    if (now - lastHeartbeatRef.current < 10000) return;

    const { users: currentUsers, deliveries: currentDeliveries, trucks: currentTrucks, branches: currentBranches, currentTenant: stateTenant } = stateRef.current;
    if (currentUsers.length === 0) return;

    // Prevent cross-tenant writes if state is stale or mismatches the active tenant
    if (!stateTenant || stateTenant.id !== currentTenant.id) {
      console.debug("[Heartbeat] Tenant mismatch in ref state. Skipping heartbeat save.");
      return;
    }

    const hasDifferentTenantData = 
      currentBranches.some(b => b.tenantId && b.tenantId !== currentTenant.id) ||
      currentUsers.some(u => u.tenantId && u.tenantId !== currentTenant.id) ||
      currentTrucks.some(t => t.tenantId && t.tenantId !== currentTenant.id);

    if (hasDifferentTenantData) {
      console.debug("[Heartbeat] Loaded state contains items from a different tenant. Skipping heartbeat save.");
      return;
    }

    lastHeartbeatRef.current = now;
    const timestamp = new Date().toISOString();
    const updatedUsers = currentUsers.map(u => u.id === currentUser.id ? { ...u, lastActive: timestamp } : u);
    setUsers(updatedUsers);

    // Call lightweight user heartbeat endpoint or fallback directly to direct Supabase update
    const doHeartbeat = async () => {
      if (isExpressBackendAvailableRef.current !== true) {
        saveUserHeartbeatDirect(currentTenant.id, currentUser.id, timestamp).catch(() => {});
        return;
      }
      try {
        const res = await customFetch("/api/tenant/user-heartbeat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: currentTenant.id,
            userId: currentUser.id,
            lastActive: timestamp
          })
        });
        if (res.ok) {
          const contentType = res.headers.get("content-type") || "";
          if (contentType.includes("application/json")) {
            return;
          }
        }
        await saveUserHeartbeatDirect(currentTenant.id, currentUser.id, timestamp);
      } catch (err) {
        saveUserHeartbeatDirect(currentTenant.id, currentUser.id, timestamp).catch(() => {});
      }
    };
    doHeartbeat();
  }, [currentUser, currentTenant, loadTrigger]);

  // Auto-heal/reconcile state to ensure logged-in user and driver vehicles are always present and properly linked
  useEffect(() => {
    if (!currentUser || !currentTenant) return;
    if (currentUser.role === 'SUPER_ADMIN') return;
    if (!isStateHydratedRef.current) return;
    
    // We only heal if state has finished loading (i.e. branches is populated, indicating we have state)
    if (branches.length === 0) return;

    // Check for tenant data contamination to prevent cross-tenant writes during state hydration
    const hasDifferentTenantData = 
      branches.some(b => b.tenantId && b.tenantId !== currentTenant.id) ||
      users.some(u => u.tenantId && u.tenantId !== currentTenant.id) ||
      trucks.some(t => t.tenantId && t.tenantId !== currentTenant.id);

    if (hasDifferentTenantData) {
      console.debug("[Auto-Heal] Loaded state contains items from a different tenant. Skipping auto-heal to avoid data contamination.");
      return;
    }

    let stateUpdated = false;
    let newUsers = [...users];
    let newTrucks = [...trucks];
    let newBranches = [...branches];

    // Migrate branch ID "500" (typo) to "DC-WINAMILL"
    if (newBranches.some(b => b.id === "500")) {
      const hasWinamill = newBranches.some(b => b.id === "DC-WINAMILL");
      if (hasWinamill) {
        newBranches = newBranches.filter(b => b.id !== "500");
      } else {
        newBranches = newBranches.map(b => b.id === "500" ? { ...b, id: "DC-WINAMILL" } : b);
      }
      newTrucks = newTrucks.map(t => t.branchId === "500" ? { ...t, branchId: "DC-WINAMILL" } : t);
      newUsers = newUsers.map(u => u.associatedStoreId === "500" ? { ...u, associatedStoreId: "DC-WINAMILL" } : u);
      stateUpdated = true;
    }

    // Migrate branch ID "DC-ELMSDALE" to "01070" only if DC-ELMSDALE is not a valid branch
    const hasElmsdaleBranch = newBranches.some(b => b.id === "DC-ELMSDALE" || b.id === "ELMSDALE");
    if (!hasElmsdaleBranch && newTrucks.some(t => t.branchId === "DC-ELMSDALE" || t.branchId === "ELMSDALE")) {
      newTrucks = newTrucks.map(t => (t.branchId === "DC-ELMSDALE" || t.branchId === "ELMSDALE") ? { ...t, branchId: "01070" } : t);
      stateUpdated = true;
    }

    // Safeguard uniqueness to avoid duplicate keys in React and ON CONFLICT constraint errors in database
    const uniqueBranchesMap = new Map<string, Branch>();
    newBranches.forEach(b => uniqueBranchesMap.set(b.id, b));
    if (uniqueBranchesMap.size !== newBranches.length) {
      newBranches = Array.from(uniqueBranchesMap.values());
      stateUpdated = true;
    }

    const uniqueTrucksMap = new Map<string, Truck>();
    newTrucks.forEach(t => uniqueTrucksMap.set(t.id, t));
    if (uniqueTrucksMap.size !== newTrucks.length) {
      newTrucks = Array.from(uniqueTrucksMap.values());
      stateUpdated = true;
    }

    const uniqueUsersMap = new Map<string, User>();
    newUsers.forEach(u => uniqueUsersMap.set(u.id, u));
    if (uniqueUsersMap.size !== newUsers.length) {
      newUsers = Array.from(uniqueUsersMap.values());
      stateUpdated = true;
    }

    // 1. Ensure current user exists in users list
    const userExists = newUsers.some(u => u.id === currentUser.id || u.email.toLowerCase() === currentUser.email.toLowerCase());
    if (!userExists) {
      const newUserRecord: User = {
        id: currentUser.id || `USR-${Math.floor(10000 + Math.random() * 90000)}`,
        tenantId: currentTenant.id,
        name: currentUser.name,
        email: currentUser.email,
        role: currentUser.role,
        phone: currentUser.phone || "",
        status: "Active",
        associatedStoreId: currentUser.associatedStoreId || "DC-WINAMILL",
        driverLicenseExpire: currentUser.driverLicenseExpire || (userHasRole(currentUser, 'Driver') ? "2027-01-22" : undefined),
        lastActive: new Date().toISOString()
      };
      newUsers.push(newUserRecord);
      stateUpdated = true;
    } else {
      // Update lastActive timestamp if it's too old or not set to maintain online status
      newUsers = newUsers.map(u => {
        if (u.email.toLowerCase() === currentUser.email.toLowerCase()) {
          const nowStr = new Date().toISOString();
          const lastActiveTime = u.lastActive ? new Date(u.lastActive).getTime() : 0;
          if (Date.now() - lastActiveTime > 15000) {
            stateUpdated = true;
            return { ...u, lastActive: nowStr };
          }
        }
        return u;
      });
    }

    if (stateUpdated) {
      setUsers(newUsers);
      setTrucks(newTrucks);
      setBranches(newBranches);
      syncStateToSupabase(currentTenant.id, deliveries, newTrucks, newBranches, newUsers);
    }
  }, [currentUser, currentTenant, branches.length, users.length, trucks.length]);

  // Load corporate tenants on boot
  useEffect(() => {
    const loadTenants = async () => {
      const applyLoadedTenants = (tenantsList: Tenant[]) => {
        if (!tenantsList || tenantsList.length === 0) return;
        setAllTenants(tenantsList);
        localStorage.setItem('prospaces_all_tenants', JSON.stringify(tenantsList));
        setCurrentTenant(prev => {
          if (!prev) return prev;
          const match = tenantsList.find((t: any) => t.id === prev.id);
          if (match) {
            localStorage.setItem('prospaces_active_tenant', JSON.stringify(match));
            return match;
          }
          return prev;
        });
      };

      try {
        // Run connectivity diagnostics on mount to initialize the frontend Supabase client early
        checkSupabaseStatus().catch(() => {});

        if (isExpressBackendAvailableRef.current === false) {
          const directTenants = await fetchTenantsDirect();
          applyLoadedTenants(directTenants);
          return;
        }

        const res = await customFetch("/api/tenants");
        if (!res.ok) {
          throw new Error(`Server returned non-ok status: ${res.status}`);
        }
        const contentType = res.headers.get("content-type") || "";
        if (!contentType.includes("application/json")) {
          throw new Error("Server returned non-JSON content.");
        }
        const data = await res.json();
        if (data.tenants && data.tenants.length > 0) {
          applyLoadedTenants(data.tenants);
        } else {
          const directTenants = await fetchTenantsDirect();
          applyLoadedTenants(directTenants);
        }
      } catch (err: any) {
        isExpressBackendAvailableRef.current = false;
        console.debug("Failed retrieving tenants from API, trying direct client lookup:", err.message || err);
        try {
          const directTenants = await fetchTenantsDirect();
          applyLoadedTenants(directTenants);
        } catch (directErr) {
          console.error("Direct tenants lookup failed as well:", directErr);
        }
      }
    };
        loadTenants();
      }, []);

      // Synchronize Google Maps API key from tenant defaults
      useEffect(() => {
        const syncTenantGoogleMapsKey = async () => {
          try {
            const activeTenantId = currentTenant?.id || 'rona_atlantic';
            const res = await customFetch(`/api/maps-key?tenantId=${encodeURIComponent(activeTenantId)}`);
            if (res.ok) {
              const data = await res.json();
              if (data?.key && typeof data.key === 'string' && data.key.trim().length > 5) {
                const cleanKey = data.key.trim();
                localStorage.setItem('GOOGLE_MAPS_PLATFORM_KEY', cleanKey);
                (window as any).GOOGLE_MAPS_PLATFORM_KEY = cleanKey;
                console.info(`[ProSpaces Logistics] Synced Google Maps API key from tenant defaults (${data.source || 'tenant'})`);
              }
            }
          } catch (e) {
            console.warn("[ProSpaces Logistics] Notice syncing tenant Google Maps key:", e);
          }
        };
        syncTenantGoogleMapsKey();
      }, [currentTenant?.id]);

      const handleAddTenant = async (newTenant: Tenant) => {
    let savedTenant = newTenant;
    try {
      const res = await customFetch("/api/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenant: newTenant })
      });
      if (!res.ok) {
        throw new Error(`Server returned status ${res.status}`);
      }
      const data = await res.json();
      if (data.tenant) {
        savedTenant = data.tenant;
      }
    } catch (err) {
      console.warn("Express backend register tenant notice, performing direct Supabase upsert:", err);
      try {
        const directSaved = await saveTenantDirect(newTenant);
        if (directSaved) {
          savedTenant = directSaved;
        }
      } catch (directErr: any) {
        console.error("Direct tenant creation notice:", directErr);
      }
    }

    const updated = [...allTenants.filter(t => t.id !== savedTenant.id), savedTenant];
    setAllTenants(updated);
    localStorage.setItem('prospaces_all_tenants', JSON.stringify(updated));
  };

  const handleUpdateTenant = async (updatedTenant: Tenant) => {
    let savedTenant = updatedTenant;
    try {
      const res = await customFetch("/api/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenant: updatedTenant })
      });
      if (!res.ok) {
        throw new Error(`Server returned status ${res.status}`);
      }
      const data = await res.json();
      if (data.tenant) {
        savedTenant = data.tenant;
      }
    } catch (err) {
      console.warn("Express backend save tenant notice, performing direct Supabase upsert:", err);
      try {
        const directSaved = await saveTenantDirect(updatedTenant);
        if (directSaved) {
          savedTenant = directSaved;
        }
      } catch (directErr: any) {
        console.error("Direct tenant save notice:", directErr);
      }
    }

    const updated = allTenants.map(t => t.id === savedTenant.id ? savedTenant : t);
    setAllTenants(updated);
    localStorage.setItem('prospaces_all_tenants', JSON.stringify(updated));
    if (currentTenant && currentTenant.id === savedTenant.id) {
      setCurrentTenant(savedTenant);
      localStorage.setItem('prospaces_active_tenant', JSON.stringify(savedTenant));
    }
  };

  const handleDeleteTenant = async (id: string) => {
    try {
      const res = await customFetch(`/api/tenants/${id}`, {
        method: "DELETE"
      });
      if (!res.ok) {
        throw new Error(`Server returned status ${res.status}`);
      }
    } catch (err) {
      console.warn("Express backend delete tenant notice, executing direct Supabase deletion:", err);
      try {
        await deleteTenantDirect(id);
      } catch (directErr: any) {
        console.error("Direct tenant delete notice:", directErr);
      }
    }

    const updated = allTenants.filter(t => t.id !== id);
    setAllTenants(updated);
    localStorage.setItem('prospaces_all_tenants', JSON.stringify(updated));
    if (currentTenant && currentTenant.id === id) {
      const fallback = updated[0] || null;
      setCurrentTenant(fallback);
      if (fallback) {
        localStorage.setItem('prospaces_active_tenant', JSON.stringify(fallback));
      } else {
        localStorage.removeItem('prospaces_active_tenant');
      }
    }
  };

  // Sync with Supabase when deliveries change
  const handleAddOrUpdateDelivery = async (newRecord: DeliveryRecord) => {
    const tenantId = currentTenant?.id || (currentUser as any)?.organization_id || 'rona_atlantic';
    lastMutationTimeRef.current = Date.now();

    const recordToSave: DeliveryRecord = {
      ...newRecord,
      tenantId: newRecord.tenantId || tenantId
    };

    const newIdClean = (recordToSave.id || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const newOrderClean = (recordToSave.epicorSalesOrder || recordToSave.invoiceNumber || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

    const updated = [...deliveries];
    const index = updated.findIndex(d => {
      if (d.id === recordToSave.id) return true;
      if (d.epicorSalesOrder && recordToSave.epicorSalesOrder && d.epicorSalesOrder === recordToSave.epicorSalesOrder) return true;
      if (d.invoiceNumber && recordToSave.invoiceNumber && d.invoiceNumber === recordToSave.invoiceNumber) return true;
      
      const dIdClean = (d.id || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      const dOrderClean = (d.epicorSalesOrder || d.invoiceNumber || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (newIdClean && dIdClean && (dIdClean === newIdClean || dIdClean.includes(newIdClean) || newIdClean.includes(dIdClean))) return true;
      if (newOrderClean && dOrderClean && (dOrderClean === newOrderClean)) return true;
      return false;
    });

    if (index >= 0) {
      updated[index] = recordToSave;
    } else {
      updated.unshift(recordToSave);
    }
    setDeliveries(updated);

    try {
      localStorage.setItem(`prospaces_deliveries_tenant_${tenantId}`, JSON.stringify(updated));
    } catch {}

    // 1. Direct Supabase write for instant guaranteed database consistency
    try {
      await saveDeliveryDirect(recordToSave, tenantId);
    } catch (directErr) {
      console.warn("Direct saveDeliveryDirect notice:", directErr);
    }

    // 2. Multi-tenant full state sync
    await syncStateToSupabase(tenantId, updated, trucks, branches, users);
  };

  const deleteRecordWithFallback = async (table: string, id: string, tenantId: string) => {
    lastMutationTimeRef.current = Date.now();
    recentlyDeletedIdsRef.current.add(id);

    // 1. Trigger direct Supabase client deletion for instantaneous database consistency
    try {
      await deleteRecordDirect(table, id, tenantId);
    } catch (directErr) {
      console.warn("Direct Supabase deletion notice:", directErr);
    }

    // 2. Also notify express backend to clean in-memory state and perform server-side cascade
    try {
      const res = await customFetch(`/api/tenant/delete-record?table=${table}&id=${id}&tenantId=${tenantId}`, { method: 'DELETE' });
      if (!res.ok) {
        console.warn(`Server delete-record returned status ${res.status}`);
      }
    } catch (apiErr) {
      console.warn("API delete-record notice:", apiErr);
    }
  };

  const handleDeleteDelivery = async (id: string) => {
    if (!currentTenant) return;
    const updated = deliveries.filter(d => d.id !== id);
    setDeliveries(updated);
    setSyncStatus('SYNCING');
    lastMutationTimeRef.current = Date.now();
    try {
      await deleteRecordWithFallback('deliveries', id, currentTenant.id);
      await syncStateToSupabase(currentTenant.id, updated, trucks, branches, users);
    } catch (err) {
      console.error("Delete delivery error:", err);
      setSyncStatus('ERROR');
    }
  };

  const isCurrentAdminUser = (): boolean => {
    if (!currentUser) return false;
    const norm = String(currentUser.role || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    return ['admin', 'super_admin', 'superadmin'].includes(norm) || userHasRole(currentUser, 'Admin') || userHasRole(currentUser, 'SUPER_ADMIN');
  };

  // Fleet handlers (Admin only)
  const handleAddTruck = async (newTruck: Truck) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    lastMutationTimeRef.current = Date.now();
    const truckWithTenant: Truck = {
      ...newTruck,
      tenantId: currentTenant.id,
      _isNew: true
    };
    const updated = [...trucks.filter(t => t.id !== truckWithTenant.id), truckWithTenant];
    setTrucks(updated);
    setSyncStatus('SYNCING');
    try {
      localStorage.setItem(`prospaces_trucks_tenant_${currentTenant.id}`, JSON.stringify(updated));
    } catch {}

    try {
      // 1. Direct Supabase write for instant guaranteed persistence in supabase table
      await saveTruckDirect(truckWithTenant, currentTenant.id);
      // 2. Sync state to ensure backend and other clients are synchronized
      await syncStateToSupabase(currentTenant.id, deliveries, updated, branches, users);
      setSyncStatus('IDLE');
      setLastSyncTime(new Date().toLocaleTimeString());
    } catch (err) {
      console.error("Add truck persistence error:", err);
      setSyncStatus('ERROR');
    }
  };

  const handleUpdateTruck = async (updatedTruck: Truck) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    lastMutationTimeRef.current = Date.now();
    const truckWithTenant: Truck = {
      ...updatedTruck,
      tenantId: currentTenant.id
    };
    const updated = trucks.map(t => t.id === updatedTruck.id ? truckWithTenant : t);
    setTrucks(updated);
    setSyncStatus('SYNCING');
    try {
      localStorage.setItem(`prospaces_trucks_tenant_${currentTenant.id}`, JSON.stringify(updated));
    } catch {}

    try {
      // 1. Direct Supabase write for instant guaranteed persistence in supabase table
      await saveTruckDirect(truckWithTenant, currentTenant.id);
      // 2. Sync state to ensure backend and other clients are synchronized
      await syncStateToSupabase(currentTenant.id, deliveries, updated, branches, users);
      setSyncStatus('IDLE');
      setLastSyncTime(new Date().toLocaleTimeString());
    } catch (err) {
      console.error("Update truck persistence error:", err);
      setSyncStatus('ERROR');
    }
  };

  const handleDeleteTruck = async (id: string) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    const updated = trucks.filter(t => t.id !== id);
    setTrucks(updated);
    setSyncStatus('SYNCING');
    lastMutationTimeRef.current = Date.now();
    recentlyDeletedIdsRef.current.add(id);
    try {
      localStorage.setItem(`prospaces_trucks_tenant_${currentTenant.id}`, JSON.stringify(updated));
    } catch {}

    try {
      // 1. Permanently remove truck from Supabase database table and telemetry history
      await deleteRecordWithFallback('trucks', id, currentTenant.id);
      // 2. Sync remaining state
      await syncStateToSupabase(currentTenant.id, deliveries, updated, branches, users);
      setSyncStatus('IDLE');
      setLastSyncTime(new Date().toLocaleTimeString());
    } catch (err) {
      console.error("Delete truck error:", err);
      setSyncStatus('ERROR');
    }
  };

  // Branch / Store handlers (Admin only)
  const handleAddBranch = async (newBranch: Branch) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    const updated = [...branches, newBranch];
    setBranches(updated);
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, updated, users);
  };

  const handleUpdateBranch = async (updatedBranch: Branch) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    const updated = branches.map(b => b.id === updatedBranch.id ? updatedBranch : b);
    setBranches(updated);
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, updated, users);
  };

  const handleDeleteBranch = async (id: string) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    const updated = branches.filter(b => b.id !== id);
    setBranches(updated);
    setSyncStatus('SYNCING');
    lastMutationTimeRef.current = Date.now();
    try {
      await deleteRecordWithFallback('branches', id, currentTenant.id);
      await syncStateToSupabase(currentTenant.id, deliveries, trucks, updated, users);
    } catch (err) {
      console.error("Delete branch error:", err);
      setSyncStatus('ERROR');
    }
  };

  const handleUpdateClosureRules = async (rules: SlotClosureRule[]) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    let updatedBranches = [...branches];
    if (updatedBranches.length === 0) {
      updatedBranches = [{ id: 'ALL', name: 'All Stores', type: 'STORE', address: 'Main Center', closureRules: rules }];
    } else {
      updatedBranches = updatedBranches.map((b, idx) => idx === 0 ? { ...b, closureRules: rules } : b);
    }
    setBranches(updatedBranches);
    try {
      localStorage.setItem(`prospaces_closure_rules_${currentTenant.id}`, JSON.stringify(rules));
    } catch (e) {}
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, updatedBranches, users);
  };

  const handleUpdateStoreConfigs = async (configs: Record<string, StoreDeliveryConfig>) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    let updatedBranches = branches.map(b => {
      const configForBranch = configs[b.id] || configs['ALL'];
      if (configForBranch) {
        return {
          ...b,
          deliveryBoardConfig: configForBranch,
          deliveryDays: configForBranch.deliveryDays
        };
      }
      return b;
    });
    if (updatedBranches.length === 0) {
      const defaultConfig = configs['ALL'] || { branchId: 'ALL', deliveryDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], amTimeRange: '07:00 AM - 12:00 PM', pmTimeRange: '12:00 PM - 05:00 PM', amMaxCap: 6, pmMaxCap: 6, cutoffTime: '16:00', allowOverbooking: false };
      updatedBranches = [{ id: 'ALL', name: 'All Stores', type: 'STORE', address: 'Main Center', deliveryBoardConfig: defaultConfig, deliveryDays: defaultConfig.deliveryDays }];
    }
    setBranches(updatedBranches);
    try {
      localStorage.setItem(`prospaces_store_configs_${currentTenant.id}`, JSON.stringify(configs));
    } catch (e) {}
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, updatedBranches, users);
  };

  const handleUpdateManualFullTrucks = async (updated: Record<string, boolean>) => {
    setManualFullTrucks(updated);
    if (!currentTenant) return;
    const tenantId = currentTenant.id;
    try {
      localStorage.setItem(`prospaces_manual_full_trucks_${tenantId}`, JSON.stringify(updated));
      localStorage.setItem('prospaces_manual_full_trucks', JSON.stringify(updated));
    } catch (e) {}

    let updatedBranches = [...branches];
    if (updatedBranches.length === 0) {
      updatedBranches = [{ id: 'ALL', name: 'All Stores', type: 'STORE', address: 'Main Center', manualFullTrucks: updated } as any];
    } else {
      updatedBranches = updatedBranches.map((b, idx) => idx === 0 ? { ...b, manualFullTrucks: updated } : b);
    }
    setBranches(updatedBranches);
    await syncStateToSupabase(tenantId, deliveries, trucks, updatedBranches, users);
  };

  // User handlers (Admin only)
  const handleAddUser = async (newUser: User) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    lastMutationTimeRef.current = Date.now();
    const userWithTenant: User = {
      ...newUser,
      tenantId: currentTenant.id,
    };
    const updated = [...users, userWithTenant];
    setUsers(updated);
    try {
      localStorage.setItem(`prospaces_users_tenant_${currentTenant.id}`, JSON.stringify(updated));
    } catch {}
    try {
      const directSave = await saveUserDirect(userWithTenant, currentTenant.id);
      if (!directSave.success) {
        console.warn("Direct saveUserDirect returned error:", directSave.error);
      }
    } catch (directErr) {
      console.warn("Direct saveUserDirect notice:", directErr);
    }
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, updated);
  };

  const handleUpdateUser = async (updatedUser: User) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    lastMutationTimeRef.current = Date.now();
    const userWithTenant: User = {
      ...updatedUser,
      tenantId: currentTenant.id,
    };
    const updated = users.map(u => u.id === userWithTenant.id ? { ...u, ...userWithTenant } : u);
    setUsers(updated);
    try {
      localStorage.setItem(`prospaces_users_tenant_${currentTenant.id}`, JSON.stringify(updated));
    } catch {}
    try {
      const directSave = await saveUserDirect(userWithTenant, currentTenant.id);
      if (!directSave.success) {
        console.warn("Direct saveUserDirect update error:", directSave.error);
      }
    } catch (directErr) {
      console.warn("Direct saveUserDirect update notice:", directErr);
    }
    await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, updated);
  };

  const handleDeleteUser = async (id: string) => {
    if (!currentTenant || !isCurrentAdminUser()) return;
    const updated = users.filter(u => u.id !== id);
    setUsers(updated);
    setSyncStatus('SYNCING');
    lastMutationTimeRef.current = Date.now();
    try {
      await deleteRecordWithFallback('users', id, currentTenant.id);
      await syncStateToSupabase(currentTenant.id, deliveries, trucks, branches, updated);
    } catch (err) {
      console.error("Delete user error:", err);
      setSyncStatus('ERROR');
    }
  };

  // Purge / Clear all operational data for the current tenant to start totally fresh
  const handleClearAllData = async () => {
    if (!currentTenant || !currentUser || !isCurrentAdminUser()) return;
    
    const confirmMessage = `Are you absolutely sure you want to remove all operational test data (Deliveries, Stores, Trucks, and other custom users) for ${currentTenant.name}?\n\nThis will permanently empty all tables in the live database, but your active administrator profile (${currentUser.email}) will be kept so you stay logged in.`;
    
    if (window.confirm(confirmMessage)) {
      const tenantId = currentTenant.id;
      
      const emptyDeliveries: DeliveryRecord[] = [];
      const emptyTrucks: Truck[] = [];
      const emptyBranches: Branch[] = [];
      const preservedUsers: User[] = [currentUser];
      
      // Update local state
      setDeliveries(emptyDeliveries);
      setTrucks(emptyTrucks);
      setBranches(emptyBranches);
      setUsers(preservedUsers);
      
      // Call the live API to wipe database records permanently
      setSyncStatus('SYNCING');

      if (isExpressBackendAvailableRef.current === false) {
        try {
          await clearAllDirect(tenantId);
          await saveTenantStateDirect(tenantId, emptyDeliveries, emptyTrucks, emptyBranches, preservedUsers);
          setSyncStatus('SUCCESS');
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Direct Clean Sync Completed)`);
          alert("All operational and test data has been successfully deleted from Supabase!");
        } catch (directErr) {
          console.error("Direct clear operation failed:", directErr);
          setSyncStatus('ERROR');
          alert("Could not clear live tables directly. Verify Supabase schema and network connection.");
        }
        return;
      }

      try {
        const res = await customFetch("/api/tenant/clear-all", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId,
            keepUserEmail: currentUser.email
          })
        });
        
        if (res.ok) {
          setSyncStatus('SUCCESS');
          setLastSyncTime(new Date().toLocaleTimeString());
          alert("All operational and test data has been successfully deleted from the live system!");
        } else {
          throw new Error("API returned failed response");
        }
      } catch (err) {
        isExpressBackendAvailableRef.current = false;
        console.error("Failed to delete live records via API, fallback to manual syncing:", err);
        try {
          await clearAllDirect(tenantId);
          // Re-save preserved user to Supabase
          await saveTenantStateDirect(tenantId, emptyDeliveries, emptyTrucks, emptyBranches, preservedUsers);
          setSyncStatus('SUCCESS');
          setLastSyncTime(`${new Date().toLocaleTimeString()} (Direct Clean Sync Completed)`);
          alert("All operational and test data has been successfully deleted from Supabase!");
        } catch (directErr) {
          console.error("Direct clear operation failed too:", directErr);
          setSyncStatus('ERROR');
          alert("Could not clear live tables directly. Verify Supabase schema and network connection.");
        }
      }
    }
  };


  const viewFallback = (
    <div className="min-h-[300px] flex items-center justify-center p-8">
      <div className="h-8 w-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" />
    </div>
  );

  if (!currentTenant || !currentUser) {
    if (showLogin || ['driver', 'driver-app', 'driver-mobile', 'epod'].includes(activeTab)) {
      return (
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0A0F1D]"><div className="h-10 w-10 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" /></div>}>
          <LoginScreen 
            onLoginSuccess={(tenant, user) => {
              handleLoginSuccess(tenant, user);
              setShowLogin(false);
            }} 
            tenantsList={allTenants} 
            onBackToLanding={() => { 
              // If they are on a driver URL, taking them to the landing page might be confusing,
              // but we'll respect the back button by redirecting them to the dashboard/landing state
              setActiveTab('dashboard');
              setShowLogin(false);
            }}
          />
        </Suspense>
      );
    }
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#0A0F1D]"><div className="h-10 w-10 rounded-full border-2 border-blue-600 border-t-transparent animate-spin" /></div>}>
        <LandingPage 
          onStartTrial={() => setShowLogin(true)} 
          onBookDemo={() => setShowLogin(true)} 
          onLoginClick={() => setShowLogin(true)} 
        />
      </Suspense>
    );
  }

  // Check if logged in user is a SUPER_ADMIN in tenant maintenance mode
  if (currentUser.role === 'SUPER_ADMIN' && superAdminViewMode === 'tenant_maintenance') {
    return (
      <div className="min-h-screen bg-slate-900 flex flex-col font-sans text-slate-100 antialiased selection:bg-amber-500 selection:text-slate-950 animate-fade-in" id="super-admin-layout">
        
        {/* Super Admin Top Header */}
        <header className="bg-slate-950 text-white border-b border-amber-500/25 shadow-xl animate-slide-down" id="super-admin-header">
          <div className="max-w-[1920px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-4 flex flex-col sm:flex-row items-center justify-between gap-4">
            
            {/* Branded Logo representation */}
            <div className="flex items-center space-x-3.5 text-center sm:text-left">
              <div className="shrink-0 flex items-center justify-center">
                <img 
                  src={typeof prospacesLogoDark === 'string' && prospacesLogoDark ? prospacesLogoDark : '/logistics-logo-dark.png'} 
                  alt="ProSpaces Logo" 
                  className="h-10 sm:h-12 w-auto object-contain border-none ring-0 outline-none shadow-none bg-transparent"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const target = e.currentTarget as HTMLImageElement;
                    if (target.src.endsWith('/logistics-logo-dark.png')) return;
                    target.src = '/logistics-logo-dark.png';
                  }}
                />
              </div>
              <div>
                <div className="flex items-center justify-center sm:justify-start space-x-2 flex-wrap gap-y-1.5">
                  <h2 className="font-sans font-black text-xl text-slate-100 tracking-tight leading-none m-0">ProSpaces</h2>
                  <span className="bg-amber-500/15 text-amber-400 text-[9.5px] uppercase font-mono px-2 py-0.5 rounded font-black border border-amber-500/30 tracking-widest leading-none">
                    Master Administrator
                  </span>
                  {currentTenant && (
                    <span className="bg-slate-800 text-amber-500/90 text-[9.5px] uppercase font-mono px-2 py-0.5 rounded border border-slate-700 tracking-wider font-extrabold leading-none">
                      Tenant: {currentTenant.name}
                    </span>
                  )}
                </div>
                <p className="text-slate-400 text-xs font-semibold mt-1.5 leading-none">
                  Global Organizational Partition Controls & Ecosystem Tenant Provisioning
                </p>
              </div>
            </div>

            {/* Super Admin Navigation View Switcher */}
            <div className="flex items-center bg-slate-900 border border-slate-800 p-1 rounded-xl space-x-1 shadow-inner">
              <button
                onClick={() => setSuperAdminViewMode('tenant_maintenance')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
                  superAdminViewMode === 'tenant_maintenance'
                    ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                <Building2 className="h-3.5 w-3.5" />
                <span>Tenant Maintenance</span>
              </button>
              <button
                onClick={() => setSuperAdminViewMode('app_workspace')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center space-x-1.5 ${
                  superAdminViewMode === 'app_workspace'
                    ? 'bg-amber-500 text-slate-950 shadow-sm font-black'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                <span>Launch App Workspace</span>
              </button>
              <a
                href="/track"
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center space-x-1.5 bg-sky-600 hover:bg-sky-500 text-white shadow-sm border border-sky-400/30"
                title="Preview Customer Delivery Live Tracking Portal in new tab"
              >
                <Package className="h-3.5 w-3.5" />
                <span>Customer Delivery Portal</span>
                <ExternalLink className="h-3 w-3 opacity-80" />
              </a>
            </div>

            {/* Quick Status Bar */}
            <div className="flex items-center space-x-4">
              <div
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-[10.5px] font-mono border leading-none transition-all duration-200 ${
                  supabaseStatus?.connected 
                    ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-300' 
                    : 'bg-amber-950/40 border-amber-500/30 text-amber-300 animate-pulse'
                }`}
                title={supabaseStatus?.connected ? "Live Database Sync Verified and Enforced" : "Connecting to unified Supabase server..."}
              >
                <Database className="h-3.5 w-3.5 text-current shrink-0" />
                <span>{supabaseStatus?.connected ? 'Live Database Sync Active' : 'Connecting...'}</span>
              </div>

              <button
                onClick={async () => {
                  setIsCheckingStatus(true);
                  try {
                    const status = await checkSupabaseStatus();
                    setDiagnosticsModal({
                      show: true,
                      title: "ProSpaces Database Diagnostics",
                      connected: !!status?.connected,
                      url: status?.url || 'Default/Local',
                      isServiceRoleKeyAnon: !!status?.isServiceRoleKeyAnon,
                      error: status?.connected ? null : (status?.error || "Supabase database credentials are unconfigured or placeholder.")
                    });
                  } catch (e: any) {
                    setDiagnosticsModal({
                      show: true,
                      title: "Diagnostics System Error",
                      connected: false,
                      url: 'Error',
                      isServiceRoleKeyAnon: false,
                      error: e.message || String(e)
                    });
                  } finally {
                    setIsCheckingStatus(false);
                  }
                }}
                title="Run database connection diagnostics & status verification"
                className="flex items-center space-x-1 bg-slate-850 hover:bg-slate-800 text-slate-200 border border-slate-800 px-2.5 py-1.5 rounded-lg text-[10.5px] font-mono transition-all duration-200 cursor-pointer shadow-sm active:scale-95"
              >
                <RefreshCw className={`h-3 w-3 ${isCheckingStatus ? 'animate-spin text-amber-400' : 'text-slate-400'}`} />
                <span>{isCheckingStatus ? 'Verifying...' : 'Diagnostics'}</span>
              </button>

              {/* Identity & control */}
              <div className="relative flex items-center border-l border-slate-800 pl-4">
                <button 
                  onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                  className="flex items-center space-x-2.5 hover:bg-slate-850 p-1.5 rounded-2xl transition-all cursor-pointer select-none text-left"
                  id="user-menu-trigger-admin"
                >
                  <div className="hidden lg:flex flex-col text-right font-sans">
                    <span className="text-xs font-bold leading-none text-slate-200">{currentUser.name}</span>
                    <span className="text-[9px] font-mono text-amber-400 leading-none mt-1 uppercase font-black tracking-wider">
                      {currentUser.role}
                    </span>
                  </div>
                  {renderUserAvatarHelper(currentUser.avatarUrl, currentUser.name, "h-8 w-8")}
                </button>

                {/* Dropdown Menu */}
                {isUserMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)} />
                    <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-100 dark:border-slate-800 p-4 z-50 animate-fade-in text-left">
                      <div className="bg-slate-50/70 dark:bg-slate-850 border border-slate-100 dark:border-slate-800 rounded-2xl p-4 flex flex-col items-center justify-center text-center mb-3">
                        <div className="relative group mb-3">
                          <div className="h-20 w-20 rounded-full overflow-hidden border-2 border-white dark:border-slate-700 shadow-md bg-white dark:bg-slate-800 flex items-center justify-center">
                            {renderUserAvatarHelper(currentUser.avatarUrl, currentUser.name, "h-full w-full")}
                          </div>
                          <button 
                            onClick={() => {
                              setIsUserMenuOpen(false);
                              setProfileActiveTab('photo');
                              setShowProfileModal(true);
                            }}
                            className="absolute bottom-0 right-0 bg-blue-600 hover:bg-blue-700 text-white p-1.5 rounded-full shadow-lg transition-all cursor-pointer"
                            title="Update Profile Photo"
                          >
                            <Camera className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <h4 className="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug">
                          {currentUser.name} &bull; {currentUser.role}
                        </h4>
                        <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 truncate max-w-full font-medium mt-0.5">
                          {currentUser.email}
                        </p>
                      </div>

                      {/* Theme Quick Switcher in User Menu */}
                      <div className="mb-2.5 p-2 bg-slate-50 dark:bg-slate-850 rounded-2xl border border-slate-100 dark:border-slate-800">
                        <div className="flex items-center justify-between px-1 mb-1.5">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1">
                            <Palette className="h-3 w-3 text-blue-500" />
                            <span>Theme Mode</span>
                          </span>
                          <span className="text-[9px] font-mono text-blue-600 dark:text-blue-400 font-bold capitalize bg-blue-50 dark:bg-blue-950/80 px-1.5 py-0.5 rounded border border-blue-200/60 dark:border-blue-800">
                            {themeMode}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setThemeMode('light')}
                            className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                              themeMode === 'light'
                                ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                            title="Light Mode"
                          >
                            <Sun className="h-3.5 w-3.5" />
                            <span>Light</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setThemeMode('dark')}
                            className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                              themeMode === 'dark'
                                ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                            title="Dark Mode"
                          >
                            <Moon className="h-3.5 w-3.5" />
                            <span>Dark</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setThemeMode('system')}
                            className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                              themeMode === 'system'
                                ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                            title="System Sync"
                          >
                            <Monitor className="h-3.5 w-3.5" />
                            <span>System</span>
                          </button>
                        </div>
                      </div>

                      <div className="space-y-0.5">
                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            setProfileActiveTab('appearance');
                            setShowProfileModal(true);
                          }}
                          className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                        >
                          <Palette className="h-4 w-4 text-blue-500" />
                          <span>Appearance & Theme</span>
                        </button>

                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            setProfileActiveTab('info');
                            setShowProfileModal(true);
                          }}
                          className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                        >
                          <Sliders className="h-4 w-4 text-slate-400" />
                          <span>Customize profile details</span>
                        </button>

                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            setProfileActiveTab('photo');
                            setShowProfileModal(true);
                          }}
                          className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                        >
                          <Camera className="h-4 w-4 text-slate-400" />
                          <span>Customize photo / avatar</span>
                        </button>

                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            setProfileActiveTab('password');
                            setShowProfileModal(true);
                          }}
                          className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                        >
                          <Key className="h-4 w-4 text-slate-400" />
                          <span>Passwords and autofill</span>
                        </button>

                        <div className="border-t border-slate-100 dark:border-slate-800 my-2" />

                        <div className="px-3 py-1 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                          <span>Sync engine status</span>
                          <span className="flex items-center space-x-1 text-green-600 dark:text-green-400 font-bold">
                            <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
                            <span>Sync is on</span>
                          </span>
                        </div>

                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            handleLogout();
                          }}
                          className="w-full flex items-center space-x-3 px-3 py-2.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-all font-black text-left cursor-pointer"
                        >
                          <LogOut className="h-4 w-4 text-rose-400" />
                          <span>Logoff</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

          </div>
        </header>

        {/* Core Screen */}
        <main className="flex-1 max-w-[1920px] w-full mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-8 flex flex-col space-y-6">
          <div className="bg-slate-800/40 p-6 rounded-3xl border border-slate-800/80 backdrop-blur-md" id="super-admin-content-card">
            <Suspense fallback={viewFallback}>
              <SuperAdminTenantsView 
                tenants={allTenants} 
                onAddTenant={handleAddTenant}
                onUpdateTenant={handleUpdateTenant}
                onDeleteTenant={handleDeleteTenant}
                supabaseStatus={supabaseStatus}
                currentUser={currentUser}
              />
            </Suspense>
          </div>
        </main>

        <footer className="bg-slate-950 text-slate-500 py-6 border-t border-slate-900 text-center text-xs" id="super-admin-footer">
          <div className="max-w-[1920px] mx-auto px-4 space-y-1">
            <p className="font-bold text-slate-400">ProSpaces Global Administration Node</p>
            <p className="text-[10px] text-slate-600 font-mono">
              Secured under master corporate administrative rules &bull; Full structural control over physical tenants.
            </p>
          </div>
        </footer>

      </div>
    );
  }

  const theme = getThemeClasses(currentTenant.primaryColor);

  const userRoleNormalized = (currentUser?.role || '').trim().toLowerCase();
  const isNavAdmin = ['admin', 'super_admin'].includes(userRoleNormalized) || userHasRole(currentUser, 'Admin') || userHasRole(currentUser, 'SUPER_ADMIN');
  const isNavDispatcher = userRoleNormalized === 'dispatcher' || userHasRole(currentUser, 'Dispatcher');
  const isNavDriver = userRoleNormalized === 'driver' || userHasRole(currentUser, 'Driver');
  const isNavPicker = userRoleNormalized === 'picker' || userHasRole(currentUser, 'Picker');
  const isNavUser = !isNavAdmin && !isNavDispatcher && !isNavDriver && !isNavPicker;

  // Combined checks for view space accessibility
  const showDispatcherSpace = isNavAdmin || isNavDispatcher || isNavUser;
  const showPickerSpace = isNavAdmin || isNavDispatcher || isNavPicker;
  const showDriverSpace = isNavAdmin || isNavDispatcher || isNavDriver;
  const showAdminSpace = isNavAdmin;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col font-sans text-gray-800 dark:text-slate-100 antialiased selection:bg-blue-600 selection:text-white w-full max-w-full overflow-x-hidden" id="main-app-container">
      
      {/* Super Admin Top Controller Banner when in App Workspace Mode (Hidden in driver mobile app) */}
      {(currentUser.role === 'SUPER_ADMIN' || userHasRole(currentUser, 'SUPER_ADMIN')) && !['epod', 'driver', 'driver-app', 'driver-mobile'].includes(activeTab) && (
        <div className="bg-slate-950 text-amber-300 px-4 py-2 flex flex-wrap items-center justify-between text-xs border-b border-amber-500/30 shadow-md gap-2 z-50">
          <div className="flex items-center space-x-2.5">
            <span className="bg-amber-500 text-slate-950 text-[10px] uppercase font-mono px-2 py-0.5 rounded font-black tracking-wider shadow-xs">
              SUPER ADMIN MODE
            </span>
            <span className="text-slate-200 font-medium">
              Active Workspace: <strong className="text-amber-400 font-bold">{currentTenant?.name}</strong> <span className="text-slate-400 font-mono text-[11px]">({currentTenant?.id})</span>
            </span>
          </div>
          <div className="flex items-center space-x-3">
            {allTenants.length > 0 && (
              <div className="flex items-center space-x-1.5">
                <label className="text-slate-400 text-[11px] font-mono">Switch Tenant:</label>
                <select
                  value={currentTenant?.id}
                  onChange={(e) => {
                    const found = allTenants.find(t => t.id === e.target.value);
                    if (found) {
                      setCurrentTenant(found);
                      localStorage.setItem('prospaces_active_tenant', JSON.stringify(found));
                    }
                  }}
                  className="bg-slate-900 text-amber-300 text-xs px-2.5 py-1 rounded-lg border border-slate-700 font-mono focus:outline-none focus:border-amber-500 cursor-pointer"
                >
                  {allTenants.map(t => (
                    <option key={t.id} value={t.id}>{t.name} ({t.id})</option>
                  ))}
                </select>
              </div>
            )}
            <button
              onClick={() => setSuperAdminViewMode('tenant_maintenance')}
              className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-black px-3 py-1 rounded-lg text-xs transition-all shadow-sm cursor-pointer border border-amber-300 flex items-center space-x-1.5"
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>Return to Tenant Maintenance</span>
            </button>
          </div>
        </div>
      )}
      
      {/* Enterprise Sticky Brand Header & Unified Navigation (Hidden when in standalone Driver App) */}
      {!['epod', 'driver', 'driver-app', 'driver-mobile'].includes(activeTab) && (
        <header className="sticky top-0 z-[999] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 shadow-xs transition-all duration-200" id="prospaces-header">
        <div className="max-w-[1920px] mx-auto px-3 sm:px-6 lg:px-8 py-2 sm:py-2.5 flex items-center justify-between gap-3">
          
          {/* Logo & title context */}
          <div className="flex items-center space-x-2.5 sm:space-x-3.5 text-left py-0.5">
            <div className="shrink-0 flex items-center justify-center">
              <img 
                src={typeof prospacesLogo === 'string' && prospacesLogo ? prospacesLogo : '/logistics-logo.png'} 
                alt="ProSpaces Logo" 
                className="h-10 sm:h-11 md:h-12 w-auto object-contain animate-fade-in dark:hidden border-none ring-0 outline-none shadow-none bg-transparent transition-all"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget as HTMLImageElement;
                  if (target.src.endsWith('/logistics-logo.png')) return;
                  target.src = '/logistics-logo.png';
                }}
              />
              <img 
                src={typeof prospacesLogoDark === 'string' && prospacesLogoDark ? prospacesLogoDark : '/logistics-logo-dark.png'} 
                alt="ProSpaces Logo" 
                className="h-10 sm:h-11 md:h-12 w-auto object-contain animate-fade-in hidden dark:block border-none ring-0 outline-none shadow-none bg-transparent transition-all"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const target = e.currentTarget as HTMLImageElement;
                  if (target.src.endsWith('/logistics-logo-dark.png')) return;
                  target.src = '/logistics-logo-dark.png';
                }}
              />
            </div>
            <div className="flex flex-col justify-center">
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 border border-blue-200/50 dark:border-blue-800 text-[8px] font-bold uppercase tracking-wider px-1 py-0.5 rounded font-mono leading-none">
                  Tenant
                </span>
                <span className="text-slate-400 dark:text-slate-500 text-[9px] uppercase font-bold tracking-wider font-sans leading-none hidden xs:inline">Active Workspace:</span>
              </div>
              <h1 className="font-sans font-black text-slate-900 dark:text-white text-xs sm:text-sm md:text-base tracking-tight leading-tight m-0 truncate max-w-[150px] sm:max-w-none">
                {currentTenant.name}
              </h1>
              <p className="text-slate-500 dark:text-slate-400 text-[8px] sm:text-[10px] font-semibold uppercase tracking-wider mt-0.5 leading-none flex items-center gap-1 sm:gap-1.5">
                <span>Enterprise Logistics Portal</span>
                <span className="opacity-40">&bull;</span>
                <span className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 px-1 py-0.5 rounded text-[8px] font-mono font-bold leading-none">{currentTenant.code}</span>
              </p>
            </div>
          </div>

          {/* Unified Classified Navigation Bar on Primary Header Line */}
          <div className="hidden lg:flex items-center space-x-1.5 xl:space-x-2.5 mx-auto px-2 select-none" id="prospaces-nav-header-line">
            {/* Group 1: Dispatcher Space */}
            {showDispatcherSpace && (
              <div className="relative nav-dropdown-container">
                <button 
                  onClick={() => setActiveNavDropdown(prev => prev === 'dispatcher' ? null : 'dispatcher')}
                  className={`flex items-center space-x-1.5 px-2.5 xl:px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                    ['telematics', 'dashboard', 'live-dashboard', 'queue', 'document-import', 'cargo-manifest-report'].includes(activeTab)
                      ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0"></span>
                  <span className="whitespace-nowrap">Dispatcher Space</span>
                  <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${activeNavDropdown === 'dispatcher' ? 'rotate-180' : ''}`} />
                </button>
                <div className={`absolute left-0 top-full pt-1 min-w-[200px] z-[100] transition-all duration-200 ${activeNavDropdown === 'dispatcher' ? 'opacity-100 visible translate-y-0' : 'opacity-0 invisible -translate-y-2 pointer-events-none'}`}>
                  <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl shadow-slate-200/50 dark:shadow-black/60 rounded-xl p-1.5">
                    <button
                      onClick={() => { setActiveTab('telematics'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'telematics' || activeTab === 'dashboard' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <MapIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                      <span>Map</span>
                    </button>

                    {showAdminSpace && (
                      <button
                        onClick={() => { setActiveTab('live-dashboard'); setActiveNavDropdown(null); }}
                        className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                          activeTab === 'live-dashboard' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Activity className="h-4 w-4 text-[#FF5A1F]" />
                        <span>Live Monitor</span>
                      </button>
                    )}

                    <button
                      onClick={() => { setActiveTab('queue'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'queue' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <ClipboardList className="h-4 w-4" />
                      <span>Freight Board</span>
                    </button>

                    {!isNavUser && (
                      <button
                        onClick={() => { setActiveTab('document-import'); setActiveNavDropdown(null); }}
                        className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                          activeTab === 'document-import' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <FileDown className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                        <span>Doc Import</span>
                      </button>
                    )}

                    <div className="my-1 border-t border-slate-100 dark:border-slate-800"></div>
                    <div className="px-3 py-1 text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans">Reports</div>
                    <button
                      onClick={() => { setActiveTab('cargo-manifest-report'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'cargo-manifest-report' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <FileText className="h-4 w-4 text-amber-500" />
                      <span>Cargo Manifest</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Group 2: Picker Space */}
            {showPickerSpace && (
              <div className="relative nav-dropdown-container">
                <button 
                  onClick={() => setActiveNavDropdown(prev => prev === 'picker' ? null : 'picker')}
                  className={`flex items-center space-x-1.5 px-2.5 xl:px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                    activeTab === 'scanner'
                      ? 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>
                  <span className="whitespace-nowrap">Picker Space</span>
                  <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${activeNavDropdown === 'picker' ? 'rotate-180' : ''}`} />
                </button>
                <div className={`absolute left-0 top-full pt-1 min-w-[200px] z-[100] transition-all duration-200 ${activeNavDropdown === 'picker' ? 'opacity-100 visible translate-y-0' : 'opacity-0 invisible -translate-y-2 pointer-events-none'}`}>
                  <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl shadow-slate-200/50 dark:shadow-black/60 rounded-xl p-1.5">
                    <button
                      onClick={() => { setActiveTab('scanner'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'scanner' ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Scan className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>Loading Scanner</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Group 3: Driver Space */}
            {showDriverSpace && (
              <div className="relative nav-dropdown-container">
                <button 
                  onClick={() => setActiveNavDropdown(prev => prev === 'driver' ? null : 'driver')}
                  className={`flex items-center space-x-1.5 px-2.5 xl:px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                    ['driver', 'epod', 'driver-app', 'driver-mobile', 'inspections', 'fuel'].includes(activeTab)
                      ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
                  <span className="whitespace-nowrap">Driver Space</span>
                  <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${activeNavDropdown === 'driver' ? 'rotate-180' : ''}`} />
                </button>
                <div className={`absolute left-0 top-full pt-1 min-w-[220px] z-[100] transition-all duration-200 ${activeNavDropdown === 'driver' ? 'opacity-100 visible translate-y-0' : 'opacity-0 invisible -translate-y-2 pointer-events-none'}`}>
                  <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl shadow-slate-200/50 dark:shadow-black/60 rounded-xl p-1.5 space-y-0.5">
                    <button
                      onClick={() => {
                        setShowDriverTruckModal(true);
                        setActiveNavDropdown(null);
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-extrabold rounded-lg flex items-center justify-between transition-all cursor-pointer bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/80 border border-blue-200/60 dark:border-blue-800"
                    >
                      <div className="flex items-center space-x-2.5">
                        <TruckIcon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                        <span>Change Assigned Truck</span>
                      </div>
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-200 dark:bg-blue-800 text-blue-900 dark:text-blue-200 truncate max-w-[75px]">
                        {driverAssignedTruck ? driverAssignedTruck.name?.split(' ')[0] : 'None'}
                      </span>
                    </button>

                    <button
                      onClick={() => { 
                        setActiveTab('driver'); 
                        setActiveNavDropdown(null); 
                        try { window.history.replaceState(null, '', '/logistics/driver'); } catch(e) {}
                      }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'driver' || activeTab === 'epod' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <TruckIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Driver Mobile App</span>
                    </button>
                    <button
                      onClick={() => { setActiveTab('scanner'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'scanner' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Scan className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>Loading Scanner</span>
                    </button>
                    <button
                      onClick={() => { setActiveTab('inspections'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'inspections' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Shield className="h-4 w-4 text-blue-500" />
                      <span>Vehicle Inspections</span>
                    </button>
                    <button
                      onClick={() => { setActiveTab('fuel'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'fuel' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Activity className="h-4 w-4 text-rose-500" />
                      <span>Fuel Tracker</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Group 4: Admin Space */}
            {showAdminSpace && (
              <div className="relative nav-dropdown-container">
                <button 
                  onClick={() => setActiveNavDropdown(prev => prev === 'admin' ? null : 'admin')}
                  className={`flex items-center space-x-1.5 px-2.5 xl:px-3 py-1.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                    ['enterprise-hub', 'stores', 'trucks', 'gps', 'users', 'system-vars', 'architecture', 'tracking-portal'].includes(activeTab)
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-600 dark:bg-slate-400 shrink-0"></span>
                  <span className="whitespace-nowrap">Admin Space</span>
                  <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${activeNavDropdown === 'admin' ? 'rotate-180' : ''}`} />
                </button>
                <div className={`absolute left-0 top-full pt-1 min-w-[200px] z-[100] transition-all duration-200 ${activeNavDropdown === 'admin' ? 'opacity-100 visible translate-y-0' : 'opacity-0 invisible -translate-y-2 pointer-events-none'}`}>
                  <div className="flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl shadow-slate-200/50 dark:shadow-black/60 rounded-xl p-1.5">
                    <button
                      onClick={() => { setActiveTab('enterprise-hub'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'enterprise-hub' ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Sparkles className="h-4 w-4 text-purple-500" />
                      <span>Enterprise Hub</span>
                    </button>
                    <button
                      onClick={() => { setActiveTab('stores'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        ['stores', 'trucks', 'gps', 'users', 'system-vars', 'architecture'].includes(activeTab) ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Settings className="h-4 w-4" />
                      <span>System Config</span>
                    </button>
                    <button
                      onClick={() => { setActiveTab('system-vars'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center space-x-2.5 transition-all cursor-pointer ${
                        activeTab === 'system-vars' ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Key className="h-4 w-4 text-blue-500" />
                      <span>System Variables</span>
                    </button>

                    <div className="my-1 border-t border-slate-100 dark:border-slate-800"></div>

                    {/* Customer Delivery Tracking Portal Quick Launch */}
                    <button
                      onClick={() => { setActiveTab('tracking-portal'); setActiveNavDropdown(null); }}
                      className={`w-full text-left px-3 py-2 text-xs font-bold rounded-lg flex items-center justify-between transition-all cursor-pointer ${
                        activeTab === 'tracking-portal' ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-400' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <div className="flex items-center space-x-2.5">
                        <Package className="h-4 w-4 text-sky-500" />
                        <span>Customer Delivery Portal</span>
                      </div>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-900/60 text-sky-700 dark:text-sky-300 font-bold uppercase tracking-wider">Preview</span>
                    </button>

                    <a
                      href="/track"
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setActiveNavDropdown(null)}
                      className="w-full text-left px-3 py-1.5 text-[11px] font-semibold text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 flex items-center justify-between transition-all rounded-lg"
                      title="Open Customer Delivery Tracking Portal in a new window"
                    >
                      <span className="pl-6.5 text-[10.5px]">Open in New Window</span>
                      <ExternalLink className="h-3 w-3 opacity-60" />
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Quick Stats & Logged-In User Profile context */}
          <div className="flex items-center justify-end gap-2 sm:gap-3 shrink-0">
            <div className="hidden md:flex items-center space-x-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200/85 dark:border-slate-700 px-2.5 py-1 rounded-lg text-xs font-mono text-slate-600 dark:text-slate-300">
              <Store className="h-3.5 w-3.5 text-slate-400" />
              <span>{branches.length} Regs &bull; {trucks.length} Vehs</span>
            </div>

            {/* Authenticated User Badge & Logout Switcher */}
            <div className="relative flex items-center">
              <button 
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="flex items-center space-x-1 sm:space-x-2 hover:bg-slate-50 dark:hover:bg-slate-800 p-1 sm:p-1.5 rounded-2xl transition-all cursor-pointer select-none text-left"
                id="user-menu-trigger"
              >
                <div className="hidden sm:flex flex-col text-right font-sans">
                  <span className="text-xs font-black leading-none text-slate-800 dark:text-slate-100">{currentUser.name}</span>
                  <span className="text-[9px] font-mono text-slate-500 dark:text-slate-400 leading-none mt-1 uppercase font-bold tracking-wider">
                    {currentUser.role}
                  </span>
                </div>
                <div className="sm:hidden flex flex-col text-right pr-1 font-sans">
                  <span className="text-[10px] font-bold leading-none text-slate-800 dark:text-slate-100 truncate max-w-[80px]">{currentUser.name?.split(' ')[0]}</span>
                  <span className="text-[8px] font-mono text-slate-400 leading-none mt-0.5 uppercase tracking-wider">
                    {currentUser.role}
                  </span>
                </div>
                {renderUserAvatarHelper(currentUser.avatarUrl, currentUser.name, "h-7 w-7 sm:h-8 sm:w-8")}
              </button>

              {/* User Dropdown Menu */}
              {isUserMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 w-80 bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-100 dark:border-slate-800 p-4 z-50 animate-fade-in text-left">
                    <div className="bg-slate-50/70 dark:bg-slate-850 border border-slate-100 dark:border-slate-800 rounded-2xl p-4 flex flex-col items-center justify-center text-center mb-3">
                      <div className="relative group mb-3">
                        <div className="h-20 w-20 rounded-full overflow-hidden border-2 border-white dark:border-slate-700 shadow-md bg-white dark:bg-slate-800 flex items-center justify-center">
                          {renderUserAvatarHelper(currentUser.avatarUrl, currentUser.name, "h-full w-full")}
                        </div>
                        <button 
                          onClick={() => {
                            setIsUserMenuOpen(false);
                            setProfileActiveTab('photo');
                            setShowProfileModal(true);
                          }}
                          className="absolute bottom-0 right-0 bg-blue-600 hover:bg-blue-700 text-white p-1.5 rounded-full shadow-lg transition-all cursor-pointer"
                          title="Update Profile Photo"
                        >
                          <Camera className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <h4 className="text-xs sm:text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug">
                        {currentUser.name} &bull; {currentUser.role}
                      </h4>
                      <p className="text-[10px] sm:text-xs text-slate-500 dark:text-slate-400 truncate max-w-full font-medium mt-0.5">
                        {currentUser.email}
                      </p>
                    </div>

                    {/* Theme Quick Switcher in User Menu */}
                    <div className="mb-2.5 p-2 bg-slate-50 dark:bg-slate-850 rounded-2xl border border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between px-1 mb-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 font-mono flex items-center gap-1">
                          <Palette className="h-3 w-3 text-blue-500" />
                          <span>Theme Mode</span>
                        </span>
                        <span className="text-[9px] font-mono text-blue-600 dark:text-blue-400 font-bold capitalize bg-blue-50 dark:bg-blue-950/80 px-1.5 py-0.5 rounded border border-blue-200/60 dark:border-blue-800">
                          {themeMode}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setThemeMode('light')}
                          className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                            themeMode === 'light'
                              ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                          title="Light Mode"
                        >
                          <Sun className="h-3.5 w-3.5" />
                          <span>Light</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setThemeMode('dark')}
                          className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                            themeMode === 'dark'
                              ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                          title="Dark Mode"
                        >
                          <Moon className="h-3.5 w-3.5" />
                          <span>Dark</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setThemeMode('system')}
                          className={`flex items-center justify-center space-x-1 py-1.5 px-1.5 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer ${
                            themeMode === 'system'
                              ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                          title="System Sync"
                        >
                          <Monitor className="h-3.5 w-3.5" />
                          <span>System</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      <button
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setProfileActiveTab('appearance');
                          setShowProfileModal(true);
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                      >
                        <Palette className="h-4 w-4 text-blue-500" />
                        <span>Appearance & Theme</span>
                      </button>

                      <button
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setProfileActiveTab('info');
                          setShowProfileModal(true);
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                      >
                        <Sliders className="h-4 w-4 text-slate-400" />
                        <span>Customize profile details</span>
                      </button>

                      <button
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setProfileActiveTab('photo');
                          setShowProfileModal(true);
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                      >
                        <Camera className="h-4 w-4 text-slate-400" />
                        <span>Customize photo / avatar</span>
                      </button>

                      <button
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          setProfileActiveTab('password');
                          setShowProfileModal(true);
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl transition-all font-bold text-left cursor-pointer"
                      >
                        <Key className="h-4 w-4 text-slate-400" />
                        <span>Passwords and autofill</span>
                      </button>

                      <div className="border-t border-slate-100 dark:border-slate-800 my-2" />

                      <div className="px-3 py-1 flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                        <span>Sync engine status</span>
                        <span className="flex items-center space-x-1 text-green-600 dark:text-green-400 font-bold">
                          <span className="h-1.5 w-1.5 rounded-full bg-green-500 animate-pulse" />
                          <span>Sync is on</span>
                        </span>
                      </div>

                      <button
                        onClick={() => {
                          setIsUserMenuOpen(false);
                          handleLogout();
                        }}
                        className="w-full flex items-center space-x-3 px-3 py-2.5 text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-all font-black text-left cursor-pointer"
                      >
                        <LogOut className="h-4 w-4 text-rose-400" />
                        <span>Logoff</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Righthand Navigation Dropdown on Mobile */}
            <div className="relative lg:hidden">
              <button
                onClick={() => setIsMobileNavOpen(!isMobileNavOpen)}
                className="p-2 text-slate-600 hover:bg-slate-100 active:bg-slate-200 rounded-xl transition-all cursor-pointer flex items-center justify-center border border-slate-200/80 bg-white"
                id="mobile-nav-trigger"
                aria-label="Toggle Navigation Menu"
              >
                {isMobileNavOpen ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
              </button>

              {isMobileNavOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsMobileNavOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 w-64 bg-white rounded-2xl shadow-xl border border-slate-100 p-3.5 z-50 animate-fade-in text-left">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-2 px-1 font-sans">Navigation Menu</p>
                    
                    <div className="space-y-1">
                      {showDispatcherSpace && (
                        <>
                          <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans mt-3 mb-1 px-2 border-b border-slate-100 pb-1">Dispatcher Space</div>
                          <button
                            onClick={() => {
                              setActiveTab('telematics');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'telematics' || activeTab === 'dashboard'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <MapIcon className="h-4 w-4 text-blue-400" />
                            <span>Map</span>
                          </button>

                          {showAdminSpace && (
                            <button
                              onClick={() => {
                                setActiveTab('live-dashboard');
                                setIsMobileNavOpen(false);
                              }}
                              className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                                activeTab === 'live-dashboard'
                                  ? 'bg-blue-800 text-white shadow-sm'
                                  : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <Activity className="h-4 w-4 text-[#FF5A1F] animate-pulse" />
                              <span>Live Monitor</span>
                            </button>
                          )}

                          <button
                            onClick={() => {
                              setActiveTab('queue');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center justify-between transition-all cursor-pointer ${
                              activeTab === 'queue'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center space-x-2.5">
                              <ClipboardList className="h-4 w-4" />
                              <span>Freight Board</span>
                            </div>
                            {deliveries.length > 0 && (
                              <span className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-full ${activeTab === 'queue' ? 'bg-white text-blue-900 font-mono' : 'bg-slate-100 text-slate-600 font-mono'}`}>
                                {deliveries.length}
                              </span>
                            )}
                          </button>

                          {!isNavUser && (
                            <button
                              onClick={() => {
                                setActiveTab('document-import');
                                setIsMobileNavOpen(false);
                              }}
                              className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                                activeTab === 'document-import'
                                  ? 'bg-blue-800 text-white shadow-sm'
                                  : 'text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <FileDown className="h-4 w-4 text-indigo-500" />
                              <span>Doc Import</span>
                            </button>
                          )}

                          <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans mt-3 mb-1 px-2 border-b border-slate-100 pb-1">Reports</div>
                          <button
                            onClick={() => {
                              setActiveTab('cargo-manifest-report');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'cargo-manifest-report'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <FileText className="h-4 w-4 text-amber-500" />
                            <span>Cargo Manifest</span>
                          </button>
                        </>
                      )}

                      {showPickerSpace && (
                        <>
                          <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans mt-3 mb-1 px-2 border-b border-slate-100 pb-1">Picker Space</div>
                          <button
                            onClick={() => {
                              setActiveTab('scanner');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'scanner'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Scan className="h-4 w-4 text-amber-600" />
                            <span>Loading Scanner</span>
                          </button>
                        </>
                      )}

                      {showDriverSpace && (
                        <>
                          <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans mt-3 mb-1 px-2 border-b border-slate-100 pb-1">Driver Space</div>
                          
                          <button
                            onClick={() => {
                              setShowDriverTruckModal(true);
                              setIsMobileNavOpen(false);
                            }}
                            className="w-full py-2 px-3 text-xs font-extrabold rounded-xl flex items-center justify-between transition-all cursor-pointer bg-blue-50 text-blue-800 hover:bg-blue-100 mb-1 border border-blue-200/60"
                          >
                            <div className="flex items-center space-x-2.5">
                              <TruckIcon className="h-4 w-4 text-blue-600" />
                              <span>Change Assigned Truck</span>
                            </div>
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-blue-200 text-blue-900 truncate max-w-[85px]">
                              {driverAssignedTruck ? driverAssignedTruck.name?.split(' ')[0] : 'None'}
                            </span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('driver');
                              setIsMobileNavOpen(false);
                              try { window.history.replaceState(null, '', '/logistics/driver'); } catch(e) {}
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'driver' || activeTab === 'epod'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <TruckIcon className="h-4 w-4 text-emerald-600" />
                            <span>Driver App (5-Screen Flow)</span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('scanner');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'scanner'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Scan className="h-4 w-4 text-amber-600" />
                            <span>Loading Scanner</span>
                          </button>
                          
                          <button
                            onClick={() => {
                              setActiveTab('inspections');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'inspections'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Shield className="h-4 w-4 text-blue-500" />
                            <span>Vehicle Inspections</span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('fuel');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'fuel'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Activity className="h-4 w-4 text-rose-500" />
                            <span>Fuel Tracker</span>
                          </button>
                        </>
                      )}

                      {showAdminSpace && (
                        <>
                          <div className="text-[9px] font-black tracking-wider uppercase text-slate-400 font-sans mt-3 mb-1 px-2 border-b border-slate-100 pb-1">Admin Space</div>
                          <button
                            onClick={() => {
                              setActiveTab('enterprise-hub');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'enterprise-hub'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Sparkles className="h-4 w-4 text-purple-500 animate-pulse" />
                            <span>Enterprise Hub</span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('stores');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              ['stores', 'trucks', 'gps', 'users', 'system-vars', 'architecture'].includes(activeTab)
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Settings className="h-4 w-4" />
                            <span>System Config</span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('system-vars');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer ${
                              activeTab === 'system-vars'
                                ? 'bg-blue-800 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <Key className="h-4 w-4 text-blue-500" />
                            <span>System Variables</span>
                          </button>

                          <button
                            onClick={() => {
                              setActiveTab('tracking-portal');
                              setIsMobileNavOpen(false);
                            }}
                            className={`w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center justify-between transition-all cursor-pointer ${
                              activeTab === 'tracking-portal'
                                ? 'bg-sky-700 text-white shadow-sm'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center space-x-2.5">
                              <Package className="h-4 w-4 text-sky-500" />
                              <span>Customer Delivery Portal</span>
                            </div>
                            <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold uppercase">Live</span>
                          </button>
                        </>
                      )}

                      <div className="pt-2 mt-2 border-t border-slate-100">
                        <button
                          id="mobile-nav-logoff-btn"
                          onClick={() => {
                            setIsMobileNavOpen(false);
                            handleLogout();
                          }}
                          className="w-full py-2 px-3 text-xs font-bold rounded-xl flex items-center space-x-2.5 transition-all cursor-pointer text-rose-600 hover:bg-rose-50"
                        >
                          <LogOut className="h-4 w-4 text-rose-500" />
                          <span>Log Off</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

          </div>
        </div>
      </header>
      )}

      {/* Main Core Body */}
      <main className={`flex-1 w-full mx-auto flex flex-col overflow-x-hidden ${
        ['epod', 'driver', 'driver-app', 'driver-mobile', 'telematics', 'dashboard'].includes(activeTab) 
          ? 'p-0 max-w-full min-h-screen' 
          : 'max-w-[1920px] px-4 sm:px-6 lg:px-8 xl:px-10 py-6 space-y-6'
      }`} id="prospaces-body">

        {/* Secondary Sub-navigation for Fleet Setup (Admin only) */}
        {isNavAdmin && ['stores', 'trucks', 'gps', 'users', 'system-vars', 'architecture'].includes(activeTab) && (
          <div className="bg-slate-100 dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800 p-1 rounded-xl flex flex-nowrap overflow-x-auto gap-1 shadow-inner w-full scrollbar-none select-none animate-fade-in" id="prospaces-subnav" style={{ WebkitOverflowScrolling: 'touch' }}>
            <button
              onClick={() => setActiveTab('stores')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'stores'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <Store className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Stores</span>
            </button>
            <button
              onClick={() => setActiveTab('trucks')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'trucks'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <TruckIcon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Trucks</span>
            </button>
            <button
              onClick={() => setActiveTab('telematics')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'telematics' || activeTab === 'dashboard'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Map</span>
            </button>
            <button
              onClick={() => setActiveTab('gps')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'gps'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <Compass className="h-3.5 w-3.5 text-amber-500 animate-pulse" />
              <span>Hardware GPS Setup</span>
            </button>
            <button
              onClick={() => setActiveTab('users')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <Users className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Users</span>
            </button>
            <button
              onClick={() => setActiveTab('system-vars')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'system-vars'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <Key className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>System Variables</span>
            </button>
            <button
              onClick={() => setActiveTab('architecture')}
              className={`flex-1 py-1.5 px-3.5 text-[11px] font-bold rounded-lg flex items-center justify-center space-x-1.5 transition-all shrink-0 whitespace-nowrap ${
                activeTab === 'architecture'
                  ? 'bg-white dark:bg-slate-800 text-blue-800 dark:text-blue-400 shadow-xs border border-slate-200/40 dark:border-slate-700'
                  : 'text-gray-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50 hover:text-gray-800 dark:hover:text-slate-200'
              }`}
            >
              <Layers3 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Overall Architecture</span>
            </button>
          </div>
        )}
        {/* Dynamic content area depending on tabs */}
        <div className="flex-1 transition-all duration-300" id="current-tab-view">
          <Suspense fallback={viewFallback}>
            {(activeTab === 'telematics' || activeTab === 'dashboard') && (
              <TelematicsDashboard trucks={trucks} branches={branches} />
            )}
            {isNavAdmin && activeTab === 'live-dashboard' && (
              <LiveDashboard 
                deliveries={deliveries} 
                trucks={trucks} 
                branches={branches}
                users={users}
              />
            )}
            {((isNavAdmin && ['enterprise-hub', 'safety', 'compliance', 'maintenance', 'routes'].includes(activeTab)) ||
              ((isNavAdmin || isNavDispatcher || isNavDriver) && ['inspections', 'fuel'].includes(activeTab))) && (
              <EnterpriseHub 
                deliveries={deliveries}
                branches={branches}
                trucks={trucks}
                users={users}
                currentUser={currentUser}
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery}
                defaultView={
                  activeTab === 'epod' ? 'pod' :
                  activeTab === 'inspections' ? 'inspections' :
                  activeTab === 'fuel' ? 'fuel' :
                  activeTab === 'enterprise-hub' ? 'customers' :
                  activeTab
                }
              />
            )}
            
            {['epod', 'driver', 'driver-app', 'driver-mobile'].includes(activeTab) && (
              <DriverMobileApp 
                deliveries={deliveries}
                trucks={trucks}
                branches={branches}
                users={users}
                currentUser={currentUser}
                currentTenant={currentTenant}
                selectedTruckId={driverAssignedTruck?.id || (currentUser ? localStorage.getItem(`prospaces_driver_selected_truck_${currentUser.id}`) : null)}
                onSelectTruck={handleConfirmTruckAssignment}
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery}
                onBackToPortal={() => setActiveTab('dashboard')}
              />
            )}
            {activeTab === 'scanner' && (
              <ScanStation 
                deliveries={deliveries} 
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery} 
                onDeleteDelivery={handleDeleteDelivery}
                trucks={trucks} 
                branches={branches}
                users={users}
              />
            )}
            {activeTab === 'queue' && (
              <DeliveryQueue 
                deliveries={deliveries} 
                trucks={trucks}
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery}
                onDeleteDelivery={handleDeleteDelivery}
                branches={branches}
                users={users}
                currentUser={currentUser}
                currentTenant={currentTenant}
                manualFullTrucks={manualFullTrucks}
                onUpdateManualFullTrucks={handleUpdateManualFullTrucks}
              />
            )}
            {isNavAdmin && activeTab === 'stores' && (
              <StoresSetup 
                branches={branches}
                onAddBranch={handleAddBranch}
                onUpdateBranch={handleUpdateBranch}
                onDeleteBranch={handleDeleteBranch}
                truckCountByBranch={branches.reduce((acc, b) => {
                  acc[b.id] = trucks.filter(t => isTruckAssignedToBranch(t, b)).length;
                  return acc;
                }, {} as Record<string, number>)}
                readOnly={false}
              />
            )}
            {isNavAdmin && activeTab === 'trucks' && (
              <FleetSetup 
                trucks={trucks} 
                branches={branches}
                users={users}
                onAddTruck={handleAddTruck} 
                onUpdateTruck={handleUpdateTruck} 
                onDeleteTruck={handleDeleteTruck} 
                readOnly={false}
              />
            )}
            {isNavAdmin && activeTab === 'gps' && (
              <GpsSetup 
                trucks={trucks}
                branches={branches}
                onUpdateTruck={handleUpdateTruck}
                onRefreshData={() => setLoadTrigger(prev => prev + 1)}
                onSelectTab={setActiveTab}
              />
            )}
            {isNavAdmin && activeTab === 'users' && (
              <UsersSetup 
                users={users}
                branches={branches}
                onAddUser={handleAddUser}
                onUpdateUser={handleUpdateUser}
                onDeleteUser={handleDeleteUser}
                readOnly={false}
              />
            )}
            {isNavAdmin && activeTab === 'system-vars' && (
              <div className="space-y-4">
                <EnvironmentSettingsPanel
                  scope={
                    (currentUser?.role === 'SUPER_ADMIN' || userHasRole(currentUser, 'SUPER_ADMIN'))
                      ? 'system'
                      : 'tenant'
                  }
                  organizationId={currentTenant?.id}
                />
              </div>
            )}
            {activeTab === 'cargo-manifest-report' && (
              <CargoManifestReport 
                deliveries={deliveries}
                trucks={trucks}
                branches={branches}
                users={users}
                currentUser={currentUser}
                onUpdateDelivery={handleAddOrUpdateDelivery}
                onSelectTab={setActiveTab}
              />
            )}
            {activeTab === 'document-import' && (
              <ArchitectureView 
                branches={branches}
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery}
                supabaseStatus={supabaseStatus}
                syncStatus={syncStatus}
                lastSyncTime={lastSyncTime}
                onRefreshStatus={checkSupabaseStatus}
                onRunRestDiagnostic={runSupabaseRestDiagnostic}
                defaultSegment="mapping-ui"
                allowedSegments={['mapping-ui', 'local-folder']}
              />
            )}
            {isNavAdmin && activeTab === 'architecture' && (
              <ArchitectureView 
                branches={branches}
                onAddOrUpdateDelivery={handleAddOrUpdateDelivery}
                supabaseStatus={supabaseStatus}
                syncStatus={syncStatus}
                lastSyncTime={lastSyncTime}
                onRefreshStatus={checkSupabaseStatus}
                onRunRestDiagnostic={runSupabaseRestDiagnostic}
                defaultSegment="blueprint"
                allowedSegments={['blueprint', 'supabase-db']}
              />
            )}
            {isNavAdmin && activeTab === 'tracking-portal' && (
              <div className="w-full bg-slate-900 min-h-screen">
                <CustomerTrackingPortal isEmbedded={true} />
              </div>
            )}
            {activeTab === 'landing-preview' && (
              <div className="bg-white border border-slate-200/60 rounded-2xl shadow-xs overflow-hidden">
                <LandingPage 
                  onStartTrial={() => setActiveTab('dashboard')} 
                  onBookDemo={() => setActiveTab('dashboard')} 
                  onLoginClick={() => setActiveTab('dashboard')} 
                  isEmbedPreview={true}
                />
              </div>
            )}
          </Suspense>
        </div>

      </main>

      {/* Corporate Footer - Hidden on Driver Mobile App for native experience */}
      {!['epod', 'driver', 'driver-app', 'driver-mobile'].includes(activeTab) && (
        <footer className="bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 py-6 border-t border-slate-200 dark:border-slate-800 text-center text-xs mt-12" id="prospaces-footer">
          <div className="max-w-[1920px] mx-auto px-4 space-y-2">
            <p className="font-medium text-slate-800 dark:text-slate-300">{currentTenant.name} &bull; ProSpaces Logistics</p>
            <div className="flex items-center justify-center space-x-4 pt-1 text-[10px] text-slate-500">
              <span className="flex items-center">
                <Shield className="h-3 w-3 mr-1 text-slate-400 dark:text-slate-600" />
                Authenticated Session Secure ({currentUser.role}: {currentUser.email})
              </span>
              <span>&bull;</span>
              <span>Cloud Fleet Sync Active</span>
            </div>
          </div>
        </footer>
      )}

      {showChangePasswordModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in" id="change-password-modal">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100 text-slate-800 animate-fade-in">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <div className="flex items-center space-x-2">
                <Key className="h-5 w-5 text-blue-600" />
                <h3 className="text-base font-bold font-sans text-slate-900">Change Account Password</h3>
              </div>
              <button
                onClick={() => setShowChangePasswordModal(false)}
                className="text-slate-400 hover:text-slate-600 rounded-lg p-1 hover:bg-slate-50 transition-all text-xs"
              >
                ✕
              </button>
            </div>

            {changePasswordError && (
              <div className="mb-4 bg-rose-50 border border-rose-100 rounded-xl p-3 text-xs text-rose-800 flex items-start space-x-2">
                <span className="text-rose-500 font-bold shrink-0">⚠️</span>
                <span>{changePasswordError}</span>
              </div>
            )}

            {changePasswordSuccess && (
              <div className="mb-4 bg-emerald-50 border border-emerald-100 rounded-xl p-3 text-xs text-emerald-800 flex items-start space-x-2">
                <span className="text-emerald-500 font-bold shrink-0">✅</span>
                <span>{changePasswordSuccess}</span>
              </div>
            )}

            <form onSubmit={handleChangePasswordSubmit} className="space-y-4">
              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-semibold text-slate-700">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  placeholder="Enter current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 transition-all"
                />
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-semibold text-slate-700">
                  New Password
                </label>
                <input
                  type="password"
                  required
                  placeholder="At least 6 characters, no simple passwords"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 transition-all"
                />
              </div>

              <div className="space-y-1.5 text-left">
                <label className="block text-xs font-semibold text-slate-700">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  placeholder="Repeat your new password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 transition-all"
                />
              </div>

              <div className="flex items-center justify-end space-x-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowChangePasswordModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 border border-slate-200 rounded-xl transition-all"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={changePasswordLoading}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-all disabled:opacity-50"
                >
                  {changePasswordLoading ? 'Saving...' : 'Change Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showProfileModal && currentUser && (
        <Suspense fallback={null}>
          <UserProfileModal
            currentUser={currentUser}
            branches={branches}
            initialTab={profileActiveTab}
            onClose={() => setShowProfileModal(false)}
            onUpdateProfile={handleUpdateProfile}
          />
        </Suspense>
      )}



      {/* Driver Truck Select Modal */}
      {showDriverTruckModal && currentUser && (
        <Suspense fallback={null}>
          <DriverTruckSelectModal
            isOpen={showDriverTruckModal}
            onClose={() => setShowDriverTruckModal(false)}
            currentUser={currentUser}
            trucks={trucks}
            branches={branches}
            currentTenant={currentTenant}
            onConfirmTruckAssignment={handleConfirmTruckAssignment}
          />
        </Suspense>
      )}

      {diagnosticsModal && diagnosticsModal.show && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-fade-in" id="diagnostics-modal">
          <div className="bg-slate-900 text-slate-100 rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-800/80 animate-fade-in text-left">
            <div className="flex items-center justify-between border-b border-slate-800/60 pb-4 mb-4">
              <div className="flex items-center space-x-2.5">
                <Shield className="h-5 w-5 text-blue-400" />
                <h3 className="text-base font-bold font-sans text-slate-100">{diagnosticsModal.title}</h3>
              </div>
              <button
                onClick={() => setDiagnosticsModal(null)}
                className="text-slate-400 hover:text-slate-200 rounded-lg p-1 hover:bg-slate-800/50 transition-all text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center space-x-3">
                <div className={`h-10 w-10 rounded-full flex items-center justify-center font-bold text-lg ${
                  diagnosticsModal.connected ? 'bg-emerald-950/50 text-emerald-400' : 'bg-rose-950/50 text-rose-400'
                }`}>
                  {diagnosticsModal.connected ? '✓' : '✗'}
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-200">Database Connection Status</h4>
                  <p className="text-xs text-slate-400">
                    {diagnosticsModal.connected ? 'CONNECTED & ACTIVE' : 'OFFLINE / UNCONFIGURED'}
                  </p>
                </div>
              </div>

              <div className="space-y-2 bg-slate-950 p-4 rounded-2xl border border-slate-800/60 font-mono text-xs">
                <div>
                  <span className="text-slate-500">Endpoint URL:</span>
                  <p className="text-slate-300 break-all mt-0.5">{diagnosticsModal.url || 'None'}</p>
                </div>
                <div className="border-t border-slate-900 my-2 pt-2">
                  <span className="text-slate-500">Role Authority:</span>
                  <p className="text-slate-300 mt-0.5">
                    {diagnosticsModal.isServiceRoleKeyAnon 
                      ? "⚠️ Under Limited / Anon Role Key (Non-Admin)" 
                      : "✅ Service Role Key Configured (Admin Mode)"}
                  </p>
                </div>
                {diagnosticsModal.error && (
                  <div className="border-t border-slate-900 my-2 pt-2">
                    <span className="text-rose-400">Error Details:</span>
                    <p className="text-rose-300 break-words mt-0.5 whitespace-pre-wrap">{diagnosticsModal.error}</p>
                  </div>
                )}
              </div>

              {!diagnosticsModal.connected && (
                <div className="bg-amber-950/20 border border-amber-500/20 rounded-2xl p-3.5 text-xs text-amber-300 leading-relaxed flex items-start space-x-2.5">
                  <span className="text-amber-500 font-bold shrink-0">⚠️</span>
                  <span>
                    Action Required: Click the "Offline / Local Database Sync Mode" status button in the header to set up valid live Supabase credentials!
                  </span>
                </div>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setDiagnosticsModal(null)}
                  className="px-5 py-2 text-xs font-bold text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all cursor-pointer"
                >
                  Close Diagnostic View
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

