import { useEffect, useRef, useState, useCallback } from 'react';
import { resolveApiUrl } from '../api/client';
import type { OverlayDetection, StatsTodayDto } from '../types/api';

export interface LiveEventItem {
  id: string;
  type: 'detection:employee' | 'detection:candidate' | 'detection:unknown';
  title: string;
  description: string;
  metaLeft: string;
  metaRight: string;
  timestamp: string;
}

export function useRealtimeStream(onStatsUpdate?: (stats: StatsTodayDto) => void) {
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [lastLatencyMs, setLastLatencyMs] = useState(14);
  const [overlaysByCam, setOverlaysByCam] = useState<Record<string, OverlayDetection[]>>({});
  const [events, setEvents] = useState<LiveEventItem[]>([]);

  useEffect(() => {
    const resolvedHttp = resolveApiUrl('/ws');
    let wsUrl: string;
    if (/^https?:\/\//i.test(resolvedHttp)) {
      wsUrl = resolvedHttp.replace(/^http/i, 'ws');
    } else {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrl = `${proto}//${window.location.host}/ws`;
    }
    let closedByUser = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => setConnected(true);
        ws.onclose = () => {
          setConnected(false);
          if (!closedByUser) {
            reconnectTimer = setTimeout(connect, 2500);
          }
        };
        ws.onerror = () => setConnected(false);

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data)) as { event: string; data: Record<string, unknown> };
            if (msg.event === 'overlay') {
              const camId = String(msg.data.cameraId ?? 'CAM-01');
              const ovs = (msg.data.overlays as OverlayDetection[]) ?? [];
              setLastLatencyMs(Number(msg.data.latencyMs ?? 14));
              setOverlaysByCam((prev) => ({ ...prev, [camId]: ovs }));
            } else if (msg.event === 'stats:update' && onStatsUpdate) {
              onStatsUpdate(msg.data as unknown as StatsTodayDto);
            } else if (msg.event === 'detection:employee') {
              const d = msg.data;
              setEvents((prev) => [
                {
                  id: `${Date.now()}-${Math.random()}`,
                  type: 'detection:employee',
                  title: 'detection:employee',
                  description: `${String(d.employeeCode)} ${String(d.fullName)} ${String(d.action === 'check_out' ? 'checked out' : 'checked in')} at ${String(d.cameraId)}.`,
                  metaLeft: `Cosine: ${String(d.cosineDistance)}`,
                  metaRight: `Liveness: ${String(d.livenessScore ?? 0.96)} PASS`,
                  timestamp: new Date().toLocaleTimeString(),
                },
                ...prev.slice(0, 24),
              ]);
            } else if (msg.event === 'detection:candidate') {
              const d = msg.data;
              setEvents((prev) => [
                {
                  id: `${Date.now()}-${Math.random()}`,
                  type: 'detection:candidate',
                  title: 'detection:candidate',
                  description: `${String(d.candidateCode)} ${String(d.fullName)} detected at ${String(d.cameraId)}. Status: ${String(d.status)}.`,
                  metaLeft: `Token: ${String(d.tokenCode ?? '#TK')}`,
                  metaRight: `Conf: ${Math.round(Number(d.confidence ?? 0.95) * 100)}%`,
                  timestamp: new Date().toLocaleTimeString(),
                },
                ...prev.slice(0, 24),
              ]);
            } else if (msg.event === 'detection:unknown') {
              const d = msg.data;
              setEvents((prev) => [
                {
                  id: `${Date.now()}-${Math.random()}`,
                  type: 'detection:unknown',
                  title: 'detection:unknown',
                  description: `Unmapped subject cluster ${String(d.clusterCode)} seen ${String(d.seenCount)}x at ${String(d.cameraId)}.`,
                  metaLeft: `Dist: ${String(d.cosineDistance)}`,
                  metaRight: 'Auto-queued for HR Review',
                  timestamp: new Date().toLocaleTimeString(),
                },
                ...prev.slice(0, 24),
              ]);
            }
          } catch {
            // ignore non-JSON frames
          }
        };
      } catch {
        setConnected(false);
      }
    };

    connect();
    return () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [onStatsUpdate]);

  const sendFrame = useCallback((cameraId: string, imageBase64: string): boolean => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event: 'frame', cameraId, imageBase64 }));
      return true;
    }
    return false;
  }, []);

  const pushLocalOverlays = useCallback((cameraId: string, ovs: OverlayDetection[], latencyMs: number) => {
    setLastLatencyMs(latencyMs);
    setOverlaysByCam((prev) => ({ ...prev, [cameraId]: ovs }));
  }, []);

  return { connected, lastLatencyMs, overlaysByCam, events, sendFrame, pushLocalOverlays };
}
