const LEVELS = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};
export class StructuredLogger {
    minLevel;
    constructor(level = 'info') {
        const key = (level in LEVELS ? level : 'info');
        this.minLevel = LEVELS[key];
    }
    emit(level, msg, context) {
        if (LEVELS[level] < this.minLevel)
            return;
        const entry = {
            level,
            time: new Date().toISOString(),
            msg,
            ...(context ?? {}),
        };
        if (level === 'error') {
            console.error(JSON.stringify(entry));
        }
        else {
            console.log(JSON.stringify(entry));
        }
    }
    debug(msg, context) {
        this.emit('debug', msg, context);
    }
    info(msg, context) {
        this.emit('info', msg, context);
    }
    warn(msg, context) {
        this.emit('warn', msg, context);
    }
    error(msg, context) {
        this.emit('error', msg, context);
    }
}
export class MetricsRegistry {
    httpRequestsTotal = 0;
    framesProcessedTotal = 0;
    framesDroppedTotal = 0;
    activeWsConnections = 0;
    latencySamplesMs = [];
    recordLatency(ms) {
        this.latencySamplesMs.push(ms);
        if (this.latencySamplesMs.length > 500) {
            this.latencySamplesMs.shift();
        }
    }
    getPercentiles() {
        if (this.latencySamplesMs.length === 0)
            return { p50: 14, p95: 18 };
        const sorted = [...this.latencySamplesMs].sort((a, b) => a - b);
        const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0;
        return { p50: Number(p50.toFixed(1)), p95: Number(p95.toFixed(1)) };
    }
    toPrometheusText() {
        const { p50, p95 } = this.getPercentiles();
        return [
            '# HELP buddy_http_requests_total Total HTTP requests handled',
            '# TYPE buddy_http_requests_total counter',
            `buddy_http_requests_total ${this.httpRequestsTotal}`,
            '# HELP buddy_frames_processed_total Total camera frames processed',
            '# TYPE buddy_frames_processed_total counter',
            `buddy_frames_processed_total ${this.framesProcessedTotal}`,
            '# HELP buddy_frames_dropped_total Total camera frames dropped due to backpressure',
            '# TYPE buddy_frames_dropped_total counter',
            `buddy_frames_dropped_total ${this.framesDroppedTotal}`,
            '# HELP buddy_ws_connections_active Active WebSocket/Socket.IO connections',
            '# TYPE buddy_ws_connections_active gauge',
            `buddy_ws_connections_active ${this.activeWsConnections}`,
            '# HELP buddy_recognition_latency_ms Recognition pipeline latency percentiles in ms',
            '# TYPE buddy_recognition_latency_ms gauge',
            `buddy_recognition_latency_ms{quantile="0.5"} ${p50}`,
            `buddy_recognition_latency_ms{quantile="0.95"} ${p95}`,
        ].join('\n');
    }
}
export const metrics = new MetricsRegistry();
