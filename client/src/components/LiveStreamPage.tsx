import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import type { CandidateDto, OverlayDetection, StatsTodayDto } from '../types/api';
import type { LiveEventItem } from '../hooks/useRealtimeStream';

interface LiveStreamPageProps {
  wsConnected: boolean;
  lastLatencyMs: number;
  overlaysByCam: Record<string, OverlayDetection[]>;
  liveEvents: LiveEventItem[];
  sendFrame: (cameraId: string, imageBase64: string) => boolean;
  pushLocalOverlays: (cameraId: string, ovs: OverlayDetection[], latencyMs: number) => void;
  showToast: (title: string, desc: string, isError?: boolean) => void;
  onNavigateHr: () => void;
  onOpenConfirmation?: (candidateId: string) => void;
}

export default function LiveStreamPage({
  wsConnected,
  lastLatencyMs,
  overlaysByCam,
  liveEvents,
  sendFrame,
  pushLocalOverlays,
  showToast,
  onNavigateHr,
  onOpenConfirmation,
}: LiveStreamPageProps) {
  const qc = useQueryClient();
  const [selectedCam, setSelectedCam] = useState('CAM-01');
  const [streaming, setStreaming] = useState(false);
  const [ipCamUrl, setIpCamUrl] = useState('');
  const [fetchedFrame, setFetchedFrame] = useState('');
  const [fetchingIpCam, setFetchingIpCam] = useState(false);
  const [bottomTab, setBottomTab] = useState<'attendance' | 'candidates' | 'unknowns'>('attendance');
  const [dispatching, setDispatching] = useState<string | null>(null);
  const [candBusyId, setCandBusyId] = useState<string | null>(null);
  const bottomSectionRef = useRef<HTMLDivElement | null>(null);
  const [promoteTarget, setPromoteTarget] = useState<{ id: string; clusterCode: string } | null>(null);
  const [promoteForm, setPromoteForm] = useState({
    target_type: 'employee',
    employee_code: 'EMP-2040',
    full_name: '',
    email: '',
    phone: '+971 50 ',
    department: 'Engineering',
    position_applied: 'Senior Engineer',
  });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileProbeRef = useRef<HTMLInputElement | null>(null);

  const { data: stats } = useQuery<StatsTodayDto>({
    queryKey: ['stats-today'],
    queryFn: () => apiClient.getStatsToday(),
    refetchInterval: wsConnected ? 15000 : 4000,
  });

  const { data: camerasRes } = useQuery({
    queryKey: ['cameras'],
    queryFn: () => apiClient.listCameras(),
  });

  const { data: attendanceRes } = useQuery({
    queryKey: ['attendance-today'],
    queryFn: () => apiClient.listAttendance(),
    refetchInterval: wsConnected ? 10000 : 4000,
  });

  const { data: unknownsRes } = useQuery({
    queryKey: ['unknown-detections'],
    queryFn: () => apiClient.listUnknowns('all'),
    refetchInterval: wsConnected ? 10000 : 4000,
  });

  const { data: candsRes } = useQuery({
    queryKey: ['candidates-quick'],
    queryFn: () => apiClient.listCandidates({ limit: 25 }),
    refetchInterval: wsConnected ? 10000 : 4000,
  });

  const activeOverlays = overlaysByCam[selectedCam] ?? [];
  const cameras = camerasRes?.items ?? [];
  const attendanceLogs = attendanceRes?.items ?? [];
  const unknowns = unknownsRes?.items ?? [];
  const candidates = candsRes?.items ?? [];
  const queuedCandidatesCount = candidates.filter(
    (c) => c.check_in_status === 'registered' || c.check_in_status === 'waiting' || c.check_in_status === 'notified'
  ).length;
  const activeCandidate: CandidateDto | undefined =
    candidates.find((c) => c.check_in_status === 'waiting' || c.check_in_status === 'registered') ?? candidates[0];

  const stopWebcam = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setStreaming(false);
  };

  const toggleWebcam = async () => {
    if (streaming) {
      stopWebcam();
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 } });
      streamRef.current = media;
      setStreaming(true);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = media;
      }, 50);
    } catch {
      showToast('Webcam Not Available', 'Use "Upload Frame Probe" to test face detection.', true);
    }
  };

  // Capture frame every 250ms (4 fps) when webcam is streaming
  useEffect(() => {
    if (!streaming) return undefined;
    const captureCanvas = document.createElement('canvas');
    const id = setInterval(async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      const scale = Math.min(1, 640 / (video.videoWidth || 640));
      captureCanvas.width = Math.round((video.videoWidth || 640) * scale);
      captureCanvas.height = Math.round((video.videoHeight || 360) * scale);
      captureCanvas.getContext('2d')?.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);
      const dataUrl = captureCanvas.toDataURL('image/jpeg', 0.75);

      const sentOverWs = sendFrame(selectedCam, dataUrl);
      if (!sentOverWs) {
        try {
          const res = await apiClient.processFrame(selectedCam, dataUrl);
          if (!res.dropped) pushLocalOverlays(selectedCam, res.overlays, res.latencyMs);
        } catch {
          // ignore transient frame drop
        }
      }
    }, 250);
    return () => clearInterval(id);
  }, [streaming, selectedCam, sendFrame, pushLocalOverlays]);

  // Draw bounding-box overlays onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const ov of activeOverlays) {
      const x = ov.bbox.x * canvas.width;
      const y = ov.bbox.y * canvas.height;
      const w = ov.bbox.width * canvas.width;
      const h = ov.bbox.height * canvas.height;
      const color =
        ov.category === 'employee'
          ? '#10B981'
          : ov.category === 'candidate' || ov.category === 'uncertain'
            ? '#F59E0B'
            : '#BA1A1A';

      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      if (ov.category === 'candidate' || ov.category === 'uncertain') {
        ctx.setLineDash([6, 4]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.strokeRect(x, y, w, h);

      ctx.setLineDash([]);
      ctx.fillStyle = color;
      const text = `${ov.label} (${Math.round(ov.confidence * 100)}%)`;
      const textWidth = ctx.measureText(text).width + 14;
      ctx.fillRect(x, Math.max(0, y - 22), textWidth, 20);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '600 12px Plus Jakarta Sans, sans-serif';
      ctx.fillText(text, x + 7, Math.max(14, y - 8));
    }
  }, [activeOverlays]);

  const handleProbeUpload = async (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiClient.processFrame(selectedCam, String(reader.result));
        pushLocalOverlays(selectedCam, res.overlays, res.latencyMs);
        qc.invalidateQueries({ queryKey: ['stats-today'] });
        qc.invalidateQueries({ queryKey: ['attendance-today'] });
        qc.invalidateQueries({ queryKey: ['unknown-detections'] });
        showToast('Frame Recognized', `${res.overlays.length} face(s) processed in ${res.latencyMs}ms`);
      } catch (err) {
        showToast('Recognition Error', err instanceof Error ? err.message : 'Failed', true);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleQuickDispatch = async (template: 'come_in' | 'please_wait') => {
    if (!activeCandidate) return;
    setDispatching(template);
    try {
      await apiClient.notifyCandidate(activeCandidate.id, { template, channel: 'whatsapp' });
      showToast(
        template === 'come_in' ? "Sent 'Come In' via WhatsApp" : "Sent 'Please Wait' via WhatsApp",
        `${activeCandidate.full_name} (${activeCandidate.access_token_code ?? 'Token'}) notified`
      );
      qc.invalidateQueries({ queryKey: ['candidates-quick'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
    } catch (err) {
      showToast('Notification Failed', err instanceof Error ? err.message : 'Error', true);
    } finally {
      setDispatching(null);
    }
  };

  const handlePromoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promoteTarget) return;
    try {
      await apiClient.promoteUnknown(promoteTarget.id, {
        ...promoteForm,
        interview_time: new Date().toISOString(),
      });
      setPromoteTarget(null);
      showToast('Cluster Promoted', `${promoteTarget.clusterCode} enrolled as ${promoteForm.target_type}`);
      qc.invalidateQueries({ queryKey: ['unknown-detections'] });
      qc.invalidateQueries({ queryKey: ['stats-today'] });
      qc.invalidateQueries({ queryKey: ['employees'] });
      qc.invalidateQueries({ queryKey: ['candidates-quick'] });
      qc.invalidateQueries({ queryKey: ['candidates'] });
    } catch (err) {
      showToast('Promote Error', err instanceof Error ? err.message : 'Error', true);
    }
  };

  return (
    <div className="p-space-lg flex flex-col gap-space-lg w-full max-w-[1720px] mx-auto">
      {/* TOP KPI TELEMETRY STRIP (5 cards) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-space-md w-full">
        <div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-outline uppercase tracking-wider">Active Edge Cameras</span>
            <span className="w-2.5 h-2.5 rounded-full bg-secondary animate-ping" />
          </div>
          <div className="mt-space-sm">
            <div className="flex items-baseline gap-space-xs">
              <span className="font-headline-lg text-headline-lg text-on-surface">{stats?.activeCameras ?? cameras.length}</span>
              <span className="font-label-md text-on-surface-variant">Feeds Ready</span>
            </div>
            <div className="mt-space-xs text-on-surface-variant font-body-sm">
              <span>{streaming ? 'Live Webcam @ 4 FPS' : 'Standby / Snapshot Mode'}</span>
            </div>
          </div>
        </div>

        <div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-outline uppercase tracking-wider">Pipeline Latency</span>
            <span className="font-label-sm px-1.5 py-0.5 rounded bg-secondary-container text-on-secondary-container">P95</span>
          </div>
          <div className="mt-space-sm">
            <div className="flex items-baseline gap-space-xs">
              <span className="font-headline-lg text-headline-lg text-secondary">
                {lastLatencyMs}<span className="font-headline-sm">ms</span>
              </span>
              <span className="font-label-md text-on-surface-variant">ArcFace</span>
            </div>
            <div className="mt-space-xs text-on-surface-variant font-body-sm">512-d Cosine Nearest Neighbour</div>
          </div>
        </div>

        <div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-outline uppercase tracking-wider">Employees Present</span>
            <span className="font-label-sm font-semibold text-primary">
              {stats?.employeesTotal ? Math.round((stats.employeesPresentToday / stats.employeesTotal) * 100) : 0}%
            </span>
          </div>
          <div className="mt-space-sm">
            <div className="flex items-baseline gap-space-xs">
              <span className="font-headline-lg text-headline-lg text-on-surface">{stats?.employeesPresentToday ?? 0}</span>
              <span className="font-label-md text-on-surface-variant">/ {stats?.employeesTotal ?? 0} Total</span>
            </div>
            <div className="w-full bg-surface-container-highest rounded-full h-1.5 mt-space-xs overflow-hidden">
              <div
                className="bg-primary h-1.5 rounded-full"
                style={{
                  width: `${stats?.employeesTotal ? Math.min(100, (stats.employeesPresentToday / stats.employeesTotal) * 100) : 0}%`,
                }}
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setBottomTab('candidates');
            bottomSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-left bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between hover:ring-2 hover:ring-primary/40 transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between w-full">
            <span className="font-label-sm text-outline uppercase tracking-wider">Candidate Queue</span>
            <span className="w-2 h-2 rounded-full bg-tertiary-fixed-dim" />
          </div>
          <div className="mt-space-sm">
            <div className="flex items-baseline gap-space-xs">
              <span className="font-headline-lg text-headline-lg text-tertiary">
                {(stats?.candidatesWaiting ?? 0) + (stats?.candidatesNotified ?? 0)}
              </span>
              <span className="font-label-md text-on-surface-variant">Waiting / Notified</span>
            </div>
            <div className="mt-space-xs text-on-surface-variant font-body-sm flex items-center justify-between">
              <span>
                Checked in: <strong className="text-secondary">{stats?.candidatesCheckedIn ?? 0}</strong>
              </span>
              <span className="font-label-sm text-primary">View Interviews ↓</span>
            </div>
          </div>
        </button>

        <div className="bg-surface-container-lowest p-space-md rounded-lg shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="font-label-sm text-outline uppercase tracking-wider">Unknowns Today</span>
            <span className="font-label-sm px-1.5 py-0.5 rounded bg-error-container text-on-error-container">
              {(stats?.unknownDetectionsToday ?? 0) > 0 ? 'Action Req.' : 'Clear'}
            </span>
          </div>
          <div className="mt-space-sm">
            <div className="flex items-baseline gap-space-xs">
              <span className="font-headline-lg text-headline-lg text-error">{stats?.unknownDetectionsToday ?? 0}</span>
              <span className="font-label-md text-on-surface-variant">/ {stats?.unknownDetectionsTotal ?? 0} Total</span>
            </div>
            <div className="mt-space-xs text-on-surface-variant font-body-sm">Dist &gt; 0.52 pgvector match</div>
          </div>
        </div>
      </div>

      {/* MAIN TWO-COLUMN DASHBOARD */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-space-lg w-full">
        {/* LEFT (8 cols): Biometric Live Feed + Canvas Overlays */}
        <div className="xl:col-span-8 flex flex-col gap-space-md">
          <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md flex flex-col gap-space-md">
            {/* Stream Control Bar */}
            <div className="flex flex-wrap items-center justify-between gap-space-sm bg-surface-container-low p-space-sm rounded-lg">
              <div className="flex items-center gap-space-sm">
                <div className="flex items-center gap-1 px-space-sm py-1 rounded bg-surface-container-lowest text-on-surface font-label-md shadow-xs">
                  <span className="material-symbols-outlined text-secondary text-[18px]">videocam</span>
                  <select
                    value={selectedCam}
                    onChange={(e) => setSelectedCam(e.target.value)}
                    className="bg-transparent text-on-surface font-label-md focus:outline-none cursor-pointer"
                  >
                    {cameras.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id}: {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1 px-space-sm py-1 rounded bg-secondary-container text-on-secondary-container font-label-sm">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse" />
                  <span>{streaming ? 'LIVE 4 FPS' : 'READY'}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={ipCamUrl}
                  onChange={(e) => setIpCamUrl(e.target.value)}
                  placeholder="http://192.168.1.50:8080/shot.jpg"
                  className="h-8 px-2.5 rounded bg-surface-container-lowest border border-outline-variant text-body-sm w-56 outline-none"
                />
                <button
                  type="button"
                  disabled={fetchingIpCam || !ipCamUrl.trim()}
                  onClick={async () => {
                    setFetchingIpCam(true);
                    try {
                      stopWebcam();
                      const res = await apiClient.fetchCameraSnapshot(selectedCam, ipCamUrl.trim());
                      setFetchedFrame(res.imageBase64);
                      pushLocalOverlays(selectedCam, res.overlays, res.latencyMs);
                      qc.invalidateQueries({ queryKey: ['stats-today'] });
                      qc.invalidateQueries({ queryKey: ['attendance-today'] });
                      qc.invalidateQueries({ queryKey: ['unknown-detections'] });
                      showToast('IP Camera Frame Fetched', `${res.overlays.length} face(s) processed in ${res.latencyMs}ms`);
                    } catch (err) {
                      showToast('IP Camera Error', err instanceof Error ? err.message : 'Fetch failed', true);
                    } finally {
                      setFetchingIpCam(false);
                    }
                  }}
                  className="flex items-center gap-1 bg-secondary text-on-secondary px-space-sm py-1.5 rounded font-label-sm cursor-pointer disabled:opacity-50"
                >
                  <span className="material-symbols-outlined text-[16px]">linked_camera</span>
                  <span>{fetchingIpCam ? 'Fetching...' : 'Fetch IP Cam'}</span>
                </button>
                <input
                  ref={fileProbeRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleProbeUpload(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileProbeRef.current?.click()}
                  className="flex items-center gap-1 bg-surface-container text-on-surface px-space-sm py-1.5 rounded font-label-sm hover:bg-surface-container-high cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">upload</span>
                  <span>Test Image Frame</span>
                </button>
                <button
                  type="button"
                  onClick={toggleWebcam}
                  className="flex items-center gap-1 bg-primary text-on-primary px-space-sm py-1.5 rounded font-label-sm shadow hover:bg-primary-container cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[16px]">{streaming ? 'stop' : 'play_arrow'}</span>
                  <span>{streaming ? 'Stop Webcam' : 'Start Webcam'}</span>
                </button>
              </div>
            </div>

            {/* Viewport + Canvas Overlay */}
            <div className="relative w-full aspect-[16/9] bg-inverse-surface rounded-lg overflow-hidden shadow-inner flex items-center justify-center">
              {streaming ? (
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
              ) : (
                <img
                  src={
                    fetchedFrame ||
                    'https://lh3.googleusercontent.com/aida-public/AB6AXuDaKp8hybz9_MTC63j0_kq9SdEoefwWDZ8A5IeFIm3d01Ek60ke9twSwI6tGAoi1WU3whPt2bHfah_hDJwamg-89ID0rxtiOKsJgq_W5_oe1CWJ8kYKZz82rWehO6HGVHZS7e17_CnsZh1kCCGmqu3HH13vlLHGryLz5YyLzhyFFvpDAt4ZGQUwQo18eYDs-LZ7sLNJuPGdRvVw0zPzOMEzdmB9pEBt73GuHhjo_izj'
                  }
                  alt="Lobby Camera Feed"
                  className="w-full h-full object-cover opacity-80"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              )}
              <canvas
                ref={canvasRef}
                width={960}
                height={540}
                className="absolute inset-0 w-full h-full pointer-events-none"
              />
              <div className="absolute top-3 left-3 bg-inverse-surface/75 text-on-primary px-2.5 py-1 rounded font-mono text-[11px] backdrop-blur-sm">
                CH: {selectedCam} • Cosine Match ≤ 0.38 • Unknown &gt; 0.52
              </div>
              <div className="absolute top-3 right-3 bg-inverse-surface/75 px-2 py-1 rounded text-error font-label-sm flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-error animate-ping" />
                <span>LIVE</span>
              </div>
            </div>

            {/* Interactive Overlay Summary Strip */}
            {activeOverlays.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {activeOverlays.map((ov) => (
                  <div
                    key={ov.trackKey}
                    className={`px-3 py-1.5 rounded-lg font-body-sm flex items-center gap-2 ${
                      ov.category === 'employee'
                        ? 'bg-secondary-container text-on-secondary-container'
                        : ov.category === 'unknown'
                          ? 'bg-error-container text-on-error-container'
                          : 'bg-tertiary-fixed text-on-tertiary-fixed'
                    }`}
                  >
                    <strong>{ov.label}</strong>
                    <span>• {ov.statusText}</span>
                    <span>• Dist {ov.cosineDistance}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT (4 cols): Live Event Stream + WhatsApp Access Dispatch */}
        <div className="xl:col-span-4 flex flex-col gap-space-md">
          <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md flex flex-col gap-space-sm flex-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-space-xs">
                <span className="material-symbols-outlined text-primary text-[20px]">sensors</span>
                <h2 className="font-title-md text-on-surface">Live Event Stream</h2>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-secondary-container text-on-secondary-container font-label-sm">
                {wsConnected ? 'WS: SYNCED' : 'LIVE POLL'}
              </span>
            </div>

            <div className="flex flex-col gap-space-xs overflow-y-auto max-h-[280px] pr-1">
              {liveEvents.length === 0 && (
                <div className="p-4 rounded-lg bg-surface-container-low text-body-sm text-on-surface-variant">
                  Start webcam or upload a test frame to stream live employee, candidate, and unknown detection events.
                </div>
              )}
              {liveEvents.map((ev) => (
                <div key={ev.id} className="p-space-sm bg-surface-container-low rounded-lg flex flex-col gap-1">
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-label-sm font-semibold uppercase ${
                        ev.type === 'detection:employee'
                          ? 'text-secondary'
                          : ev.type === 'detection:candidate'
                            ? 'text-tertiary'
                            : 'text-error'
                      }`}
                    >
                      {ev.title}
                    </span>
                    <span className="font-mono text-body-sm text-outline">{ev.timestamp}</span>
                  </div>
                  <p className="font-body-sm text-on-surface">{ev.description}</p>
                  <div className="flex justify-between font-mono text-[11px] text-outline">
                    <span>{ev.metaLeft}</span>
                    <span>{ev.metaRight}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* WhatsApp Access Dispatch Quick-Action Panel */}
          <div className="bg-surface-container-lowest rounded-xl shadow-sm p-space-md flex flex-col gap-space-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-space-xs">
                <span className="material-symbols-outlined text-secondary text-[20px]">chat</span>
                <h2 className="font-title-md text-on-surface">WhatsApp Access Dispatch</h2>
              </div>
              <span className="font-label-sm text-secondary font-semibold bg-secondary-container px-2 py-0.5 rounded-full">
                Cloud API Live
              </span>
            </div>

            {activeCandidate ? (
              <div className="bg-surface-container-low p-space-sm rounded-lg flex flex-col gap-space-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-headline-sm text-on-surface">{activeCandidate.full_name}</div>
                    <div className="font-body-sm text-on-surface-variant">{activeCandidate.position_applied}</div>
                  </div>
                  <span className="font-label-sm px-2 py-0.5 rounded bg-tertiary-container text-on-tertiary-container">
                    {activeCandidate.access_token_code ?? '#TK-WAIT'}
                  </span>
                </div>
                <div className="bg-surface-container-lowest p-2 rounded border-l-2 border-secondary font-body-sm italic text-on-surface">
                  "Hello {activeCandidate.full_name}, please proceed to {activeCandidate.interview_room}."
                </div>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <button
                    type="button"
                    disabled={dispatching !== null}
                    onClick={() => handleQuickDispatch('come_in')}
                    className="bg-secondary text-on-secondary py-2 px-2 rounded-lg font-label-md flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">door_open</span>
                    <span>{dispatching === 'come_in' ? 'Sending...' : "Send 'Come In'"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={dispatching !== null}
                    onClick={() => handleQuickDispatch('please_wait')}
                    className="bg-surface-container-highest text-on-surface py-2 px-2 rounded-lg font-label-md flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[16px]">hourglass_empty</span>
                    <span>{dispatching === 'please_wait' ? 'Sending...' : "Send 'Please Wait'"}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-body-sm text-outline">No candidates waiting. Register one in HR &amp; Employees.</div>
            )}
          </div>
        </div>
      </div>

      {/* BOTTOM TABS: Live Attendance Log, Interview Candidate Queue & Unknown Faces Review Queue */}
      <div ref={bottomSectionRef} className="bg-surface-container-lowest rounded-xl shadow-sm p-space-lg flex flex-col gap-space-md">
        <div className="flex flex-wrap items-center justify-between gap-space-sm pb-space-sm border-b border-surface-container">
          <div className="flex items-center flex-wrap gap-space-md">
            <button
              type="button"
              onClick={() => setBottomTab('attendance')}
              className={`flex items-center gap-space-xs font-title-md pb-2 cursor-pointer ${
                bottomTab === 'attendance' ? 'text-primary font-bold border-b-2 border-primary' : 'text-on-surface-variant'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">how_to_reg</span>
              <span>Live Attendance Log ({attendanceLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('candidates')}
              className={`flex items-center gap-space-xs font-title-md pb-2 cursor-pointer ${
                bottomTab === 'candidates' ? 'text-primary font-bold border-b-2 border-primary' : 'text-on-surface-variant'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">groups</span>
              <span>Interview Candidate Queue ({candidates.length})</span>
              <span className="px-1.5 py-0.5 rounded-full bg-tertiary-fixed text-on-tertiary-fixed font-label-sm">
                {queuedCandidatesCount} Queued
              </span>
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('unknowns')}
              className={`flex items-center gap-space-xs font-title-md pb-2 cursor-pointer ${
                bottomTab === 'unknowns' ? 'text-primary font-bold border-b-2 border-primary' : 'text-on-surface-variant'
              }`}
            >
              <span className="material-symbols-outlined text-[20px]">contact_support</span>
              <span>Unknown Faces Review Queue</span>
              <span className="px-1.5 py-0.5 rounded-full bg-error-container text-on-error-container font-label-sm">
                {unknowns.filter((u) => u.review_status === 'new').length} Pending
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onNavigateHr}
            className="px-space-sm py-1 bg-surface-container text-on-surface rounded-lg font-label-sm hover:bg-surface-container-high cursor-pointer"
          >
            Manage Employees &amp; Candidates →
          </button>
        </div>

        {bottomTab === 'candidates' ? (
          <div className="overflow-x-auto">
            {candidates.length === 0 ? (
              <div className="p-6 text-center bg-surface-container-low rounded-lg text-body-sm text-on-surface-variant">
                No interview candidates registered yet. Click &ldquo;Manage Employees &amp; Candidates&rdquo; to register a candidate or parse a resume.
              </div>
            ) : (
              <table className="w-full text-left font-body-sm">
                <thead>
                  <tr className="bg-surface-container-low text-on-surface-variant font-label-sm uppercase">
                    <th className="py-2.5 px-space-md">Interview Candidate</th>
                    <th className="py-2.5 px-space-md">Role &amp; Room</th>
                    <th className="py-2.5 px-space-md">Biometric / Resume</th>
                    <th className="py-2.5 px-space-md">Status &amp; Token</th>
                    <th className="py-2.5 px-space-md text-right">Queue Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-container">
                  {candidates.map((c) => {
                    const busy = candBusyId === c.id;
                    return (
                      <tr key={c.id} className="hover:bg-surface-container-low/60">
                        <td className="py-3 px-space-md">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-full overflow-hidden shrink-0 bg-surface-container flex items-center justify-center font-bold text-primary">
                              {c.profile_photo_url ? (
                                <img
                                  src={c.profile_photo_url}
                                  alt={c.full_name}
                                  className="w-full h-full object-cover"
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                              ) : (
                                c.full_name.slice(0, 2).toUpperCase()
                              )}
                            </div>
                            <div>
                              <div className="font-label-lg text-on-surface">{c.full_name}</div>
                              <div className="font-mono text-outline text-[11px]">
                                {c.candidate_code} • {c.phone}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-space-md">
                          <div className="font-medium text-on-surface">{c.position_applied}</div>
                          <div className="text-outline text-[11px]">
                            {c.interview_room} • {new Date(c.interview_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        </td>
                        <td className="py-3 px-space-md">
                          <span
                            className={`px-2 py-0.5 rounded-full font-label-sm ${
                              c.has_embedding ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container text-outline'
                            }`}
                          >
                            {c.has_embedding ? 'Face Vector Enrolled' : 'Photo Pending'}
                          </span>
                          {c.resume_filename && (
                            <div className="text-[11px] text-outline mt-0.5 truncate max-w-[180px]">{c.resume_filename}</div>
                          )}
                        </td>
                        <td className="py-3 px-space-md">
                          <span
                            className={`px-2 py-0.5 rounded-full font-label-sm capitalize ${
                              c.check_in_status === 'checked_in'
                                ? 'bg-secondary-container text-on-secondary-container'
                                : c.check_in_status === 'notified'
                                  ? 'bg-primary/10 text-primary'
                                  : c.check_in_status === 'waiting'
                                    ? 'bg-tertiary-fixed text-on-tertiary-fixed'
                                    : 'bg-surface-container text-on-surface-variant'
                            }`}
                          >
                            {c.check_in_status.replace('_', ' ')}
                          </span>
                          {c.access_token_code && <div className="font-mono text-[11px] text-outline mt-0.5">{c.access_token_code}</div>}
                        </td>
                        <td className="py-3 px-space-md text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setCandBusyId(c.id);
                                try {
                                  await apiClient.notifyCandidate(c.id, { template: 'come_in', channel: 'whatsapp' });
                                  showToast("Sent 'Come In' via WhatsApp", `${c.full_name} notified`);
                                  qc.invalidateQueries({ queryKey: ['candidates-quick'] });
                                  qc.invalidateQueries({ queryKey: ['candidates'] });
                                  qc.invalidateQueries({ queryKey: ['stats-today'] });
                                } catch (err) {
                                  showToast('Notify Failed', err instanceof Error ? err.message : 'Error', true);
                                } finally {
                                  setCandBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer disabled:opacity-50"
                            >
                              Come In
                            </button>
                            <button
                              type="button"
                              disabled={busy || c.check_in_status === 'checked_in'}
                              onClick={async () => {
                                setCandBusyId(c.id);
                                try {
                                  await apiClient.updateCandidateStatus(c.id, 'checked_in');
                                  showToast('Candidate Checked In', `${c.full_name} marked checked_in`);
                                  qc.invalidateQueries({ queryKey: ['candidates-quick'] });
                                  qc.invalidateQueries({ queryKey: ['candidates'] });
                                  qc.invalidateQueries({ queryKey: ['stats-today'] });
                                } catch (err) {
                                  showToast('Check-In Failed', err instanceof Error ? err.message : 'Error', true);
                                } finally {
                                  setCandBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-primary text-on-primary font-label-sm cursor-pointer disabled:opacity-50"
                            >
                              {c.check_in_status === 'checked_in' ? 'Checked In' : 'Check In'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                if (c.check_in_status === 'completed') {
                                  onOpenConfirmation?.(c.id);
                                  return;
                                }
                                setCandBusyId(c.id);
                                try {
                                  await apiClient.updateCandidateStatus(c.id, 'completed');
                                  qc.invalidateQueries({ queryKey: ['candidates-quick'] });
                                  qc.invalidateQueries({ queryKey: ['candidates'] });
                                  qc.invalidateQueries({ queryKey: ['candidate-confirmations'] });
                                  qc.invalidateQueries({ queryKey: ['stats-today'] });
                                  showToast('Interview Completed', `Opening 4-Step Confirmation & Offer Form for ${c.full_name}`);
                                  onOpenConfirmation?.(c.id);
                                } catch (err) {
                                  showToast('Complete Failed', err instanceof Error ? err.message : 'Error', true);
                                } finally {
                                  setCandBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-secondary-container text-on-secondary-container font-label-sm cursor-pointer disabled:opacity-50"
                            >
                              {c.check_in_status === 'completed' ? '4-Step Offer →' : 'Complete'}
                            </button>
                            <button
                              type="button"
                              onClick={onNavigateHr}
                              className="px-2.5 py-1 rounded bg-surface-container text-on-surface font-label-sm hover:bg-surface-container-high cursor-pointer"
                            >
                              Compare / HR
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : bottomTab === 'attendance' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-body-sm">
              <thead>
                <tr className="bg-surface-container-low text-on-surface-variant font-label-sm uppercase">
                  <th className="py-2.5 px-space-md">Subject / Profile</th>
                  <th className="py-2.5 px-space-md">Role &amp; Dept</th>
                  <th className="py-2.5 px-space-md">Camera</th>
                  <th className="py-2.5 px-space-md">Confidence &amp; Distance</th>
                  <th className="py-2.5 px-space-md">Check-In Time</th>
                  <th className="py-2.5 px-space-md text-right">Access Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-container">
                {attendanceLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-surface-container-low/60">
                    <td className="py-3 px-space-md">
                      <div className="font-label-lg text-on-surface">{log.employee_name}</div>
                      <div className="font-mono text-outline text-[11px]">{log.employee_code}</div>
                    </td>
                    <td className="py-3 px-space-md">
                      <div className="font-medium text-on-surface">{log.role_title}</div>
                      <div className="text-outline text-[11px]">{log.department}</div>
                    </td>
                    <td className="py-3 px-space-md font-mono">{log.camera_id ?? 'CAM-01'}</td>
                    <td className="py-3 px-space-md">
                      <span className="text-secondary font-bold">{(log.match_confidence * 100).toFixed(1)}% Match</span>
                      <div className="font-mono text-outline text-[11px]">Cosine: {log.cosine_distance}</div>
                    </td>
                    <td className="py-3 px-space-md font-mono">{new Date(log.check_in_at).toLocaleTimeString()}</td>
                    <td className="py-3 px-space-md text-right">
                      <span
                        className={`px-2.5 py-1 rounded-full font-label-sm font-semibold ${
                          log.status === 'checked_in'
                            ? 'bg-secondary-container text-on-secondary-container'
                            : 'bg-surface-container text-on-surface-variant'
                        }`}
                      >
                        {log.status === 'checked_in' ? 'Checked In' : 'Checked Out'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-space-md">
            {unknowns.map((u) => (
              <div key={u.id} className="p-space-md rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <img
                    src={u.snapshot_url}
                    alt={u.cluster_code}
                    className="w-14 h-14 rounded-lg object-cover bg-inverse-surface shrink-0"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-error">{u.cluster_code}</span>
                      <span className="px-2 py-0.5 rounded-full bg-surface-container text-label-sm uppercase">
                        {u.review_status}
                      </span>
                    </div>
                    <div className="font-body-sm text-on-surface-variant">
                      Seen {u.seen_count}x • {u.camera_id ?? 'CAM-01'}
                    </div>
                    <div className="font-mono text-[11px] text-outline">
                      Last: {new Date(u.last_seen_at).toLocaleTimeString()}
                    </div>
                  </div>
                </div>

                {u.review_status === 'new' && (
                  <div className="grid grid-cols-3 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPromoteTarget({ id: u.id, clusterCode: u.cluster_code });
                        setPromoteForm((p) => ({ ...p, target_type: 'employee' }));
                      }}
                      className="py-1.5 px-2 rounded bg-primary text-on-primary font-label-sm cursor-pointer"
                    >
                      Promote Emp
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPromoteTarget({ id: u.id, clusterCode: u.cluster_code });
                        setPromoteForm((p) => ({ ...p, target_type: 'candidate' }));
                      }}
                      className="py-1.5 px-2 rounded bg-secondary text-on-secondary font-label-sm cursor-pointer"
                    >
                      Promote Cand
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.ignoreUnknown(u.id);
                        qc.invalidateQueries({ queryKey: ['unknown-detections'] });
                        qc.invalidateQueries({ queryKey: ['stats-today'] });
                      }}
                      className="py-1.5 px-2 rounded bg-surface-container text-on-surface font-label-sm cursor-pointer"
                    >
                      Ignore
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Promote Unknown Modal */}
      {promoteTarget && (
        <div className="fixed inset-0 z-50 bg-inverse-surface/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handlePromoteSubmit} className="bg-surface-container-lowest rounded-xl max-w-md w-full p-space-lg shadow-xl flex flex-col gap-3">
            <h3 className="font-headline-sm text-on-surface">
              Promote {promoteTarget.clusterCode} to {promoteForm.target_type}
            </h3>
            {promoteForm.target_type === 'employee' && (
              <input
                required
                placeholder="Employee Code (e.g. EMP-2040)"
                value={promoteForm.employee_code}
                onChange={(e) => setPromoteForm({ ...promoteForm, employee_code: e.target.value })}
                className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
              />
            )}
            <input
              required
              placeholder="Full Name"
              value={promoteForm.full_name}
              onChange={(e) => setPromoteForm({ ...promoteForm, full_name: e.target.value })}
              className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
            />
            <input
              required
              type="email"
              placeholder="Email Address"
              value={promoteForm.email}
              onChange={(e) => setPromoteForm({ ...promoteForm, email: e.target.value })}
              className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
            />
            <input
              required
              placeholder="Phone (+971...)"
              value={promoteForm.phone}
              onChange={(e) => setPromoteForm({ ...promoteForm, phone: e.target.value })}
              className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
            />
            {promoteForm.target_type === 'employee' ? (
              <input
                required
                placeholder="Department"
                value={promoteForm.department}
                onChange={(e) => setPromoteForm({ ...promoteForm, department: e.target.value })}
                className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
              />
            ) : (
              <input
                required
                placeholder="Position Applied"
                value={promoteForm.position_applied}
                onChange={(e) => setPromoteForm({ ...promoteForm, position_applied: e.target.value })}
                className="h-9 px-3 rounded-lg bg-surface-container-low outline-none"
              />
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPromoteTarget(null)} className="px-4 py-1.5 rounded-lg bg-surface-container-low">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-primary text-on-primary font-label-md cursor-pointer">
                Promote &amp; Save Embedding
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
