export const openApiSpec = {
    openapi: '3.1.0',
    info: {
        title: 'BUDDY Enterprise Biometric & Recruitment API',
        version: '2.4.0',
        description: 'Real-time face recognition attendance, unknown cluster review, and candidate WhatsApp dispatch API backed by pgvector / SQLite.',
    },
    servers: [{ url: 'http://localhost:4000', description: 'Local / Docker API' }],
    components: {
        securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
    },
    security: [{ bearerAuth: [] }],
    paths: {
        '/health': { get: { summary: 'System health check', responses: { '200': { description: 'Healthy' } } } },
        '/metrics': { get: { summary: 'Prometheus metrics endpoint', responses: { '200': { description: 'Prometheus text' } } } },
        '/api/auth/login': {
            post: {
                summary: 'Authenticate admin or staff user and issue JWT',
                security: [],
                responses: { '200': { description: 'JWT token & user profile' } },
            },
        },
        '/api/stats/today': { get: { summary: 'Live KPI counters for dashboard', responses: { '200': { description: 'Stats summary' } } } },
        '/api/employees': {
            get: { summary: 'List employees', responses: { '200': { description: 'Employee array' } } },
            post: { summary: 'Create employee (admin)', responses: { '201': { description: 'Created employee' } } },
        },
        '/api/employees/{id}/enroll': {
            post: { summary: 'Upload photo, extract 512-d embedding, and enroll employee', responses: { '200': { description: 'Enrolled' } } },
        },
        '/api/candidates': {
            get: { summary: 'List candidates with search, status, date & pagination', responses: { '200': { description: 'Candidate list' } } },
            post: { summary: 'Register interview candidate', responses: { '201': { description: 'Created candidate' } } },
        },
        '/api/candidates/{id}/enroll': {
            post: { summary: 'Upload photo and enroll candidate embedding', responses: { '200': { description: 'Enrolled' } } },
        },
        '/api/candidates/{id}/notify': {
            post: { summary: 'Send WhatsApp/Email/SMS check-in notification or access token', responses: { '200': { description: 'Notification record' } } },
        },
        '/api/candidates/{id}/status': {
            post: { summary: 'Transition candidate check-in status', responses: { '200': { description: 'Updated candidate' } } },
        },
        '/api/attendance': {
            get: { summary: 'Get attendance logs filtered by date', responses: { '200': { description: 'Attendance logs' } } },
        },
        '/api/unknown-detections': {
            get: { summary: 'List unknown clustered face detections', responses: { '200': { description: 'Unknown detections' } } },
        },
        '/api/unknown-detections/{id}/promote': {
            post: { summary: 'Promote unknown cluster to employee or candidate', responses: { '200': { description: 'Promoted record' } } },
        },
        '/api/unknown-detections/{id}/ignore': {
            post: { summary: 'Ignore unknown cluster', responses: { '200': { description: 'Ignored' } } },
        },
        '/api/cameras': {
            get: { summary: 'List registered cameras', responses: { '200': { description: 'Camera array' } } },
            post: { summary: 'Create or update camera', responses: { '201': { description: 'Camera record' } } },
        },
        '/api/recognition/frame': {
            post: { summary: 'Process a single camera frame (JPEG/PNG base64 or multipart) through RecognitionService', responses: { '200': { description: 'Overlay & recognition events' } } },
        },
    },
};
export function swaggerHtml(specUrl = '/api/openapi.json') {
    return `<!doctype html>
<html>
<head>
  <title>BUDDY API Docs (OpenAPI 3.1)</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>SwaggerUIBundle({ url: '${specUrl}', dom_id: '#swagger-ui' });</script>
</body>
</html>`;
}
