import { useState, useEffect, useRef, useCallback } from 'react';
import { VehicleRecord, TelematicsApiResponse, TelematicsFleetSummary } from '../types/telematics';
import { getServerHeaders } from '../../../utils/server-headers';

export interface UseTelematicsOptions {
  pollingIntervalMs?: number;
  autoStart?: boolean;
  statusFilter?: 'ALL' | 'MOVING' | 'IDLE' | 'STOPPED';
  searchQuery?: string;
  tenantId?: string;
  onVehicleUpdate?: (vehicles: VehicleRecord[]) => void;
}

export interface UseTelematicsReturn {
  vehicles: VehicleRecord[];
  selectedVehicle: VehicleRecord | null;
  selectedVehicleId: string | null;
  summary: TelematicsFleetSummary;
  isLoading: boolean;
  isStreaming: boolean;
  fleetCompleteConnected: boolean;
  warning: string | null;
  lastUpdated: Date | null;
  error: string | null;
  pollingIntervalMs: number;
  setSelectedVehicleId: (id: string | null) => void;
  setPollingIntervalMs: (ms: number) => void;
  setIsStreaming: (streaming: boolean) => void;
  refreshTelematics: () => Promise<void>;
}

export function useTelematics({
  pollingIntervalMs = 5000,
  autoStart = true,
  statusFilter = 'ALL',
  searchQuery = '',
  tenantId,
  onVehicleUpdate
}: UseTelematicsOptions = {}): UseTelematicsReturn {
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isStreaming, setIsStreaming] = useState<boolean>(autoStart);
  const [intervalMs, setIntervalMs] = useState<number>(pollingIntervalMs);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fleetCompleteConnected, setFleetCompleteConnected] = useState<boolean>(false);
  const [warning, setWarning] = useState<string | null>(null);
  
  const [summary, setSummary] = useState<TelematicsFleetSummary>({
    totalVehicles: 0,
    movingCount: 0,
    idleCount: 0,
    stoppedCount: 0,
    averageSpeed: 0,
    averageFuelLevel: 0,
    totalActiveDeliveries: 0,
  });

  const vehiclesRef = useRef<VehicleRecord[]>([]);
  vehiclesRef.current = vehicles;
  const onVehicleUpdateRef = useRef(onVehicleUpdate);
  onVehicleUpdateRef.current = onVehicleUpdate;

  // Fetch telemetry from internal REST endpoint
  const fetchTelematics = useCallback(async () => {
    try {
      let resolvedTenantId = tenantId;
      if (!resolvedTenantId && typeof window !== 'undefined') {
        try {
          const stored = localStorage.getItem('prospaces_active_tenant');
          if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed?.id) resolvedTenantId = parsed.id;
          }
        } catch (_) {}
      }
      resolvedTenantId = resolvedTenantId || 'rona_atlantic';

      const params = new URLSearchParams();
      params.set('tenantId', resolvedTenantId);
      // Fetch the complete live fleet every poll. Filtering locally prevents the
      // API's status vocabulary from hiding valid Fleet Complete records.
      params.set('_ts', String(Date.now()));
      const queryStr = `?${params.toString()}`;
      const serverHeaders = await getServerHeaders().catch(() => ({}));
      const response = await fetch(`/api/v1/telematics/vehicles${queryStr}`, {
        headers: { ...serverHeaders, 'Accept': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store'
      });

      if (!response.ok) {
        throw new Error(`Telematics API returned status ${response.status}`);
      }

      const data: any = await response.json();
      const connected =
        typeof data.fleetCompleteConnected === 'boolean'
          ? data.fleetCompleteConnected
          : data.source === 'fleet_complete';
      setFleetCompleteConnected(connected);
      setWarning(typeof data.warning === 'string' && data.warning.trim() ? data.warning.trim() : null);
      const responseVehicles = Array.isArray(data.vehicles)
        ? data.vehicles
        : (Array.isArray(data.data) ? data.data : []);
      if (data.success !== false && responseVehicles.length > 0) {
        const normalizedVehicles: VehicleRecord[] = responseVehicles.map((v: any, index: number) => {
          const tel = v.telematics || v.telemetry || {};
          const lat = typeof tel.latitude === 'number' ? tel.latitude : (typeof tel.lat === 'number' ? tel.lat : 44.6488);
          const lng = typeof tel.longitude === 'number' ? tel.longitude : (typeof tel.lng === 'number' ? tel.lng : -63.5752);
          const speedCandidates = [tel.speedMph, tel.speed, tel.speedKph, tel.speedKmh, v.speed]
            .map((value) => typeof value === 'string' ? Number.parseFloat(value) : value)
            .filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0);
          // Some Fleet Complete payloads include a stale zero in speedMph and
          // the current value in speed/speedKph. Never let that zero mask motion.
          let speed = speedCandidates.length > 0 ? Math.max(...speedCandidates) : 0;
          const headingCandidate = tel.heading ?? v.heading;
          const heading = typeof headingCandidate === 'string' ? Number.parseFloat(headingCandidate) : (typeof headingCandidate === 'number' && Number.isFinite(headingCandidate) ? headingCandidate : 0);
          
          let ignitionStatus: 'ON' | 'IDLE' | 'OFF' = 'OFF';
          if (tel.ignitionOn === true || tel.ignitionStatus === 'ON') {
            ignitionStatus = 'ON';
          } else if (tel.ignitionStatus === 'IDLE') {
            ignitionStatus = 'IDLE';
          } else if (tel.ignitionOn === false || tel.ignitionStatus === 'OFF') {
            ignitionStatus = 'OFF';
          } else if (speed > 0) {
            ignitionStatus = 'ON';
          }

          let status: 'MOVING' | 'IDLE' | 'STOPPED' = 'STOPPED';
          let effectiveSpeed = speed;
          const upstreamStatus = String(v.status || v.motionStatus || '').toUpperCase();
          if (speed > 0 || upstreamStatus === 'MOVING' || upstreamStatus === 'DRIVING' || upstreamStatus === 'IN TRANSIT') {
            status = 'MOVING';
            effectiveSpeed = speed;
          } else if (ignitionStatus === 'IDLE' || upstreamStatus === 'IDLE' || upstreamStatus === 'IDLING') {
            status = 'IDLE';
            effectiveSpeed = 0;
          } else {
            // The GPS/ignition telemetry is authoritative. Do not promote a stale
            // upstream status to MOVING when the device reports no live motion.
            status = 'STOPPED';
            effectiveSpeed = 0;
          }
          speed = effectiveSpeed;

          const fuelLevel = typeof tel.fuelPercent === 'number' ? tel.fuelPercent : (typeof tel.fuelLevel === 'number' ? tel.fuelLevel : 75);

          let rawDriverName = 'Unassigned';
          if (typeof v.driver === 'string') {
            rawDriverName = v.driver;
          } else if (v.driver && typeof v.driver === 'object') {
            if (typeof v.driver.name === 'string') {
              rawDriverName = v.driver.name;
            } else if (typeof (v.driver as any).driver_name === 'string') {
              rawDriverName = (v.driver as any).driver_name;
            }
          } else if (typeof v.driverName === 'string') {
            rawDriverName = v.driverName;
          } else if (typeof v.activeRoute?.driverName === 'string') {
            rawDriverName = v.activeRoute.driverName;
          }

          const driverInfo = {
            id: typeof v.driver === 'object' && v.driver?.id ? String(v.driver.id) : `DRV-${index + 101}`,
            name: typeof rawDriverName === 'string' ? rawDriverName : 'Unassigned',
            phone: typeof v.driver === 'object' && typeof v.driver?.phone === 'string' ? v.driver.phone : undefined
          };

          const stopsList = Array.isArray(v.activeRoute?.stops) ? v.activeRoute.stops : [];
          const completedStopsCount = stopsList.filter((s: any) => s.status === 'COMPLETED').length;

          const activeRoute = v.activeRoute && (stopsList.length > 0 || v.activeRoute.routeId) ? {
            routeId: v.activeRoute.routeId || `RT-${v.vehicleId || index + 101}`,
            driverName: v.activeRoute.driverName || driverInfo?.name || 'Unassigned',
            driverId: v.activeRoute.driverId || driverInfo?.id,
            scheduledETA: v.activeRoute.scheduledETA || v.activeRoute.eta || undefined,
            eta: v.activeRoute.eta || v.activeRoute.scheduledETA || undefined,
            nextStop: v.activeRoute.nextStop || (stopsList.length > 0 ? stopsList[0].address : undefined),
            totalStops: stopsList.length,
            completedStops: completedStopsCount,
            remainingDistance: v.activeRoute.remainingDistance || undefined,
            remainingDuration: v.activeRoute.remainingDuration || undefined,
            stops: stopsList
          } : null;

          const telemetryObj = {
            latitude: lat,
            longitude: lng,
            lat,
            lng,
            speed,
            speedMph: speed,
            heading,
            ignitionOn: ignitionStatus === 'ON',
            ignitionStatus,
            fuelPercent: fuelLevel,
            fuelLevel,
            odometer: typeof tel.odometer === 'number' ? tel.odometer : 54200,
            batteryVoltage: tel.batteryVoltage || 13.8,
            coolantTemp: tel.coolantTemp || 88,
            lastUpdated: tel.lastUpdated || new Date().toISOString()
          };

          return {
            vehicleId: String(v.vehicleId || v.id || `TRK-${index + 101}`),
            truckName: v.truckName || v.name || `Unit #${v.vehicleId || index + 101}`,
            vin: v.vin || `1FTMF1E55MKD${51000 + index}`,
            licensePlate: v.licensePlate || `PR-${9020 + index}`,
            model: v.model || 'Freightliner Heavy Duty',
            capacityWeight: v.capacityWeight || 4500,
            status,
            driver: driverInfo,
            telematics: telemetryObj,
            telemetry: telemetryObj,
            activeRoute
          };
        });

        setVehicles(normalizedVehicles);
        
        const vList = normalizedVehicles;
        const moving = vList.filter(v => v.status === 'MOVING').length;
        const idle = vList.filter(v => v.status === 'IDLE').length;
        const stopped = vList.filter(v => v.status === 'STOPPED').length;
        const avgSpd = vList.length > 0 ? Math.round(vList.reduce((a, b) => a + (b.telematics.speedMph || b.telematics.speed || 0), 0) / vList.length) : 0;
        const avgFuel = vList.length > 0 ? Math.round(vList.reduce((a, b) => a + (b.telematics.fuelPercent || b.telematics.fuelLevel || 75), 0) / vList.length) : 75;

        if (data.summary) {
          // Recompute from the normalized records in the browser. Production can
          // receive a stale or differently shaped summary even when vehicles are live.
          setSummary({
            totalVehicles: vList.length,
            movingCount: moving,
            idleCount: idle,
            stoppedCount: stopped,
            averageSpeed: avgSpd,
            averageFuelLevel: avgFuel,
            totalActiveDeliveries: vList.reduce((a, b) => a + (b.activeRoute?.stops?.length || b.activeRoute?.totalStops || 0), 0)
          });
        } else {
          setSummary({
            totalVehicles: vList.length,
            movingCount: moving,
            idleCount: idle,
            stoppedCount: stopped,
            averageSpeed: avgSpd,
            averageFuelLevel: avgFuel,
            totalActiveDeliveries: vList.reduce((a, b) => a + (b.activeRoute?.stops?.length || b.activeRoute?.totalStops || 0), 0)
          });
        }

        setLastUpdated(new Date());
        setError(null);
        onVehicleUpdateRef.current?.(normalizedVehicles);
      } else if (responseVehicles.length === 0 && vehiclesRef.current.length > 0) {
        // Retain existing fleet state so screen never wipes blank during transient network blips
        setLastUpdated(new Date());
      } else {
        throw new Error(data.error || 'Fleet Complete returned no live vehicle telemetry');
      }
    } catch (err: any) {
      console.warn('[useTelematics] Fetch notice:', err.message);
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, searchQuery, tenantId]);

  // Initial fetch
  useEffect(() => {
    fetchTelematics();
  }, [fetchTelematics]);

  // Polling stream timer
  useEffect(() => {
    if (!isStreaming || intervalMs <= 0) return;

    const timer = setInterval(() => {
      fetchTelematics();
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isStreaming, intervalMs, fetchTelematics]);

  const selectedVehicle = vehicles.find(v => v.vehicleId === selectedVehicleId) || null;

  return {
    vehicles,
    selectedVehicle,
    selectedVehicleId,
    summary,
    isLoading,
    isStreaming,
    fleetCompleteConnected,
    warning,
    lastUpdated,
    error,
    pollingIntervalMs: intervalMs,
    setSelectedVehicleId,
    setPollingIntervalMs: setIntervalMs,
    setIsStreaming,
    refreshTelematics: fetchTelematics
  };
}
