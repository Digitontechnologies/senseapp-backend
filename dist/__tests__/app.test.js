"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const vitest_1 = require("vitest");
const supertest_1 = __importDefault(require("supertest"));
const app_1 = require("../app");
const pdfService_1 = require("../services/pdfService");
const app = (0, app_1.createApp)();
(0, vitest_1.describe)('Senseapp IMS Backend Security & Core Tests', () => {
    (0, vitest_1.it)('GET /api/health returns healthy status', async () => {
        const res = await (0, supertest_1.default)(app).get('/api/health');
        (0, vitest_1.expect)(res.status).toBe(200);
        (0, vitest_1.expect)(res.body.success).toBe(true);
        (0, vitest_1.expect)(res.body.service).toBe('senseapp-ims-backend');
    });
    (0, vitest_1.it)('Protected routes reject unauthenticated requests with 401', async () => {
        const endpoints = [
            '/api/dashboard/admin',
            '/api/leads',
            '/api/registrations',
            '/api/payments',
            '/api/students',
            '/api/trainers',
            '/api/batches',
            '/api/certificates',
            '/api/reports/daily-new-leads',
            '/api/settings',
        ];
        for (const ep of endpoints) {
            const res = await (0, supertest_1.default)(app).get(ep);
            (0, vitest_1.expect)(res.status).toBe(401);
        }
    });
    (0, vitest_1.it)('Public lead submission validates required fields with 400', async () => {
        const res = await (0, supertest_1.default)(app).post('/api/public/leads').send({
            studentName: 'A',
            email: 'not-an-email',
        });
        (0, vitest_1.expect)(res.status).toBe(400);
        (0, vitest_1.expect)(res.body.code).toBe('VALIDATION_ERROR');
    });
    (0, vitest_1.it)('PDFKit generates valid Offer Letter and Certificate PDF buffers', async () => {
        const offer = await (0, pdfService_1.generateOfferLetterPdf)({
            offerCode: 'OFR-2026-000001',
            studentName: 'Test Student',
            courseName: 'Full Stack Java Developer Internship',
            durationDays: 30,
            trainingMode: 'Online',
            startDate: new Date(),
            registrationCode: 'REG-2026-000001',
        });
        (0, vitest_1.expect)(offer.buffer.subarray(0, 4).toString()).toBe('%PDF');
        const cert = await (0, pdfService_1.generateCertificatePdf)({
            certificateCode: 'CERT-2026-000001',
            studentName: 'Test Student',
            courseName: 'Generative AI Internship',
            durationDays: 30,
            startDate: new Date(),
            endDate: new Date(),
        });
        (0, vitest_1.expect)(cert.buffer.subarray(0, 4).toString()).toBe('%PDF');
    });
});
//# sourceMappingURL=app.test.js.map