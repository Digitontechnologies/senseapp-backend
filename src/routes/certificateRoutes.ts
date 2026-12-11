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
import { sendCertificateEmailById } from '../services/certificateService';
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
        const cleanCompany = branding.companyName.replace(/\.+$/, '');
        const formattedName = rec.student.registration.fullName
          .trim()
          .split(/\s+/)
          .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
          .join(' ');
        const programLabel = /internship/i.test(rec.student.course.name)
          ? rec.student.course.name
          : `${rec.student.course.name} Internship`;

        const emailLog = await sendEmailWithLog({
          to: rec.student.registration.email,
          subject: `Certificate of Completion — ${programLabel} | ${cleanCompany}`,
          templateName: 'certificate_issued_student',
          referenceType: 'Certificate',
          referenceId: certificate.id,
          idempotencyKey: `certificate-${certificate.id}`,
          html: renderEmailLayout({
            ...branding,
            title: 'Certificate of Internship Completion',
            bodyHtml: `
              <p>Dear <strong>${formattedName}</strong>,</p>
              <p>Congratulations on successfully completing the <strong>${programLabel}</strong> program with <strong>${cleanCompany}</strong>.</p>
              <p>Please find your official Certificate of Completion attached to this email in PDF format for your academic and professional records.</p>
              <p>We appreciate your dedication and wish you continued success in your career ahead.</p>
            `,
          }),
          attachments: [
            {
              filename: `${formattedName.replace(/[^a-zA-Z0-9]+/g, '_')}_Internship_Certificate.pdf`,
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

const generateCertSchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
});

router.post(
  '/recommendations/:id/generate',
  authorize(UserRole.ADMIN),
  validateBody(generateCertSchema),
  async (req, res, next) => {
    try {
      const id = String(req.params.id);
      const { startDate, endDate } = req.body;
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
      if (!rec) throw new AppError('Certificate record not found', 404, 'NOT_FOUND');

      const certCode = rec.certificate?.certificateCode || generateBusinessCode('CERT');
      const certStart = startDate
        ? new Date(startDate)
        : rec.student.batch?.startDate || rec.student.trainingStartedAt || rec.student.confirmationDate;
      let certEnd = endDate
        ? new Date(endDate)
        : rec.student.batch?.endDate || rec.student.trainingCompletedAt || new Date();

      if (!endDate && !rec.student.batch?.endDate && certEnd.toDateString() === certStart.toDateString()) {
        certEnd = new Date(certStart.getTime() + Math.max(rec.student.course.durationDays - 1, 1) * 86400000);
      }

      const pdfResult = await generateCertificatePdf({
        certificateCode: certCode,
        studentName: rec.student.registration.fullName,
        courseName: rec.student.course.name,
        durationDays: rec.student.course.durationDays,
        startDate: certStart,
        endDate: certEnd,
      });

      await prisma.certificateRecommendation.update({
        where: { id },
        data: {
          status: RecommendationStatus.APPROVED,
          reviewedById: req.user!.id,
          reviewedAt: new Date(),
        },
      });

      const certificate = await prisma.certificate.upsert({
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

      await recordAuditLog({
        userId: req.user!.id,
        action: 'CERTIFICATE_GENERATED',
        entityType: 'Certificate',
        entityId: certificate.id,
        ipAddress: req.ip,
      });

      res.json({ success: true, certificate });
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/recommendations/:id', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const rec = await prisma.certificateRecommendation.findUnique({
      where: { id },
      include: { certificate: true },
    });
    if (!rec) throw new AppError('Certificate record not found', 404, 'NOT_FOUND');

    if (rec.certificate) {
      const absPath = storageService.resolveAbsolutePath(rec.certificate.pdfPath);
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
      await prisma.certificate.delete({ where: { id: rec.certificate.id } });
    }

    await prisma.certificateRecommendation.delete({ where: { id } });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'CERTIFICATE_DELETED',
      entityType: 'CertificateRecommendation',
      entityId: id,
      ipAddress: req.ip,
    });

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const certificate = await sendCertificateEmailById(id);

    await recordAuditLog({
      userId: req.user!.id,
      action: 'CERTIFICATE_SENT',
      entityType: 'Certificate',
      entityId: id,
      ipAddress: req.ip,
    });

    res.json({ success: true, certificate });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const cert = await prisma.certificate.findUnique({
      where: { id },
      include: {
        student: {
          include: {
            registration: true,
            course: true,
          },
        },
      },
    });
    if (!cert) throw new AppError('Certificate not found', 404, 'NOT_FOUND');

    await generateCertificatePdf({
      certificateCode: cert.certificateCode,
      studentName: cert.student.registration.fullName,
      courseName: cert.student.course.name,
      durationDays: cert.student.course.durationDays,
      startDate: cert.startDate,
      endDate: cert.endDate,
    });

    const absPath = storageService.resolveAbsolutePath(cert.pdfPath);
    if (!fs.existsSync(absPath)) throw new AppError('Certificate PDF not found', 404, 'FILE_NOT_FOUND');

    res.download(absPath, `${cert.certificateCode}.pdf`);
  } catch (err) {
    next(err);
  }
});

export default router;
