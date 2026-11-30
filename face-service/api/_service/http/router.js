import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { URL, fileURLToPath } from 'node:url';
const ROUTER_DIR = path.dirname(fileURLToPath(import.meta.url));
import { metrics } from "../utils/logger.js";
import { signJwt, verifyJwt, verifyPassword } from "../utils/jwt.js";
import { renderTemplate } from "../providers/notifier.provider.js";
import { openApiSpec, swaggerHtml } from "../docs/openapi.js";
import { parseResumeDocument } from "../utils/resumeParser.js";
import { classifyDistance, cosineDistance } from "../utils/vectorMath.js";
import { parseMultipartBuffer } from "./multipart.js";
import { HttpError, requireString, validateCameraBody, validateCreateCandidateBody, validateCreateEmployeeBody, validateLoginBody, validateNotifyBody, } from "./validation.js";
class SlidingRateLimiter {
    hits = new Map();
    windowMs;
    maxHits;
    constructor(windowMs, maxHits) {
        this.windowMs = windowMs;
        this.maxHits = maxHits;
    }
    allow(ip) {
        const now = Date.now();
        const arr = (this.hits.get(ip) ?? []).filter((t) => now - t < this.windowMs);
        if (arr.length >= this.maxHits) {
            this.hits.set(ip, arr);
            return false;
        }
        arr.push(now);
        this.hits.set(ip, arr);
        return true;
    }
}
function readRawBody(req, maxBytes = 10 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
                reject(new HttpError(413, 'Payload exceeds maximum allowed size'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}
function applySecurityHeaders(req, res, config) {
    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.includes(origin) || config.corsOrigins.includes('*'))) {
        res.setHeader('Access-Control-Allow-Origin', origin);
    }
    else {
        res.setHeader('Access-Control-Allow-Origin', config.corsOrigins[0] ?? '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}
function sendJson(res, statusCode, data) {
    const body = JSON.stringify(data);
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
}
function authenticate(req, config) {
    const auth = req.headers.authorization ?? '';
    if (!auth.startsWith('Bearer ')) {
        throw new HttpError(401, 'Authentication required: missing Bearer token');
    }
    const token = auth.slice(7).trim();
    try {
        return verifyJwt(token, config.jwtSecret);
    }
    catch (err) {
        throw new HttpError(401, err instanceof Error ? err.message : 'Invalid token');
    }
}
function requireRole(user, allowed) {
    if (!allowed.includes(user.role)) {
        throw new HttpError(403, `Forbidden: requires role ${allowed.join(' or ')}`);
    }
}
export function createRequestHandler(ctx) {
    const limiter = new SlidingRateLimiter(ctx.config.rateLimitWindowMs, ctx.config.rateLimitMax);
    return async function handleRequest(req, res) {
        const startMs = performance.now();
        metrics.httpRequestsTotal += 1;
        applySecurityHeaders(req, res, ctx.config);
        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }
        const clientIp = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'local');
        if (!limiter.allow(clientIp)) {
            sendJson(res, 429, { error: 'Rate limit exceeded. Try again shortly.' });
            return;
        }
        try {
            const parsedUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
            const pathname = parsedUrl.pathname;
            const method = req.method ?? 'GET';
            // Static uploaded images & candidate resumes
            const effectivePath = pathname.startsWith('/api/uploads/') ? pathname.slice(4) : pathname;
            if (method === 'GET' && effectivePath.startsWith('/uploads/')) {
                const rel = decodeURIComponent(effectivePath.replace(/^\/uploads\/?/, ''));
                const safeRel = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
                const fullPath = path.join(ctx.config.storageLocalDir, safeRel);
                if (!fullPath.startsWith(ctx.config.storageLocalDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
                    throw new HttpError(404, 'File not found');
                }
                const ext = path.extname(fullPath).toLowerCase();
                const mimeMap = {
                    '.png': 'image/png',
                    '.webp': 'image/webp',
                    '.jpg': 'image/jpeg',
                    '.jpeg': 'image/jpeg',
                    '.pdf': 'application/pdf',
                    '.txt': 'text/plain; charset=utf-8',
                    '.doc': 'application/msword',
                    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                };
                res.writeHead(200, { 'Content-Type': mimeMap[ext] ?? 'application/octet-stream' });
                fs.createReadStream(fullPath).pipe(res);
                return;
            }
            // Observability & OpenAPI
            if (method === 'GET' && (pathname === '/health' || pathname === '/api/health')) {
                const faceHealth = await ctx.faceProvider.healthCheck();
                const recMetrics = ctx.recognition?.getHealthMetrics() ?? { p50: 14, p95: 18, cachedEmbeddings: 0 };
                return sendJson(res, 200, {
                    status: 'ok',
                    version: '2.4.3',
                    features: ['confirmations', 'public-register', 'resume-storage'],
                    companyName: ctx.config.companyName,
                    dbDriver: ctx.config.dbDriver,
                    faceProvider: faceHealth,
                    notifierProvider: ctx.config.notifierProvider,
                    latency: { p50: recMetrics.p50, p95: recMetrics.p95 },
                    cachedEmbeddings: recMetrics.cachedEmbeddings,
                });
            }
            if (method === 'GET' && (pathname === '/metrics' || pathname === '/api/metrics')) {
                res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
                res.end(metrics.toPrometheusText());
                return;
            }
            if (method === 'GET' && pathname === '/api/openapi.json') {
                return sendJson(res, 200, openApiSpec);
            }
            if (method === 'GET' && pathname === '/api/docs') {
                res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(swaggerHtml('/api/openapi.json'));
                return;
            }
            // Parse body for non-GET requests
            let jsonBody = {};
            let multipartFiles = {};
            let multipartFields = {};
            if (method !== 'GET' && method !== 'DELETE') {
                const ct = String(req.headers['content-type'] ?? '');
                const preParsed = req.body;
                if (req.readableEnded && preParsed !== undefined) {
                    if (Buffer.isBuffer(preParsed)) {
                        jsonBody = JSON.parse(preParsed.toString('utf8'));
                    }
                    else if (typeof preParsed === 'string' && preParsed.length > 0) {
                        jsonBody = JSON.parse(preParsed);
                    }
                    else if (typeof preParsed === 'object' && preParsed !== null) {
                        jsonBody = preParsed;
                    }
                }
                else {
                    const raw = await readRawBody(req);
                    if (ct.includes('multipart/form-data')) {
                        const parsed = parseMultipartBuffer(raw, ct);
                        multipartFields = parsed.fields;
                        multipartFiles = parsed.files;
                        jsonBody = { ...parsed.fields };
                    }
                    else if (raw.length > 0) {
                        try {
                            jsonBody = JSON.parse(raw.toString('utf8'));
                        }
                        catch {
                            throw new HttpError(400, 'Invalid JSON body');
                        }
                    }
                }
            }
            // ------------------------------------------------------------------
            // Auth
            // ------------------------------------------------------------------
            if (method === 'POST' && pathname === '/api/auth/login') {
                const creds = validateLoginBody(jsonBody);
                const user = await ctx.repo.findUserByEmail(creds.email);
                if (!user || !user.is_active || !verifyPassword(creds.password, user.password_hash)) {
                    throw new HttpError(401, 'Invalid email or password');
                }
                const token = signJwt({ sub: user.id, email: user.email, fullName: user.full_name, role: user.role }, ctx.config.jwtSecret, ctx.config.jwtExpiresInSeconds);
                await ctx.repo.writeAuditLog({
                    actor_id: user.id,
                    actor_role: user.role,
                    action: 'LOGIN',
                    resource_type: 'auth',
                    resource_id: user.email,
                    metadata: {},
                });
                return sendJson(res, 200, {
                    token,
                    user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role },
                });
            }
            // Static client SPA (built client/dist or zero-dep service/public fallback)
            if (method === 'GET' && !pathname.startsWith('/api/') && pathname !== '/health' && pathname !== '/metrics') {
                const clientDist = path.resolve(ROUTER_DIR, '..', '..', '..', 'client', 'dist');
                const fallbackPublic = path.resolve(ROUTER_DIR, '..', '..', 'public');
                const staticRoot = fs.existsSync(path.join(clientDist, 'index.html')) ? clientDist : fallbackPublic;
                const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
                let targetFile = path.join(staticRoot, rel);
                if (!fs.existsSync(targetFile) || fs.statSync(targetFile).isDirectory()) {
                    targetFile = path.join(staticRoot, 'index.html');
                }
                if (targetFile.startsWith(staticRoot) && fs.existsSync(targetFile)) {
                    const ext = path.extname(targetFile).toLowerCase();
                    const mimeMap = {
                        '.html': 'text/html; charset=utf-8',
                        '.js': 'application/javascript; charset=utf-8',
                        '.css': 'text/css; charset=utf-8',
                        '.svg': 'image/svg+xml',
                        '.png': 'image/png',
                    };
                    res.writeHead(200, { 'Content-Type': mimeMap[ext] ?? 'application/octet-stream' });
                    fs.createReadStream(targetFile).pipe(res);
                    return;
                }
            }
            // ------------------------------------------------------------------
            // Public Candidate Self-Registration & Google Form Webhook
            // (No staff JWT required; rate-limited + input-validated)
            // ------------------------------------------------------------------
            if (method === 'POST' && pathname === '/api/public/candidates/parse-resume') {
                const parsed = parseResumePayload(multipartFiles, jsonBody);
                return sendJson(res, 200, parsed);
            }
            if (method === 'POST' && pathname === '/api/public/candidates/register') {
                const valid = validateCreateCandidateBody(jsonBody);
                const result = await registerAndEnrollCandidate(ctx, valid, multipartFiles, jsonBody, {
                    actorId: 'public-candidate-form',
                    actorRole: 'public',
                    action: 'CANDIDATE_PUBLIC_REGISTER',
                    source: String(jsonBody.source ?? 'public-web-form'),
                });
                return sendJson(res, 201, {
                    ...result,
                    confirmationMessage: 'Thank you for completing your BUDDY shortlisted candidate registration. Your information has been successfully submitted. Our HR team will contact you regarding the next steps.',
                });
            }
            if (method === 'POST' && pathname === '/api/integrations/google-form-webhook') {
                const configuredSecret = process.env.GOOGLE_FORM_WEBHOOK_SECRET;
                if (configuredSecret) {
                    const provided = String(req.headers['x-webhook-secret'] ?? '');
                    if (provided !== configuredSecret) {
                        throw new HttpError(401, 'Invalid webhook secret');
                    }
                }
                const normalizedBody = {
                    ...jsonBody,
                    full_name: jsonBody.full_name ?? jsonBody['Full Name'],
                    email: jsonBody.email ?? jsonBody['Email Address'],
                    phone: jsonBody.phone ?? jsonBody['Mobile Number'],
                    position_applied: jsonBody.position_applied ?? jsonBody['Applied Position / Post'],
                    current_address: jsonBody.current_address ?? jsonBody['Current Address'],
                    date_of_birth: jsonBody.date_of_birth ?? jsonBody['Date of Birth'],
                };
                const valid = validateCreateCandidateBody(normalizedBody);
                const result = await registerAndEnrollCandidate(ctx, valid, multipartFiles, normalizedBody, {
                    actorId: 'google-form-webhook',
                    actorRole: 'integration',
                    action: 'CANDIDATE_GOOGLE_FORM_SYNC',
                    source: 'google-form-webhook',
                });
                return sendJson(res, 201, result);
            }
            // All /api/* endpoints below require valid JWT
            if (!pathname.startsWith('/api/')) {
                throw new HttpError(404, `Not found: ${method} ${pathname}`);
            }
            const actor = authenticate(req, ctx.config);
            if (method === 'GET' && pathname === '/api/auth/me') {
                return sendJson(res, 200, { user: actor });
            }
            if (method === 'GET' && pathname === '/api/stats/today') {
                const stats = await ctx.repo.getStatsToday();
                return sendJson(res, 200, stats);
            }
            // ------------------------------------------------------------------
            // Cameras
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/cameras') {
                return sendJson(res, 200, { items: await ctx.repo.listCameras() });
            }
            if (method === 'POST' && pathname === '/api/cameras') {
                requireRole(actor, ['admin']);
                const valid = validateCameraBody(jsonBody);
                const cam = await ctx.repo.upsertCamera(valid);
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'CAMERA_UPSERT',
                    resource_type: 'camera',
                    resource_id: cam.id,
                    metadata: { name: cam.name },
                });
                return sendJson(res, 201, cam);
            }
            // ------------------------------------------------------------------
            // Employees & Enrollment
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/employees') {
                const search = parsedUrl.searchParams.get('search') ?? undefined;
                const department = parsedUrl.searchParams.get('department') ?? undefined;
                const items = await ctx.repo.listEmployees({ search, department });
                return sendJson(res, 200, { items });
            }
            if (method === 'POST' && pathname === '/api/employees') {
                requireRole(actor, ['admin', 'staff']);
                const valid = validateCreateEmployeeBody(jsonBody);
                const emp = await ctx.repo.createEmployee(valid);
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'EMPLOYEE_CREATE',
                    resource_type: 'employee',
                    resource_id: emp.id,
                    metadata: { employee_code: emp.employee_code },
                });
                return sendJson(res, 201, emp);
            }
            const empEnrollMatch = pathname.match(/^\/api\/employees\/([^/]+)\/enroll$/);
            if (method === 'POST' && empEnrollMatch) {
                requireRole(actor, ['admin', 'staff']);
                const empId = decodeURIComponent(empEnrollMatch[1]);
                const existing = await ctx.repo.getEmployeeById(empId);
                if (!existing)
                    throw new HttpError(404, 'Employee not found');
                const photoBuf = extractImageBuffer(multipartFiles.photo?.[0]?.buffer, jsonBody.imageBase64);
                const stored = await ctx.storageProvider.saveImage(photoBuf, 'employees', existing.employee_code);
                const faces = await ctx.faceProvider.embed(photoBuf);
                if (faces.length === 0)
                    throw new HttpError(422, 'No valid face detected in uploaded photo');
                const bestFace = faces[0];
                if (bestFace.quality_score < ctx.config.minQuality) {
                    throw new HttpError(422, `Face quality score (${bestFace.quality_score}) below minimum ${ctx.config.minQuality}`);
                }
                const updated = await ctx.repo.saveEmployeeEmbedding(empId, bestFace.embedding, stored.url);
                ctx.recognition?.invalidateCache();
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'EMPLOYEE_ENROLL_FACE',
                    resource_type: 'employee',
                    resource_id: empId,
                    metadata: { quality: bestFace.quality_score, photoUrl: stored.url },
                });
                return sendJson(res, 200, {
                    employee: updated,
                    quality: {
                        quality_score: bestFace.quality_score,
                        sharpness_score: bestFace.sharpness_score,
                        yaw_degrees: bestFace.yaw_degrees,
                        pitch_degrees: bestFace.pitch_degrees,
                        illumination_score: bestFace.illumination_score,
                    },
                });
            }
            const empIdMatch = pathname.match(/^\/api\/employees\/([^/]+)$/);
            if (empIdMatch) {
                const empId = decodeURIComponent(empIdMatch[1]);
                if (method === 'GET') {
                    const emp = await ctx.repo.getEmployeeById(empId);
                    if (!emp)
                        throw new HttpError(404, 'Employee not found');
                    const logs = await ctx.repo.listAttendance({ employeeId: empId });
                    return sendJson(res, 200, { employee: emp, attendance: logs });
                }
                if (method === 'PATCH') {
                    requireRole(actor, ['admin']);
                    const updated = await ctx.repo.updateEmployee(empId, jsonBody);
                    if (!updated)
                        throw new HttpError(404, 'Employee not found');
                    ctx.recognition?.invalidateCache();
                    return sendJson(res, 200, updated);
                }
                if (method === 'DELETE') {
                    requireRole(actor, ['admin']);
                    const ok = await ctx.repo.deleteEmployee(empId);
                    if (!ok)
                        throw new HttpError(404, 'Employee not found');
                    ctx.recognition?.invalidateCache();
                    return sendJson(res, 200, { deleted: true, id: empId });
                }
            }
            // ------------------------------------------------------------------
            // Attendance
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/attendance') {
                const date = parsedUrl.searchParams.get('date') ?? undefined;
                const employeeId = parsedUrl.searchParams.get('employeeId') ?? undefined;
                const items = await ctx.repo.listAttendance({ date, employeeId });
                return sendJson(res, 200, { items });
            }
            // ------------------------------------------------------------------
            // Candidates, Enrollment, Notifications & Status
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/candidates') {
                const search = parsedUrl.searchParams.get('search') ?? undefined;
                const status = parsedUrl.searchParams.get('status') ?? undefined;
                const date = parsedUrl.searchParams.get('date') ?? undefined;
                const page = Number(parsedUrl.searchParams.get('page') ?? 1);
                const limit = Number(parsedUrl.searchParams.get('limit') ?? 20);
                const result = await ctx.repo.listCandidates({ search, status, date, page, limit });
                return sendJson(res, 200, result);
            }
            if (method === 'POST' && pathname === '/api/candidates/parse-resume') {
                requireRole(actor, ['admin', 'staff']);
                return sendJson(res, 200, parseResumePayload(multipartFiles, jsonBody));
            }
            if (method === 'POST' && pathname === '/api/candidates') {
                requireRole(actor, ['admin', 'staff']);
                const valid = validateCreateCandidateBody(jsonBody);
                const result = await registerAndEnrollCandidate(ctx, valid, multipartFiles, jsonBody, {
                    actorId: actor.sub,
                    actorRole: actor.role,
                    action: 'CANDIDATE_CREATE',
                    source: 'hr-dashboard',
                });
                return sendJson(res, 201, result);
            }
            const candResumeMatch = pathname.match(/^\/api\/candidates\/([^/]+)\/resume$/);
            if (method === 'POST' && candResumeMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candId = decodeURIComponent(candResumeMatch[1]);
                let candidate = await ctx.repo.getCandidateById(candId);
                if (!candidate)
                    throw new HttpError(404, 'Candidate not found');
                let resumeBuf = multipartFiles.resume?.[0]?.buffer ?? null;
                const origName = multipartFiles.resume?.[0]?.originalname ?? String(jsonBody.filename ?? 'resume.pdf');
                const origMime = multipartFiles.resume?.[0]?.mimetype ?? String(jsonBody.mimeType ?? '');
                if (!resumeBuf && typeof jsonBody.fileBase64 === 'string' && jsonBody.fileBase64.length > 0) {
                    const cleaned = jsonBody.fileBase64.replace(/^data:[^;]+;base64,/, '');
                    resumeBuf = Buffer.from(cleaned, 'base64');
                }
                if (!resumeBuf || resumeBuf.length === 0) {
                    throw new HttpError(400, 'Resume file or fileBase64 is required');
                }
                const parsedResume = parseResumeDocument(resumeBuf, origName, origMime);
                const storedDoc = await ctx.storageProvider.saveDocument(resumeBuf, 'resumes', candidate.candidate_code, origName);
                if (!candidate.has_embedding && parsedResume.caughtPhotoBuffer) {
                    const storedPic = await ctx.storageProvider.saveImage(parsedResume.caughtPhotoBuffer, 'candidates', candidate.candidate_code);
                    const faces = await ctx.faceProvider.embed(parsedResume.caughtPhotoBuffer);
                    if (faces.length > 0) {
                        const enrolled = await ctx.repo.saveCandidateEmbedding(candidate.id, faces[0].embedding, storedPic.url);
                        if (enrolled)
                            candidate = enrolled;
                        ctx.recognition?.invalidateCache();
                    }
                }
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'CANDIDATE_RESUME_ATTACH',
                    resource_type: 'candidate',
                    resource_id: candidate.id,
                    metadata: {
                        resume_filename: parsedResume.filename,
                        resume_url: storedDoc.url,
                        resume_text: parsedResume.extractedText || null,
                        detected_skills: parsedResume.detected.skills,
                    },
                });
                return sendJson(res, 200, {
                    candidate,
                    resumeUrl: storedDoc.url,
                    resumeText: parsedResume.extractedText,
                    detectedSkills: parsedResume.detected.skills,
                });
            }
            const candCompareMatch = pathname.match(/^\/api\/candidates\/([^/]+)\/compare-live$/);
            if (method === 'POST' && candCompareMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candId = decodeURIComponent(candCompareMatch[1]);
                const candidate = await ctx.repo.getCandidateById(candId);
                if (!candidate)
                    throw new HttpError(404, 'Candidate not found');
                const refEmbedding = await ctx.repo.getCandidateEmbeddingById(candId);
                if (!refEmbedding) {
                    throw new HttpError(422, 'Candidate has no enrolled resume/reference picture yet. Upload a resume with photo or enroll a photo first.');
                }
                let liveBuf = multipartFiles.livePhoto?.[0]?.buffer ?? null;
                if (!liveBuf && typeof jsonBody.snapshotUrl === 'string' && /^https?:\/\//i.test(jsonBody.snapshotUrl.trim())) {
                    const camRes = await fetch(jsonBody.snapshotUrl.trim(), { signal: AbortSignal.timeout(4000) });
                    if (!camRes.ok)
                        throw new HttpError(502, `IP camera returned HTTP ${camRes.status}`);
                    liveBuf = Buffer.from(await camRes.arrayBuffer());
                }
                if (!liveBuf) {
                    liveBuf = extractImageBuffer(undefined, jsonBody.imageBase64);
                }
                const storedLive = await ctx.storageProvider.saveImage(liveBuf, 'snapshots', `LIVE_${candidate.candidate_code}`);
                const faces = await ctx.faceProvider.embed(liveBuf);
                if (faces.length === 0)
                    throw new HttpError(422, 'No face detected in live picture');
                const liveFace = faces[0];
                const dist = cosineDistance(liveFace.embedding, refEmbedding);
                const band = classifyDistance(dist, ctx.config.matchThreshold, ctx.config.unknownThreshold);
                const verified = band === 'match';
                const matchConfidence = Number(Math.max(0, Math.min(0.999, 1 - dist * 0.5)).toFixed(3));
                let updatedCandidate = candidate;
                if (verified) {
                    const next = await ctx.repo.updateCandidate(candId, {
                        check_in_status: 'checked_in',
                        check_in_at: new Date().toISOString(),
                    });
                    if (next)
                        updatedCandidate = next;
                    ctx.recognition?.invalidateCache();
                }
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'CANDIDATE_LIVE_COMPARE',
                    resource_type: 'candidate',
                    resource_id: candId,
                    metadata: { verified, band, cosineDistance: dist, matchConfidence },
                });
                return sendJson(res, 200, {
                    verified,
                    band,
                    cosineDistance: dist,
                    matchConfidence,
                    livenessScore: liveFace.liveness_score,
                    referencePhotoUrl: candidate.profile_photo_url,
                    liveSnapshotUrl: storedLive.url,
                    candidate: updatedCandidate,
                });
            }
            const candEnrollMatch = pathname.match(/^\/api\/candidates\/([^/]+)\/enroll$/);
            if (method === 'POST' && candEnrollMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candId = decodeURIComponent(candEnrollMatch[1]);
                const existing = await ctx.repo.getCandidateById(candId);
                if (!existing)
                    throw new HttpError(404, 'Candidate not found');
                const photoBuf = extractImageBuffer(multipartFiles.photo?.[0]?.buffer, jsonBody.imageBase64);
                const stored = await ctx.storageProvider.saveImage(photoBuf, 'candidates', existing.candidate_code);
                const faces = await ctx.faceProvider.embed(photoBuf);
                if (faces.length === 0)
                    throw new HttpError(422, 'No valid face detected in uploaded photo');
                const bestFace = faces[0];
                const updated = await ctx.repo.saveCandidateEmbedding(candId, bestFace.embedding, stored.url);
                ctx.recognition?.invalidateCache();
                return sendJson(res, 200, { candidate: updated, quality: bestFace });
            }
            const candNotifyMatch = pathname.match(/^\/api\/candidates\/([^/]+)\/notify$/);
            if (method === 'POST' && candNotifyMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candId = decodeURIComponent(candNotifyMatch[1]);
                const cand = await ctx.repo.getCandidateById(candId);
                if (!cand)
                    throw new HttpError(404, 'Candidate not found');
                const valid = validateNotifyBody(jsonBody);
                const tokenCode = cand.access_token_code ?? `#TK-${Math.floor(1000 + Math.random() * 9000)}`;
                const tokenHash = crypto.createHash('sha256').update(`${cand.id}:${tokenCode}`).digest('hex');
                const tokenExpiresAt = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
                const targetRoom = valid.room ?? cand.interview_room;
                const message = renderTemplate(valid.template, {
                    name: cand.full_name,
                    room: targetRoom,
                    token: tokenCode,
                    customMessage: valid.customMessage,
                });
                const delivery = await ctx.notifier.send({
                    recipientName: cand.full_name,
                    phone: cand.phone,
                    email: cand.email,
                    template: valid.template,
                    message,
                    tokenCode,
                    room: targetRoom,
                });
                const notif = await ctx.repo.createNotification({
                    candidate_id: cand.id,
                    channel: delivery.channel,
                    template: valid.template,
                    payload: { message, room: targetRoom, token: tokenCode },
                    status: delivery.status,
                    provider_message_id: delivery.providerMessageId || null,
                    error: delivery.error ?? null,
                });
                const nextStatus = valid.template === 'come_in' && delivery.status !== 'failed' ? 'notified' : cand.check_in_status;
                const updatedCand = await ctx.repo.updateCandidate(cand.id, {
                    check_in_status: nextStatus,
                    interview_room: targetRoom,
                    access_token_code: tokenCode,
                    access_token_hash: tokenHash,
                    access_token_expires_at: tokenExpiresAt,
                    notification_sent_at: new Date().toISOString(),
                });
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'CANDIDATE_NOTIFY',
                    resource_type: 'candidate',
                    resource_id: cand.id,
                    metadata: { template: valid.template, status: delivery.status },
                });
                return sendJson(res, delivery.status === 'failed' ? 502 : 200, {
                    candidate: updatedCand,
                    notification: notif,
                });
            }
            const candStatusMatch = pathname.match(/^\/api\/candidates\/([^/]+)\/status$/);
            if (method === 'POST' && candStatusMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candId = decodeURIComponent(candStatusMatch[1]);
                const nextStatus = requireString(jsonBody.status, 'status');
                const allowedStatuses = ['registered', 'notified', 'waiting', 'checked_in', 'no_show', 'completed'];
                if (!allowedStatuses.includes(nextStatus)) {
                    throw new HttpError(400, `Invalid status: ${nextStatus}`);
                }
                const updated = await ctx.repo.updateCandidate(candId, {
                    check_in_status: nextStatus,
                    check_in_at: nextStatus === 'checked_in' ? new Date().toISOString() : undefined,
                });
                if (!updated)
                    throw new HttpError(404, 'Candidate not found');
                ctx.recognition?.invalidateCache();
                return sendJson(res, 200, updated);
            }
            const candIdMatch = pathname.match(/^\/api\/candidates\/([^/]+)$/);
            if (candIdMatch) {
                const candId = decodeURIComponent(candIdMatch[1]);
                if (method === 'DELETE') {
                    requireRole(actor, ['admin']);
                    const ok = await ctx.repo.deleteCandidate(candId);
                    if (!ok)
                        throw new HttpError(404, 'Candidate not found');
                    ctx.recognition?.invalidateCache();
                    return sendJson(res, 200, { deleted: true, id: candId });
                }
            }
            if (method === 'GET' && pathname === '/api/notifications') {
                const candidateId = parsedUrl.searchParams.get('candidateId') ?? undefined;
                return sendJson(res, 200, { items: await ctx.repo.listNotifications(candidateId) });
            }
            // ------------------------------------------------------------------
            // Unknown Detections
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/unknown-detections') {
                const status = parsedUrl.searchParams.get('status') ?? undefined;
                return sendJson(res, 200, { items: await ctx.repo.listUnknownDetections(status) });
            }
            const unkIgnoreMatch = pathname.match(/^\/api\/unknown-detections\/([^/]+)\/ignore$/);
            if (method === 'POST' && unkIgnoreMatch) {
                requireRole(actor, ['admin', 'staff']);
                const id = decodeURIComponent(unkIgnoreMatch[1]);
                const updated = await ctx.repo.updateUnknownStatus(id, 'ignored');
                if (!updated)
                    throw new HttpError(404, 'Unknown detection not found');
                return sendJson(res, 200, updated);
            }
            const unkPromoteMatch = pathname.match(/^\/api\/unknown-detections\/([^/]+)\/promote$/);
            if (method === 'POST' && unkPromoteMatch) {
                requireRole(actor, ['admin', 'staff']);
                const id = decodeURIComponent(unkPromoteMatch[1]);
                const unknown = await ctx.repo.getUnknownDetectionById(id);
                if (!unknown || !unknown.face_embedding)
                    throw new HttpError(404, 'Unknown detection not found');
                const targetType = requireString(jsonBody.target_type, 'target_type');
                if (targetType === 'employee') {
                    const valid = validateCreateEmployeeBody(jsonBody);
                    const emp = await ctx.repo.createEmployee({ ...valid, profile_photo_url: unknown.snapshot_url });
                    await ctx.repo.saveEmployeeEmbedding(emp.id, unknown.face_embedding, unknown.snapshot_url);
                    await ctx.repo.updateUnknownStatus(id, 'promoted', { type: 'employee', id: emp.id });
                    ctx.recognition?.invalidateCache();
                    return sendJson(res, 200, { promotedTo: 'employee', employee: await ctx.repo.getEmployeeById(emp.id) });
                }
                if (targetType === 'candidate') {
                    const valid = validateCreateCandidateBody(jsonBody);
                    const cand = await ctx.repo.createCandidate({ ...valid, profile_photo_url: unknown.snapshot_url });
                    await ctx.repo.saveCandidateEmbedding(cand.id, unknown.face_embedding, unknown.snapshot_url);
                    await ctx.repo.updateUnknownStatus(id, 'promoted', { type: 'candidate', id: cand.id });
                    ctx.recognition?.invalidateCache();
                    return sendJson(res, 200, { promotedTo: 'candidate', candidate: await ctx.repo.getCandidateById(cand.id) });
                }
                throw new HttpError(400, "target_type must be 'employee' or 'candidate'");
            }
            const unkDeleteMatch = pathname.match(/^\/api\/unknown-detections\/([^/]+)$/);
            if (method === 'DELETE' && unkDeleteMatch) {
                requireRole(actor, ['admin']);
                const ok = await ctx.repo.deleteUnknownDetection(decodeURIComponent(unkDeleteMatch[1]));
                if (!ok)
                    throw new HttpError(404, 'Unknown detection not found');
                return sendJson(res, 200, { deleted: true });
            }
            // ------------------------------------------------------------------
            // Frame Recognition API (HTTP fallback & IP Camera Snapshot Fetch)
            // ------------------------------------------------------------------
            if (method === 'POST' && pathname === '/api/recognition/frame') {
                if (!ctx.recognition) {
                    throw new HttpError(503, 'Recognition pipeline is not initialized');
                }
                const cameraId = String(multipartFields.cameraId ?? jsonBody.cameraId ?? 'CAM-01');
                const imgBuf = extractImageBuffer(multipartFiles.frame?.[0]?.buffer, jsonBody.imageBase64);
                const result = await ctx.recognition.processFrame({ cameraId, imageBuffer: imgBuf, source: 'upload' });
                return sendJson(res, 200, result);
            }
            if (method === 'POST' && pathname === '/api/cameras/fetch-snapshot') {
                if (!ctx.recognition) {
                    throw new HttpError(503, 'Recognition pipeline is not initialized');
                }
                const cameraId = String(jsonBody.cameraId ?? 'CAM-01');
                let targetUrl = typeof jsonBody.snapshotUrl === 'string' ? jsonBody.snapshotUrl.trim() : '';
                if (!targetUrl) {
                    const cams = await ctx.repo.listCameras();
                    const cam = cams.find((c) => c.id === cameraId);
                    targetUrl = cam?.stream_url ?? '';
                }
                if (!/^https?:\/\//i.test(targetUrl)) {
                    throw new HttpError(400, 'Provide a valid http:// or https:// IP camera snapshot URL (e.g. http://192.168.1.50:8080/shot.jpg)');
                }
                const camRes = await fetch(targetUrl, { signal: AbortSignal.timeout(4000) });
                if (!camRes.ok) {
                    throw new HttpError(502, `IP camera returned HTTP ${camRes.status}`);
                }
                const contentType = camRes.headers.get('content-type') ?? 'image/jpeg';
                if (!contentType.startsWith('image/')) {
                    throw new HttpError(422, `Expected image/* from camera URL, got '${contentType}'`);
                }
                const imgBuf = Buffer.from(await camRes.arrayBuffer());
                const recognitionResult = await ctx.recognition.processFrame({
                    cameraId,
                    imageBuffer: imgBuf,
                    source: 'rtsp',
                });
                return sendJson(res, 200, {
                    ...recognitionResult,
                    imageBase64: `data:${contentType.split(';')[0]};base64,${imgBuf.toString('base64')}`,
                });
            }
            // ------------------------------------------------------------------
            // 4-Step Interview Student Confirmation & Auto Offer Letter
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/confirmations') {
                requireRole(actor, ['admin', 'staff']);
                return sendJson(res, 200, { items: await ctx.repo.listCandidateWorkflows() });
            }
            const confirmStepMatch = pathname.match(/^\/api\/confirmations\/([^/]+)\/step$/);
            if (method === 'POST' && confirmStepMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candidateId = decodeURIComponent(confirmStepMatch[1]);
                const stepNum = Number(jsonBody.step);
                if (stepNum !== 1 && stepNum !== 2 && stepNum !== 3 && stepNum !== 4) {
                    throw new HttpError(400, 'step must be 1, 2, 3, or 4');
                }
                try {
                    const result = await ctx.repo.confirmInterviewStep({
                        candidateId,
                        step: stepNum,
                        actorName: actor.fullName,
                        companyName: ctx.config.companyName,
                        notes: typeof jsonBody.notes === 'string' ? jsonBody.notes : undefined,
                        department: typeof jsonBody.department === 'string' ? jsonBody.department : undefined,
                        annual_ctc: typeof jsonBody.annual_ctc === 'string' ? jsonBody.annual_ctc : undefined,
                        joining_date: typeof jsonBody.joining_date === 'string' ? jsonBody.joining_date : undefined,
                        work_location: typeof jsonBody.work_location === 'string' ? jsonBody.work_location : undefined,
                        reporting_manager: typeof jsonBody.reporting_manager === 'string' ? jsonBody.reporting_manager : undefined,
                    });
                    await ctx.repo.writeAuditLog({
                        actor_id: actor.sub,
                        actor_role: actor.role,
                        action: result.offerAutoCreated ? 'OFFER_LETTER_AUTO_CREATED' : `CONFIRMATION_STEP_${stepNum}`,
                        resource_type: 'candidate',
                        resource_id: candidateId,
                        metadata: {
                            step: stepNum,
                            offer_code: result.entry.offerLetter?.offer_code ?? null,
                        },
                    });
                    return sendJson(res, 200, result);
                }
                catch (err) {
                    const msg = err instanceof Error ? err.message : 'Confirmation error';
                    throw new HttpError(msg.includes('not found') ? 404 : 400, msg);
                }
            }
            const sendOfferMatch = pathname.match(/^\/api\/confirmations\/([^/]+)\/send-offer$/);
            if (method === 'POST' && sendOfferMatch) {
                requireRole(actor, ['admin', 'staff']);
                const candidateId = decodeURIComponent(sendOfferMatch[1]);
                const workflows = await ctx.repo.listCandidateWorkflows();
                const found = workflows.find((w) => w.candidate.id === candidateId);
                if (!found)
                    throw new HttpError(404, 'Candidate not found');
                if (!found.offerLetter) {
                    throw new HttpError(400, 'Complete all 4 confirmation steps first to generate the offer letter');
                }
                const channelRaw = String(jsonBody.channel ?? 'whatsapp');
                const channel = channelRaw === 'email' || channelRaw === 'sms' ? channelRaw : 'whatsapp';
                const messageText = `Congratulations ${found.candidate.full_name}! Your official offer (${found.offerLetter.offer_code}) for ${found.offerLetter.role_title} at ${ctx.config.companyName} is ready (CTC: ${found.offerLetter.annual_ctc}, Joining: ${found.offerLetter.joining_date}).`;
                const sendResult = await ctx.notifier.send({
                    recipientName: found.candidate.full_name,
                    phone: found.candidate.phone,
                    email: found.candidate.email,
                    template: 'offer_letter',
                    message: messageText,
                    tokenCode: found.offerLetter.offer_code,
                    room: found.offerLetter.work_location,
                });
                const notif = await ctx.repo.createNotification({
                    candidate_id: found.candidate.id,
                    channel,
                    template: 'offer_letter',
                    payload: { offer_code: found.offerLetter.offer_code, message: messageText },
                    status: sendResult.status,
                    provider_message_id: sendResult.providerMessageId,
                    error: sendResult.error ?? null,
                });
                return sendJson(res, 200, { notification: notif, offerLetter: found.offerLetter });
            }
            // ------------------------------------------------------------------
            // Audit & Retention Purge
            // ------------------------------------------------------------------
            if (method === 'GET' && pathname === '/api/audit-logs') {
                requireRole(actor, ['admin', 'staff']);
                return sendJson(res, 200, { items: await ctx.repo.listAuditLogs(50) });
            }
            if (method === 'POST' && pathname === '/api/privacy/purge') {
                requireRole(actor, ['admin']);
                const stats = await ctx.repo.purgeExpiredBiometrics(ctx.config.candidatePurgeHoursAfterInterview);
                await ctx.repo.writeAuditLog({
                    actor_id: actor.sub,
                    actor_role: actor.role,
                    action: 'RETENTION_PURGE',
                    resource_type: 'privacy',
                    resource_id: 'system',
                    metadata: stats,
                });
                return sendJson(res, 200, stats);
            }
            throw new HttpError(404, `Route not found: ${method} ${pathname}`);
        }
        catch (err) {
            const status = err instanceof HttpError ? err.statusCode : 500;
            const message = err instanceof Error ? err.message : 'Internal server error';
            if (status >= 500) {
                ctx.logger.error('Request failed', { path: req.url, error: message });
            }
            sendJson(res, status, { error: message });
        }
        finally {
            const elapsed = performance.now() - startMs;
            metrics.recordLatency(elapsed);
        }
    };
}
function parseResumePayload(multipartFiles, jsonBody) {
    let resumeBuf = multipartFiles.resume?.[0]?.buffer ?? null;
    const filename = multipartFiles.resume?.[0]?.originalname ?? String(jsonBody.filename ?? 'resume.pdf');
    const mimeType = multipartFiles.resume?.[0]?.mimetype ?? String(jsonBody.mimeType ?? '');
    if (!resumeBuf && typeof jsonBody.fileBase64 === 'string') {
        const cleaned = jsonBody.fileBase64.replace(/^data:[^;]+;base64,/, '');
        resumeBuf = Buffer.from(cleaned, 'base64');
    }
    if (!resumeBuf || resumeBuf.length === 0) {
        throw new HttpError(400, 'Resume file or fileBase64 is required');
    }
    const parsed = parseResumeDocument(resumeBuf, filename, mimeType);
    const caughtPhotoBase64 = parsed.caughtPhotoBuffer && parsed.caughtPhotoMime
        ? `data:${parsed.caughtPhotoMime};base64,${parsed.caughtPhotoBuffer.toString('base64')}`
        : null;
    return {
        filename: parsed.filename,
        sizeBytes: parsed.sizeBytes,
        sha256: parsed.sha256,
        detected: parsed.detected,
        caughtPhotoBase64,
    };
}
async function registerAndEnrollCandidate(ctx, valid, multipartFiles, jsonBody, meta) {
    let resumeFilename = null;
    let resumeSha256 = null;
    let resumeText = null;
    let detectedSkills = [];
    let photoBuf = multipartFiles.photo?.[0]?.buffer ?? null;
    if (!photoBuf && typeof jsonBody.photoBase64 === 'string' && jsonBody.photoBase64.length > 0) {
        const cleaned = jsonBody.photoBase64.replace(/^data:image\/[a-zA-Z0-9+]+;base64,/, '');
        photoBuf = Buffer.from(cleaned, 'base64');
    }
    let resumeBuf = multipartFiles.resume?.[0]?.buffer ?? null;
    const origResumeName = multipartFiles.resume?.[0]?.originalname ?? String(jsonBody.resumeFilename ?? 'resume.pdf');
    const origResumeMime = multipartFiles.resume?.[0]?.mimetype ?? String(jsonBody.resumeMimeType ?? '');
    if (!resumeBuf && typeof jsonBody.resumeBase64 === 'string' && jsonBody.resumeBase64.length > 0) {
        const cleaned = jsonBody.resumeBase64.replace(/^data:[^;]+;base64,/, '');
        resumeBuf = Buffer.from(cleaned, 'base64');
    }
    if (resumeBuf && resumeBuf.length > 0) {
        const parsedResume = parseResumeDocument(resumeBuf, origResumeName, origResumeMime);
        resumeFilename = parsedResume.filename;
        resumeSha256 = parsedResume.sha256;
        resumeText = parsedResume.extractedText || null;
        detectedSkills = parsedResume.detected.skills ?? [];
        if (!photoBuf && parsedResume.caughtPhotoBuffer) {
            photoBuf = parsedResume.caughtPhotoBuffer;
        }
    }
    let created = await ctx.repo.createCandidate({
        full_name: valid.full_name,
        email: valid.email,
        phone: valid.phone,
        position_applied: valid.position_applied,
        interview_time: valid.interview_time,
        interview_room: valid.interview_room,
        resume_filename: resumeFilename,
        resume_sha256: resumeSha256,
        consent_signed: valid.consent_signed,
    });
    let resumeUrl = null;
    if (resumeBuf && resumeBuf.length > 0) {
        try {
            const storedDoc = await ctx.storageProvider.saveDocument(resumeBuf, 'resumes', created.candidate_code, origResumeName);
            resumeUrl = storedDoc.url;
        }
        catch {
            // keep metadata even if document storage fails
        }
    }
    let photoCaughtFromResume = false;
    if (photoBuf && photoBuf.length > 0) {
        const stored = await ctx.storageProvider.saveImage(photoBuf, 'candidates', created.candidate_code);
        const faces = await ctx.faceProvider.embed(photoBuf);
        if (faces.length > 0) {
            const enrolled = await ctx.repo.saveCandidateEmbedding(created.id, faces[0].embedding, stored.url);
            if (enrolled)
                created = enrolled;
            photoCaughtFromResume = Boolean(resumeBuf && !multipartFiles.photo?.[0] && !jsonBody.photoBase64);
            ctx.recognition?.invalidateCache();
        }
    }
    await ctx.repo.writeAuditLog({
        actor_id: meta.actorId,
        actor_role: meta.actorRole,
        action: meta.action,
        resource_type: 'candidate',
        resource_id: created.id,
        metadata: {
            source: meta.source,
            candidate_code: created.candidate_code,
            current_address: valid.current_address ?? null,
            date_of_birth: valid.date_of_birth ?? null,
            supporting_doc_filename: typeof jsonBody.supportingDocFilename === 'string' ? jsonBody.supportingDocFilename : null,
            resume_filename: resumeFilename,
            resume_url: resumeUrl,
            resume_text: resumeText,
            detected_skills: detectedSkills,
            has_embedding: created.has_embedding,
            photoCaughtFromResume,
        },
    });
    return { ...created, photoCaughtFromResume };
}
function extractImageBuffer(fileBuf, base64Input) {
    if (fileBuf && fileBuf.length > 0)
        return fileBuf;
    if (typeof base64Input === 'string' && base64Input.length > 0) {
        const cleaned = base64Input.replace(/^data:image\/[a-zA-Z0-9+]+;base64,/, '');
        return Buffer.from(cleaned, 'base64');
    }
    throw new HttpError(400, 'Image payload is required (multipart photo/frame or imageBase64)');
}
