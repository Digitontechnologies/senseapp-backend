import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { storageService } from './services/storageService';

import authRoutes from './routes/authRoutes';
import publicRoutes from './routes/publicRoutes';
import courseRoutes from './routes/courseRoutes';
import leadRoutes from './routes/leadRoutes';
import registrationRoutes from './routes/registrationRoutes';
import offerLetterRoutes from './routes/offerLetterRoutes';
import paymentRoutes from './routes/paymentRoutes';
import studentRoutes from './routes/studentRoutes';
import trainerRoutes from './routes/trainerRoutes';
import batchRoutes from './routes/batchRoutes';
import certificateRoutes from './routes/certificateRoutes';
import dashboardRoutes from './routes/dashboardRoutes';
import reportRoutes from './routes/reportRoutes';
import settingsRoutes from './routes/settingsRoutes';
import razorpayRoutes from './routes/razorpayRoutes';

export function createApp() {
  storageService.init();
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: [
        env.frontendUrl,
        'http://localhost:5173',
        'http://localhost:5174',
        'http://localhost:5175',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:5174',
        'http://127.0.0.1:5175',
      ],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));

  const generalLimiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    max: env.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
  });

  const publicFormLimiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    max: env.publicFormRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many submissions. Please try again later.' },
  });

  app.use('/api', generalLimiter);
  app.use('/api/public/leads', publicFormLimiter);

  // Serve uploaded images (branding, photos, payment screenshots)
  app.use('/storage/uploads', express.static(path.resolve(env.uploadDir)));

  app.get('/api/health', (_req, res) => {
    res.json({ success: true, service: 'senseapp-ims-backend', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/courses', courseRoutes);
  app.use('/api/leads', leadRoutes);
  app.use('/api/registrations', registrationRoutes);
  app.use('/api/offer-letters', offerLetterRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/students', studentRoutes);
  app.use('/api/trainers', trainerRoutes);
  app.use('/api/batches', batchRoutes);
  app.use('/api/certificates', certificateRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/settings', settingsRoutes);
  app.use('/api', razorpayRoutes);

  app.use(errorHandler);
  return app;
}
