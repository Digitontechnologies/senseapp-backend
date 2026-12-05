import { Router } from 'express';
import fs from 'fs';
import { EmailDeliveryStatus, RecommendationStatus, TrainingStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { generateBusinessCode } from '../utils/idGenerator';
import { generateCertificatePdf } from '../services/pdfService';
import { storageService } from '../services/storageService';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';
import { recordAuditLog } from '../utils/audit';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN, UserRole.TRAINER));

router.get('/recommendations', async (req, res, next) => {
  try {
    const isTrainer = req.user!.role === UserRole.TRAINER;
    const recommendations = await prisma.certificateRecommendation.findMany({
      where: isTrainer ? { trainerId: req.user!.trainerId! } : {},
      include: {
        student: {
          include: {
            registration: { select: { fullName: true, email: true, collegeName: true } },
            course: { select: { name: true, durationDays: true } },
            batch: { select: { name: true, startDate: true, endDate: true } },
          },
        },
        trainer: { select: { id: true, name: true } },
        certificate: true,
      },
      orderBy: { recommendedAt: 'desc' },
    });
    res.json({ success: true, recommendations });
  } catch (err) {
    next(err);
  }
});

const recommendSchema = z.object({
  studentId: z.string().min(1),
  remarks: z.string().optional(),
});

router.post('/recommend', authorize(UserRole.TRAINER), validateBody(recommendSchema), async (req, res, next) => {
  try {
    const { studentId, remarks } = req.body;
    if (!req.user!.trainerId) throw new AppError('Trainer profile missing', 403, 'FORBIDDEN');

    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: { certificateRecommendation: true },
    });
    if (!student) throw new AppError('Student not found', 404, 'NOT_FOUND');
    if (student.trainerId !== req.user!.trainerId) {
      throw new AppError('You can only recommend certificates for your assigned students', 403, 'FORBIDDEN');
    }
    if (student.trainingStatus !== TrainingStatus.COMPLETED) {
      throw new AppError('Training status must be Completed before recommending a certificate', 400, 'TRAINING_NOT_COMPLETED');
    }
    if (student.certificateRecommendation) {
      throw new AppError('Certificate recommendation already submitted for this student', 409, 'ALREADY_RECOMMENDED');
    }

    const recommendation = await prisma.certificateRecommendation.create({
      data: {
        studentId,
        trainerId: req.user!.trainerId,
        remarks: remarks || 'Successfully completed 30-day internship training.',
        status: RecommendationStatus.PENDING,
      },
    });

    res.status(201).json({ success: true, recommendation });
  } catch (err) {
    next(err);
  }
});

const reviewRecSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

router.patch(
  '/recommendations/:id/review',
  authorize(UserRole.ADMIN),
  validateBody(reviewRecSchema),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const { decision, reviewNote, startDate, endDate } = req.body;

      const rec = await prisma.certificateRecommendation.findUnique({
        where: { id },
        include: {
          student: {
            include: {
              registration: true,
              course: true,
              batch: true,
            },
          },
          certificate: true,
        },
      });

      if (!rec) throw new AppError('Recommendation not found', 404, 'NOT_FOUND');

      const updatedRec = await prisma.certificateRecommendation.update({
        where: { id },
        data: {
          status: decision as RecommendationStatus,
          reviewedById: req.user!.id,
          reviewedAt: new Date(),
          reviewNote,
        },
      });

      let certificate = rec.certificate;

      if (decision === 'APPROVED') {
        const certCode = certificate?.certificateCode || generateBusinessCode('CERT');
        const certStart = startDate
          ? new Date(startDate)
          : rec.student.batch?.startDate || rec.student.trainingStartedAt || rec.student.confirmationDate;
        const certEnd = endDate
          ? new Date(endDate)
          : rec.student.batch?.endDate || rec.student.trainingCompletedAt || new Date();

        const pdfResult = await generateCertificatePdf({
          certificateCode: certCode,
          studentName: rec.student.registration.fullName,
          courseName: rec.student.course.name,
          durationDays: rec.student.course.durationDays,
          startDate: certStart,
          endDate: certEnd,
        });

        certificate = await prisma.certificate.upsert({
          where: { studentId: rec.studentId },
          create: {
            certificateCode: certCode,
            studentId: rec.studentId,
            recommendationId: rec.id,
            startDate: certStart,
            endDate: certEnd,
            pdfPath: pdfResult.relativePath,
            issuedById: req.user!.id,
            emailStatus: EmailDeliveryStatus.PENDING,
          },
          update: {
            startDate: certStart,
            endDate: certEnd,
            pdfPath: pdfResult.relativePath,
            issuedById: req.user!.id,
          },
        });

        const branding = await getSystemBranding();
        const emailLog = await sendEmailWithLog({
          to: rec.student.registration.email,
          subject: `Internship Completion Certificate (${certCode}) — ${rec.student.course.name}`,
          templateName: 'certificate_issued_student',
          referenceType: 'Certificate',
          referenceId: certificate.id,
          idempotencyKey: `certificate-${certificate.id}`,
          html: renderEmailLayout({
            ...branding,
            title: 'Congratulations on Completing Your Internship!',
            bodyHtml: `
              <p>Dear <strong>${rec.student.registration.fullName}</strong>,</p>
              <p>Congratulations on successfully completing your <strong>${rec.student.course.name}</strong> internship with ${branding.companyName}.</p>
              <p>Your verified Certificate of Completion (Certificate ID: <strong>${certCode}</strong>) is attached to this email.</p>
              <p>We wish you all the best in your career ahead!</p>
            `,
          }),
          attachments: [
            {
              filename: `${certCode}-Certificate.pdf`,
              content: pdfResult.buffer,
              contentType: 'application/pdf',
            },
          ],
        });

        certificate = await prisma.certificate.update({
          where: { id: certificate.id },
          data: {
            emailStatus: emailLog.status,
            emailError: emailLog.errorMessage,
            sentAt: emailLog.sentAt,
          },
        });
      }

      await recordAuditLog({
        userId: req.user!.id,
        action: `CERTIFICATE_${decision}`,
        entityType: 'CertificateRecommendation',
        entityId: id,
        ipAddress: req.ip,
      });

      res.json({ success: true, recommendation: updatedRec, certificate });
    } catch (err) {
      next(err);
    }
  }
);

router.get('/', authorize(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const certificates = await prisma.certificate.findMany({
      include: {
        student: {
          include: {
            registration: { select: { fullName: true, email: true } },
            course: { select: { name: true, durationDays: true } },
          },
        },
      },
      orderBy: { issuedAt: 'desc' },
    });
    res.json({ success: true, certificates });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const cert = await prisma.certificate.findUnique({ where: { id } });
    if (!cert) throw new AppError('Certificate not found', 404, 'NOT_FOUND');

    const absPath = storageService.resolveAbsolutePath(cert.pdfPath);
    if (!fs.existsSync(absPath)) throw new AppError('Certificate PDF not found', 404, 'FILE_NOT_FOUND');

    res.download(absPath, `${cert.certificateCode}.pdf`);
  } catch (err) {
    next(err);
  }
});

export default router;
