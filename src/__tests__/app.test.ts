import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { generateOfferLetterPdf, generateCertificatePdf } from '../services/pdfService';

const app = createApp();

describe('Senseapp IMS Backend Security & Core Tests', () => {
  it('GET /api/health returns healthy status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.service).toBe('senseapp-ims-backend');
  });

  it('Protected routes reject unauthenticated requests with 401', async () => {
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
      const res = await request(app).get(ep);
      expect(res.status).toBe(401);
    }
  });

  it('Public lead submission validates required fields with 400', async () => {
    const res = await request(app).post('/api/public/leads').send({
      studentName: 'A',
      email: 'not-an-email',
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('PDFKit generates valid Offer Letter and Certificate PDF buffers', async () => {
    const offer = await generateOfferLetterPdf({
      offerCode: 'OFR-2026-000001',
      studentName: 'Test Student',
      courseName: 'Full Stack Java Developer Internship',
      durationDays: 30,
      trainingMode: 'Online',
      startDate: new Date(),
      registrationCode: 'REG-2026-000001',
    });
    expect(offer.buffer.subarray(0, 4).toString()).toBe('%PDF');

    const cert = await generateCertificatePdf({
      certificateCode: 'CERT-2026-000001',
      studentName: 'Test Student',
      courseName: 'Generative AI Internship',
      durationDays: 30,
      startDate: new Date(),
      endDate: new Date(),
    });
    expect(cert.buffer.subarray(0, 4).toString()).toBe('%PDF');
  });
});
