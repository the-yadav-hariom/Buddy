export class HttpError extends Error {
    statusCode;
    details;
    constructor(statusCode, message, details) {
        super(message);
        this.statusCode = statusCode;
        this.details = details;
    }
}
export function requireString(value, field, minLen = 1) {
    if (typeof value !== 'string' || value.trim().length < minLen) {
        throw new HttpError(400, `Validation error: '${field}' must be a non-empty string`);
    }
    return value.trim();
}
export function optionalString(value) {
    if (value === undefined || value === null || value === '')
        return undefined;
    if (typeof value !== 'string') {
        throw new HttpError(400, 'Validation error: expected string');
    }
    return value.trim();
}
export function requireEmail(value, field = 'email') {
    const s = requireString(value, field, 3);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) {
        throw new HttpError(400, `Validation error: '${field}' must be a valid email address`);
    }
    return s.toLowerCase();
}
export function validateLoginBody(body) {
    return {
        email: requireEmail(body.email),
        password: requireString(body.password, 'password', 4),
    };
}
export function validateCreateEmployeeBody(body) {
    return {
        employee_code: requireString(body.employee_code, 'employee_code', 2).toUpperCase(),
        full_name: requireString(body.full_name, 'full_name', 2),
        email: requireEmail(body.email),
        phone: requireString(body.phone, 'phone', 4),
        department: requireString(body.department, 'department', 2),
        role_title: optionalString(body.role_title) ?? 'Staff Engineer',
        consent_signed: body.consent_signed !== false,
    };
}
export function validateCreateCandidateBody(body) {
    const phone = requireString(body.phone, 'phone', 7);
    if (!/^[+]?[0-9\s\-()]{7,20}$/.test(phone)) {
        throw new HttpError(400, "Validation error: 'phone' must be a valid mobile number (7-20 digits)");
    }
    return {
        full_name: requireString(body.full_name, 'full_name', 2),
        email: requireEmail(body.email),
        phone,
        position_applied: requireString(body.position_applied, 'position_applied', 2),
        interview_time: optionalString(body.interview_time) ?? new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
        interview_room: optionalString(body.interview_room) ?? 'Panel A // Room 302',
        current_address: optionalString(body.current_address),
        date_of_birth: optionalString(body.date_of_birth),
        consent_signed: body.consent_signed !== false,
    };
}
export function validateNotifyBody(body) {
    const templateRaw = optionalString(body.template) ?? 'come_in';
    if (templateRaw !== 'come_in' && templateRaw !== 'please_wait' && templateRaw !== 'token_only') {
        throw new HttpError(400, "Validation error: template must be 'come_in' | 'please_wait' | 'token_only'");
    }
    const channelRaw = optionalString(body.channel) ?? 'whatsapp';
    if (channelRaw !== 'whatsapp' && channelRaw !== 'email' && channelRaw !== 'sms') {
        throw new HttpError(400, "Validation error: channel must be 'whatsapp' | 'email' | 'sms'");
    }
    return {
        template: templateRaw,
        channel: channelRaw,
        customMessage: optionalString(body.customMessage),
        room: optionalString(body.room),
    };
}
export function validateCameraBody(body) {
    const streamType = optionalString(body.stream_type) ?? 'webcam';
    if (streamType !== 'webcam' && streamType !== 'rtsp' && streamType !== 'mjpeg' && streamType !== 'hls') {
        throw new HttpError(400, 'Invalid stream_type');
    }
    return {
        id: requireString(body.id, 'id', 2).toUpperCase(),
        name: requireString(body.name, 'name', 2),
        location: requireString(body.location, 'location', 2),
        stream_type: streamType,
        stream_url: optionalString(body.stream_url) ?? null,
        fps_target: typeof body.fps_target === 'number' ? Math.min(15, Math.max(1, body.fps_target)) : 5,
        is_active: body.is_active !== false,
    };
}
