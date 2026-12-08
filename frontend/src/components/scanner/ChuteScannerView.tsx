'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { YoloDetector } from '@/lib/vision/yoloDetector';
import {
  ChuteTracker,
  STILL_REQUIRED_MS,
  type TrackSnapshot,
} from '@/lib/vision/chuteTracker';

type ScannerStatus =
  | 'starting'
  | 'streaming'
  | 'holding'
  | 'dropping'
  | 'cooldown'
  | 'standby'
  | 'unavailable';

interface NormalizedBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface TrackOverlay {
  id: string;
  materialCode: string;
  label: string;
  points: number;
  confidence: number;
  bbox: NormalizedBox;
  center: { x: number; y: number };
  stillDurationMs: number;
  requiredMs: number;
  seenFrames: number;
  ready: boolean;
  counted: boolean;
}

interface DropItem {
  materialCode: string;
  label: string;
  quantity: number;
  points: number;
}

interface DetectionBanner {
  title: string;
  label: string;
  points: number;
  confidence: number;
  items?: DropItem[];
}

interface HoldingState {
  stillMs: number;
  receivedAt: number;
  requiredMs: number;
}

interface FrameRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface WakeLockLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

interface MaterialInfo {
  label: string;
  points: number;
}

interface DepositResponse {
  accepted: boolean;
  duplicate: boolean;
  deposit: { type: string; label: string; points: number };
  points_earned: number;
  session_id: string;
  session_points: number;
  actuator_status: string;
}

interface StatusResponse {
  accepted_materials?: Array<{ code: string; label: string; points: number }>;
  bin_fill?: { is_full?: boolean };
}

const CAPTURE_INTERVAL_MS = 500;
const DROP_COOLDOWN_MS = 6000;
const CAMERA_WIDTH = 1280;
const CAMERA_HEIGHT = 720;
const FPS_WINDOW_MS = 5000;

interface ZoomCapabilities {
  zoom?: { min: number; max: number; step?: number };
}

type ZoomConstraintSet = MediaTrackConstraintSet & { zoom?: number };

const REAR_CAMERA_PATTERN = /back|rear|environment|wide|ultra|0\.5|tele|macro/i;
const FRONT_CAMERA_PATTERN = /front|user|face/i;
const ULTRA_WIDE_PATTERN = /0\.5|ultra.?wide|ultrawide/i;
const WIDE_PATTERN = /wide/i;

function isRearCamera(device: MediaDeviceInfo) {
  const label = device.label || '';
  if (FRONT_CAMERA_PATTERN.test(label)) return false;
  return REAR_CAMERA_PATTERN.test(label);
}

function rankCamera(device: MediaDeviceInfo) {
  const label = device.label || '';
  if (ULTRA_WIDE_PATTERN.test(label)) return 0;
  if (WIDE_PATTERN.test(label)) return 1;
  if (/back|rear|environment/i.test(label)) return 2;
  return 3;
}

function pickPreferredCamera(devices: MediaDeviceInfo[]) {
  if (devices.length === 0) return null;
  return [...devices].sort((a, b) => rankCamera(a) - rankCamera(b))[0];
}

function formatDeviceLabel(device: MediaDeviceInfo, index: number) {
  return device.label || `Camera ${index + 1}`;
}

async function applyWidestZoom(track: MediaStreamTrack) {
  const capabilities = track.getCapabilities?.() as
    | (MediaTrackCapabilities & ZoomCapabilities)
    | undefined;
  const zoom = capabilities?.zoom;
  if (!zoom || !Number.isFinite(zoom.min)) return;

  const advanced: ZoomConstraintSet[] = [{ zoom: zoom.min }];
  try {
    await track.applyConstraints({ advanced });
  } catch {
    // Some browsers expose zoom but reject the constraint; keep the default lens.
  }
}

const STATUS_META: Record<
  ScannerStatus,
  { label: string; dot: string; pulse?: boolean }
> = {
  starting: { label: 'Starting', dot: 'bg-caution', pulse: true },
  streaming: { label: 'Live', dot: 'bg-intake', pulse: true },
  holding: { label: 'Holding', dot: 'bg-caution', pulse: true },
  dropping: { label: 'Dropping', dot: 'bg-signal', pulse: true },
  cooldown: { label: 'Cooldown', dot: 'bg-caution' },
  standby: { label: 'Standby', dot: 'bg-caution', pulse: true },
  unavailable: { label: 'Offline', dot: 'bg-fault' },
};

function describeCameraError(error: unknown) {
  const name = error instanceof DOMException ? error.name : '';

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera permission was denied. Allow camera access for this page, then retry.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No rear camera was found on this phone.';
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return 'The camera is busy in another app. Close it, then retry.';
  }
  return 'The camera could not be opened on this phone.';
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function boxStyle(bbox: NormalizedBox) {
  const left = clampPercent(bbox.x1 * 100);
  const top = clampPercent(bbox.y1 * 100);
  const right = clampPercent(bbox.x2 * 100);
  const bottom = clampPercent(bbox.y2 * 100);

  return {
    left: `${left}%`,
    top: `${top}%`,
    width: `${Math.max(0, right - left)}%`,
    height: `${Math.max(0, bottom - top)}%`,
  };
}

function newEventId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function ChuteScannerView() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<YoloDetector | null>(null);
  const trackerRef = useRef<ChuteTracker>(new ChuteTracker());
  const materialsRef = useRef<Record<string, MaterialInfo>>({});
  const binFullRef = useRef(false);
  const inferringRef = useRef(false);
  const postingRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const cooldownTimerRef = useRef<number | null>(null);

  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<ScannerStatus>('starting');
  const [message, setMessage] = useState('Starting chute scanner.');
  const [banner, setBanner] = useState<DetectionBanner | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const [lastDetection, setLastDetection] = useState<DetectionBanner | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [cameraLive, setCameraLive] = useState(false);
  const [tracks, setTracks] = useState<TrackOverlay[]>([]);
  const [holding, setHolding] = useState<HoldingState | null>(null);
  const [holdingNow, setHoldingNow] = useState(0);
  const [frameRect, setFrameRect] = useState<FrameRect | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [fps, setFps] = useState(0);
  const [simulated, setSimulated] = useState(false);
  const selectedDeviceIdRef = useRef<string | null>(null);
  const skipAutoPreferRef = useRef(false);
  const frameTimesRef = useRef<number[]>([]);

  // Load the model once for this page.
  useEffect(() => {
    const detector = new YoloDetector();
    const tracker = trackerRef.current;
    detectorRef.current = detector;
    detector
      .load()
      .then(() => setMessage('Detection model ready.'))
      .catch(() => {
        setStatus('unavailable');
        setMessage(
          'The detection model could not load on this device. Check the model asset and reload.',
        );
      });

    return () => {
      detector.dispose();
      detectorRef.current = null;
      tracker.reset();
    };
  }, []);

  // Reference data (materials + bin full) comes from the live backend.
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const res = await api<StatusResponse>('/api/status');
      if (cancelled || !res.success || !res.data) return;
      const map: Record<string, MaterialInfo> = {};
      for (const material of res.data.accepted_materials ?? []) {
        map[material.code] = { label: material.label, points: material.points };
      }
      materialsRef.current = map;
      binFullRef.current = Boolean(res.data.bin_fill?.is_full);
    };

    void load();
    const timer = window.setInterval(load, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const videoElement = videoRef.current;
    let cancelled = false;

    async function startCamera() {
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setStatus('unavailable');
        setMessage('Camera access needs a secure HTTPS connection. Reload this page over HTTPS.');
        return;
      }

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setStatus('unavailable');
        setMessage('Camera API unavailable. Open this page over HTTPS on the scanner phone.');
        return;
      }

      setStatus('starting');
      setMessage('Requesting rear camera access.');
      setCameraLive(false);
      frameTimesRef.current = [];
      setFps(0);

      const deviceId = selectedDeviceIdRef.current;
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: CAMERA_WIDTH },
        height: { ideal: CAMERA_HEIGHT },
      };
      if (deviceId) {
        videoConstraints.deviceId = { exact: deviceId };
      } else {
        videoConstraints.facingMode = { ideal: 'environment' };
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoElement) {
          videoElement.srcObject = stream;
          await videoElement.play().catch(() => undefined);
        }

        setCameraLive(true);
        setStatus('streaming');
        setMessage('Scanning chute on this device.');

        const track = stream.getVideoTracks()[0];
        if (track) await applyWidestZoom(track);

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices();
          if (cancelled) return;

          const inputs = devices.filter((device) => device.kind === 'videoinput');
          setVideoDevices(inputs);

          if (!selectedDeviceIdRef.current) {
            const currentId = track?.getSettings?.().deviceId ?? null;
            const rearDevices = inputs.filter(isRearCamera);
            const preferred = skipAutoPreferRef.current
              ? null
              : pickPreferredCamera(rearDevices);

            if (preferred) {
              selectedDeviceIdRef.current = preferred.deviceId;
              setSelectedDeviceId(preferred.deviceId);
              if (!currentId || preferred.deviceId !== currentId) {
                setAttempt((value) => value + 1);
              }
            } else if (currentId) {
              selectedDeviceIdRef.current = currentId;
              setSelectedDeviceId(currentId);
            }
          }
        }
      } catch (error) {
        if (cancelled) return;
        setCameraLive(false);
        setStatus('unavailable');
        setMessage(describeCameraError(error));

        if (selectedDeviceIdRef.current) {
          selectedDeviceIdRef.current = null;
          skipAutoPreferRef.current = true;
          setSelectedDeviceId(null);
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      setCameraLive(false);
      const stream = streamRef.current;
      streamRef.current = null;
      if (stream) stream.getTracks().forEach((track) => track.stop());
      if (videoElement) videoElement.srcObject = null;
    };
  }, [attempt]);

  useEffect(() => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    const update = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      const videoWidth = video.videoWidth;
      const videoHeight = video.videoHeight;
      if (!width || !height || !videoWidth || !videoHeight) return;

      const scale = Math.min(width / videoWidth, height / videoHeight);
      const renderedWidth = videoWidth * scale;
      const renderedHeight = videoHeight * scale;

      setFrameRect({
        left: (width - renderedWidth) / 2,
        top: (height - renderedHeight) / 2,
        width: renderedWidth,
        height: renderedHeight,
      });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    video.addEventListener('loadedmetadata', update);
    video.addEventListener('loadeddata', update);
    video.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);

    return () => {
      observer.disconnect();
      video.removeEventListener('loadedmetadata', update);
      video.removeEventListener('loadeddata', update);
      video.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, [attempt]);

  useEffect(() => {
    if (!cameraLive) return;

    const ping = () => {
      void api('/api/kiosk/scanner-heartbeat', { method: 'POST' });
    };

    ping();
    const timer = window.setInterval(ping, 5000);

    return () => window.clearInterval(timer);
  }, [cameraLive]);

  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: WakeLockLike };
    let sentinel: WakeLockSentinelLike | null = null;

    const requestWakeLock = async () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible') return;
      try {
        sentinel = await nav.wakeLock.request('screen');
      } catch {
        // Wake lock is a convenience; the scanner still runs without it.
      }
    };

    void requestWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void requestWakeLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (sentinel) void sentinel.release().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!holding) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      setHoldingNow(now);

      const elapsed = holding.stillMs + (now - holding.receivedAt);
      if (elapsed >= holding.requiredMs) {
        setStatus((current) => (current === 'holding' ? 'dropping' : current));
        setMessage((current) =>
          current.startsWith('Hold') ? 'Accepting item...' : current,
        );
      }
    }, 100);

    return () => window.clearInterval(timer);
  }, [holding]);

  const toOverlay = useCallback((track: TrackSnapshot): TrackOverlay => {
    const material = materialsRef.current[track.materialCode];
    return {
      id: track.id,
      materialCode: track.materialCode,
      label: material?.label ?? track.materialCode,
      points: material?.points ?? 0,
      confidence: track.confidence,
      bbox: track.bbox,
      center: track.center,
      stillDurationMs: track.stillDurationMs,
      requiredMs: STILL_REQUIRED_MS,
      seenFrames: track.seenFrames,
      ready: track.ready,
      counted: track.counted,
    };
  }, []);

  const submitReadyItems = useCallback(async (readyItems: TrackSnapshot[]) => {
    if (postingRef.current) return;
    postingRef.current = true;
    setStatus('dropping');
    setMessage('Sending accepted item to the kiosk.');

    const accepted: DropItem[] = [];
    let pointsEarned = 0;
    let simulatedResponse = false;
    let failure: string | null = null;
    let noSession = false;

    for (const item of readyItems) {
      trackerRef.current.markCounted(item.id);

      const res = await api<DepositResponse>('/api/kiosk/deposit', {
        method: 'POST',
        body: JSON.stringify({
          event_id: newEventId(),
          type: item.materialCode,
          confidence: Number(item.confidence.toFixed(3)),
        }),
      });

      if (!res.success || !res.data) {
        trackerRef.current.unmarkCounted(item.id);
        if (res.error?.code === 'NO_ACTIVE_SESSION') {
          noSession = true;
        } else {
          failure = res.error?.message ?? 'The kiosk could not accept the item.';
        }
        break;
      }

      simulatedResponse = simulatedResponse || res.data.actuator_status === 'simulated';
      pointsEarned += res.data.points_earned;

      const existing = accepted.find(
        (entry) => entry.materialCode === res.data?.deposit.type,
      );
      if (existing) {
        existing.quantity += 1;
        existing.points += res.data.points_earned;
      } else {
        accepted.push({
          materialCode: res.data.deposit.type,
          label: res.data.deposit.label,
          quantity: 1,
          points: res.data.points_earned,
        });
      }
    }

    postingRef.current = false;

    if (noSession) {
      setHolding(null);
      setDropError(null);
      setStatus('standby');
      setMessage('Standby — waiting for a kiosk session.');
      return;
    }

    if (failure) {
      setHolding(null);
      setDropError(failure);
      setStatus('streaming');
      setMessage('The item was not accepted. It will retry while it stays still.');
      return;
    }

    if (accepted.length === 0) {
      setHolding(null);
      setStatus('streaming');
      setMessage('Scanning chute on this device.');
      return;
    }

    setSimulated(simulatedResponse);
    setDropError(null);
    setHolding(null);

    const quantity = accepted.reduce((sum, item) => sum + item.quantity, 0);
    const bannerData: DetectionBanner = {
      title: simulatedResponse ? 'Simulated drop' : 'Dropped',
      label:
        accepted.length === 1
          ? accepted[0].label
          : `${quantity} ${quantity === 1 ? 'item' : 'items'}`,
      points: pointsEarned,
      confidence: 0,
      items: accepted,
    };

    cooldownUntilRef.current = Date.now() + DROP_COOLDOWN_MS;
    setBanner(bannerData);
    setLastDetection(bannerData);
    setStatus('dropping');
    setMessage(
      simulatedResponse
        ? 'Simulated drop confirmed. Cooling down.'
        : 'Drop queued for the bin. Cooling down.',
    );

    if (cooldownTimerRef.current) {
      window.clearTimeout(cooldownTimerRef.current);
    }
    cooldownTimerRef.current = window.setTimeout(() => {
      cooldownTimerRef.current = null;
      setBanner(null);
      setTracks([]);
      setStatus('streaming');
      setMessage('Scanning chute on this device.');
    }, DROP_COOLDOWN_MS);
  }, []);

  const processFrame = useCallback(async () => {
    if (inferringRef.current || postingRef.current) return;
    if (Date.now() < cooldownUntilRef.current) return;
    if (document.visibilityState === 'hidden') return;

    const video = videoRef.current;
    const detector = detectorRef.current;
    if (!video || !detector || video.readyState < 2 || !video.videoWidth) return;

    inferringRef.current = true;

    try {
      const detections = await detector.detect(video);
      const now = Date.now();
      const { tracks: snapshotTracks, readyItems } = trackerRef.current.update(
        detections,
        now,
      );

      setSentCount((count) => count + 1);

      const frameNow = performance.now();
      const frameTimes = frameTimesRef.current;
      frameTimes.push(frameNow);
      while (frameTimes.length > 0 && frameNow - frameTimes[0] > FPS_WINDOW_MS) {
        frameTimes.shift();
      }
      if (frameTimes.length > 1) {
        const span = frameNow - frameTimes[0];
        setFps(((frameTimes.length - 1) * 1000) / span);
      } else {
        setFps(0);
      }

      setTracks(snapshotTracks.map(toOverlay));

      if (binFullRef.current) {
        setHolding(null);
        setDropError('Bin is full — the item was not accepted. Wait for collection.');
        setStatus('streaming');
        setMessage('Bin is full. Item not accepted.');
        return;
      }

      if (readyItems.length > 0) {
        await submitReadyItems(readyItems);
        return;
      }

      if (snapshotTracks.length === 0) {
        setHolding(null);
        setDropError(null);
        setStatus('streaming');
        setMessage('Scanning chute on this device.');
        return;
      }

      const maxStillMs = snapshotTracks.reduce(
        (max, track) => Math.max(max, track.stillDurationMs),
        0,
      );
      const receivedAt = Date.now();

      setDropError(null);
      setHolding({
        stillMs: maxStillMs,
        receivedAt,
        requiredMs: STILL_REQUIRED_MS,
      });
      setHoldingNow(receivedAt);
      setStatus('holding');
      setMessage('Hold the item still.');
    } catch {
      setStatus('unavailable');
      setMessage('The detection model stopped responding. Reload the scanner.');
    } finally {
      inferringRef.current = false;
    }
  }, [submitReadyItems, toOverlay]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void processFrame();
    }, CAPTURE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [processFrame]);

  useEffect(() => {
    return () => {
      if (cooldownTimerRef.current) {
        window.clearTimeout(cooldownTimerRef.current);
      }
    };
  }, []);

  const meta = STATUS_META[status];
  const unavailable = status === 'unavailable';
  const holdingElapsedMs = holding
    ? holding.stillMs + (holdingNow - holding.receivedAt)
    : 0;
  const holdingProgress = holding
    ? clampPercent((holdingElapsedMs / holding.requiredMs) * 100)
    : 0;
  const rearCameras = videoDevices.filter(isRearCamera);
  const lensCameras = rearCameras.length > 0 ? rearCameras : videoDevices;
  const showLensPicker = lensCameras.length > 1;
  const lensValue = selectedDeviceId ?? lensCameras[0]?.deviceId ?? '';

  return (
    <div className="relative h-dvh min-h-dvh overflow-hidden bg-ink text-white">
      <div ref={containerRef} className="absolute inset-0 overflow-hidden">
        <div
          className={frameRect ? 'absolute' : 'absolute inset-0'}
          style={
            frameRect
              ? {
                  left: frameRect.left,
                  top: frameRect.top,
                  width: frameRect.width,
                  height: frameRect.height,
                }
              : undefined
          }
        >
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            aria-label="Chute camera preview"
            className="h-full w-full object-contain"
          />

          <div className="pointer-events-none absolute inset-0">
            {tracks.map((track) => {
              const tone = track.counted
                ? 'border-muted'
                : track.ready
                  ? 'border-intake'
                  : 'border-caution';
              const timer = track.counted
                ? 'COUNTED'
                : track.ready
                  ? 'READY'
                  : `${(track.stillDurationMs / 1000).toFixed(1)}s / 3.0s`;

              return (
                <div
                  key={track.id}
                  className={`absolute border-2 ${tone}`}
                  style={boxStyle(track.bbox)}
                >
                  <span className="absolute left-0 top-0 bg-ink/85 px-1 py-0.5 font-data text-[10px] uppercase tracking-[0.08em] text-white">
                    {track.label} · {Math.round(track.confidence * 100)}%
                  </span>
                  <span className="absolute bottom-0 left-0 bg-ink/85 px-1 py-0.5 font-data text-[10px] uppercase tracking-[0.08em] text-white">
                    {timer}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
        <header className="flex flex-wrap items-center justify-between gap-2 bg-ink/75 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2">
            <span className="font-display text-sm font-extrabold uppercase tracking-[0.04em] text-white">
              Smart Trash Bin
            </span>
            <span aria-hidden className="h-3 w-px bg-white/40" />
            <span className="font-data text-[10px] uppercase tracking-[0.2em] text-white/70">
              Chute scanner
            </span>
          </div>

          <span className="flex items-center gap-3">
            {simulated && (
              <span className="border border-caution px-2 py-0.5 font-data text-[10px] uppercase tracking-[0.16em] text-caution">
                Simulated hardware
              </span>
            )}
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className={`h-2 w-2 rounded-full ${meta.dot} ${meta.pulse ? 'status-breathe' : ''}`}
              />
              <span className="font-data text-[10px] uppercase tracking-[0.16em] text-white">
                {meta.label}
              </span>
            </span>
          </span>
        </header>

        <div className="flex flex-col items-stretch gap-3 px-4 pb-4 sm:px-6 sm:pb-6">
          {banner && (
            <div
              role="status"
              aria-live="assertive"
              className="border-4 border-intake bg-intake px-5 py-6 text-center text-ink"
            >
              <p className="font-data text-xs uppercase tracking-[0.28em]">
                {banner.title}
              </p>
              <p className="mt-2 font-display text-3xl font-extrabold leading-tight sm:text-4xl">
                {banner.label}
              </p>
              {banner.items && banner.items.length > 0 && (
                <ul className="mx-auto mt-3 max-w-sm space-y-1 border-t border-ink/20 pt-3">
                  {banner.items.map((item) => (
                    <li
                      key={item.materialCode}
                      className="flex items-center justify-between gap-4 font-data text-xs uppercase tracking-[0.12em]"
                    >
                      <span>
                        {item.quantity}× {item.label}
                      </span>
                      <span>+{item.points} pts</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 font-display text-2xl font-bold">
                +{banner.points} pts
              </p>
              <p className="mt-2 font-data text-[10px] uppercase tracking-[0.16em]">
                {banner.title === 'Simulated drop'
                  ? 'Simulated · cooling down'
                  : 'Drop queued · cooling down'}
              </p>
            </div>
          )}

          {!banner && dropError && (
            <div
              role="status"
              aria-live="assertive"
              className="border-2 border-caution bg-ink/90 px-5 py-4 text-white"
            >
              <p className="font-data text-xs uppercase tracking-[0.24em] text-caution">
                Not accepted
              </p>
              <p className="mt-1 text-sm leading-relaxed text-white/90">
                {dropError}
              </p>
            </div>
          )}

          {!banner && !dropError && holding && status === 'holding' && (
            <div className="border-2 border-caution bg-ink/90 px-5 py-4 text-white">
              <div className="flex items-center justify-between gap-3">
                <p className="font-data text-xs uppercase tracking-[0.24em] text-caution">
                  Hold still
                </p>
                <p className="font-data text-xs uppercase tracking-[0.16em] text-white">
                  {(Math.min(holdingElapsedMs, holding.requiredMs) / 1000).toFixed(1)}s
                  {' / '}
                  {(holding.requiredMs / 1000).toFixed(1)}s
                </p>
              </div>
              <div className="mt-2 h-2 w-full bg-white/15">
                <div
                  className="h-full bg-caution transition-[width] duration-100"
                  style={{ width: `${holdingProgress}%` }}
                />
              </div>
              <p className="mt-2 text-sm leading-relaxed text-white/80">
                Keep the item inside the chute without moving it.
              </p>
            </div>
          )}

          {!banner && !dropError && status === 'dropping' && (
            <div className="border-2 border-signal bg-ink/90 px-5 py-4 text-white">
              <p className="font-data text-xs uppercase tracking-[0.24em] text-signal">
                Dropping
              </p>
              <p className="mt-1 font-display text-xl font-bold">
                Accepting item...
              </p>
            </div>
          )}

          {status === 'standby' && !banner && !dropError && (
            <div className="border-2 border-caution bg-caution px-5 py-4 text-ink">
              <p className="font-data text-xs uppercase tracking-[0.24em]">
                Standby
              </p>
              <p className="mt-1 font-display text-xl font-bold">
                Waiting for kiosk session
              </p>
            </div>
          )}

          <div className="border border-white/25 bg-ink/85 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <p className="font-data text-[10px] uppercase tracking-[0.2em] text-white/60">
                Diagnostics
              </p>
              <p className="font-data text-[10px] uppercase tracking-[0.16em] text-white/80">
                {sentCount} inferences · {fps.toFixed(1)} fps
              </p>
            </div>
            {showLensPicker && (
              <label className="pointer-events-auto mt-3 flex items-center justify-between gap-3 border-t border-white/15 pt-3">
                <span className="font-data text-[10px] uppercase tracking-[0.16em] text-white/60">
                  Lens
                </span>
                <select
                  value={lensValue}
                  onChange={(event) => {
                    const nextId = event.target.value || null;
                    selectedDeviceIdRef.current = nextId;
                    skipAutoPreferRef.current = false;
                    setSelectedDeviceId(nextId);
                    setAttempt((value) => value + 1);
                  }}
                  className="min-w-0 flex-1 border border-white/30 bg-ink px-2 py-1 font-data text-[11px] uppercase tracking-[0.08em] text-white"
                >
                  {lensCameras.map((device, index) => (
                    <option key={device.deviceId} value={device.deviceId}>
                      {formatDeviceLabel(device, index)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="mt-2 text-sm leading-relaxed text-white/90">{message}</p>
            <p className="mt-1 font-data text-[10px] uppercase tracking-[0.14em] text-white/60">
              {lastDetection
                ? `Last accepted · ${lastDetection.label} +${lastDetection.points} pts`
                : 'No item accepted yet'}
            </p>
          </div>
        </div>
      </div>

      {unavailable && (
        <div className="absolute inset-0 flex items-center justify-center bg-ink/85 p-4">
          <div className="w-full max-w-md border border-fault bg-ink p-6 text-white">
            <p className="font-data text-[10px] uppercase tracking-[0.2em] text-fault">
              Scanner offline
            </p>
            <p className="mt-3 text-sm leading-relaxed text-white/80">{message}</p>
            <button
              type="button"
              onClick={() => {
                setStatus('starting');
                setMessage('Retrying camera.');
                setAttempt((value) => value + 1);
              }}
              className="mt-5 flex h-12 w-full items-center justify-center border border-white bg-white px-4 font-display text-sm font-semibold text-ink hover:bg-zinc-200"
            >
              Retry camera
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
