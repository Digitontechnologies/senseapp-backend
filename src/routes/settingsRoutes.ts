import { Router } from 'express';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { imageUpload } from '../middleware/upload';
import { storageService } from '../services/storageService';
import { AppError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { sendEmailWithLog, renderEmailLayout, getSystemBranding } from '../services/emailService';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN));

const settingsSchema = z.object({
  companyName: z.string().min(2).optional(),
  officialEmail: z.string().email().optional(),
  contactNumber: z.string().min(5).optional(),
  officeAddress: z.string().min(5).optional(),
  authorizedSignatory: z.string().min(2).optional(),
  signatoryTitle: z.string().min(2).optional(),
  emailProvider: z.enum(['SMTP', 'RESEND']).optional(),
  duplicateLeadWindowDays: z.number().int().min(1).max(365).optional(),
  offerLetterConfig: z.record(z.unknown()).optional(),
  certificateConfig: z.record(z.unknown()).optional(),
  securityConfig: z.record(z.unknown()).optional(),
});

const createUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.nativeEnum(UserRole),
  phone: z.string().optional(),
  meetLink: z.string().url().optional(),
  specialization: z.string().optional(),
});

router.get('/', async (_req, res, next) => {
  try {
    let settings = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    if (!settings) {
      settings = await prisma.systemSetting.create({ data: { id: 'default' } });
    }
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
});

router.put('/', validateBody(settingsSchema), async (req, res, next) => {
  try {
    const settings = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: req.body,
      create: { id: 'default', ...req.body },
    });
    await recordAuditLog({
      userId: req.user!.id,
      action: 'UPDATE_SETTINGS',
      entityType: 'SystemSetting',
      entityId: 'default',
      ipAddress: req.ip,
    });
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
});

router.post('/logo', imageUpload.single('logo'), async (req, res, next) => {
  try {
    if (!req.file) throw new AppError('Logo image is required', 400, 'FILE_REQUIRED');
    const saved = storageService.saveBuffer('branding', req.file.originalname, req.file.buffer);
    const settings = await prisma.systemSetting.upsert({
      where: { id: 'default' },
      update: { logoPath: saved.relativePath },
      create: { id: 'default', logoPath: saved.relativePath },
    });
    res.json({ success: true, settings });
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (_req, res, next) => {
  try {
    const users = await prisma.user.findMany({
      where: { deletedAt: null },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        isActive: true,
        createdAt: true,
        trainerProfile: true,
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ success: true, users });
  } catch (err) {
    next(err);
  }
});

router.post('/users', validateBody(createUserSchema), async (req, res, next) => {
  try {
    const { name, email, password, role, phone, meetLink, specialization } = req.body;
    const normalizedEmail = email.toLowerCase().trim();
    const exists = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (exists) throw new AppError('Email already exists', 409, 'DUPLICATE_EMAIL');

    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { name, email: normalizedEmail, passwordHash, role, phone },
      });

      if (role === UserRole.TRAINER) {
        await tx.trainer.create({
          data: {
            userId: created.id,
            name,
            email: normalizedEmail,
            phone: phone || '+91 00000 00000',
            meetLink: meetLink || 'https://meet.google.com/new',
            specialization: specialization || 'Internship Mentor',
          },
        });
      }
      return created;
    });

    res.status(201).json({
      success: true,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id/toggle', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    if (id === req.user!.id) {
      throw new AppError('You cannot deactivate your own admin account', 400, 'SELF_DEACTIVATE');
    }
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) throw new AppError('User not found', 404, 'NOT_FOUND');

    const updated = await prisma.user.update({
      where: { id },
      data: { isActive: !existing.isActive },
      select: { id: true, name: true, email: true, role: true, isActive: true },
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    next(err);
  }
});

router.get('/email-logs', async (_req, res, next) => {
  try {
    const logs = await prisma.notificationLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, logs });
  } catch (err) {
    next(err);
  }
});

router.post('/email-logs/:id/retry', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const log = await prisma.notificationLog.findUnique({ where: { id } });
    if (!log) throw new AppError('Email log not found', 404, 'NOT_FOUND');

    const branding = await getSystemBranding();
    const updated = await sendEmailWithLog({
      to: log.recipient,
      subject: log.subject || 'Notification from Senseapp Technology',
      templateName: log.templateName,
      referenceType: log.referenceType || undefined,
      referenceId: log.referenceId || undefined,
      idempotencyKey: log.idempotencyKey || undefined,
      html: renderEmailLayout({
        ...branding,
        title: log.subject || 'Notification',
        bodyHtml: `<p>This is a retried notification for reference <strong>${log.referenceId || 'N/A'}</strong>.</p>`,
      }),
    });

    res.json({ success: true, log: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
