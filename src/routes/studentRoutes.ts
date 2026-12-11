import { Router } from 'express';
import { PaymentStatus, TrainingStatus, UserRole } from '@prisma/client';
import { ensureRecommendationForCompletedStudent } from '../services/certificateService';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { generateBusinessCode } from '../utils/idGenerator';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';
import { recordAuditLog } from '../utils/audit';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN, UserRole.TRAINER));

router.get('/', async (req, res, next) => {
  try {
    const isTrainer = req.user!.role === UserRole.TRAINER;
    if (isTrainer && !req.user!.trainerId) {
      throw new AppError('Trainer profile not linked to this account', 403, 'FORBIDDEN');
    }

    const students = await prisma.student.findMany({
      where: isTrainer ? { trainerId: req.user!.trainerId! } : {},
      include: {
        registration: {
          select: {
            id: true,
            registrationCode: true,
            fullName: true,
            email: true,
            phone: true,
            collegeName: true,
            degree: true,
            department: true,
            yearOfStudy: true,
            profilePhotoPath: true,
            // Never expose payment details to Trainers
            ...(isTrainer ? {} : { feeSnapshot: true, payment: true }),
          },
        },
        course: { select: { id: true, name: true, code: true, durationDays: true, trainingMode: true, platform: true } },
        trainer: { select: { id: true, name: true, email: true, meetLink: true } },
        batch: { select: { id: true, batchCode: true, name: true, startDate: true, endDate: true, meetLink: true, status: true } },
        certificateRecommendation: true,
        certificate: true,
        trainerAssignmentHistory: isTrainer
          ? false
          : {
              include: {
                previousTrainer: { select: { name: true } },
                newTrainer: { select: { name: true } },
              },
              orderBy: { createdAt: 'desc' },
            },
      },
      orderBy: { confirmationDate: 'desc' },
    });

    res.json({ success: true, students });
  } catch (err) {
    next(err);
  }
});

const confirmSchema = z.object({
  registrationId: z.string().min(1),
  trainerId: z.string().optional(),
  batchId: z.string().optional(),
});

router.post('/confirm', authorize(UserRole.ADMIN), validateBody(confirmSchema), async (req, res, next) => {
  try {
    const { registrationId, trainerId, batchId } = req.body;

    const reg = await prisma.registration.findUnique({
      where: { id: registrationId },
      include: { course: true, payment: true, student: true },
    });
    if (!reg) throw new AppError('Registration not found', 404, 'NOT_FOUND');
    if (reg.student) throw new AppError(`Student already confirmed (${reg.student.studentCode})`, 409, 'ALREADY_CONFIRMED');
    if (!reg.payment || reg.payment.status !== PaymentStatus.PAID) {
      throw new AppError('Payment must be manually verified as PAID before confirming student', 400, 'PAYMENT_NOT_VERIFIED');
    }

    const studentCode = generateBusinessCode('STU');

    const student = await prisma.$transaction(async (tx) => {
      const created = await tx.student.create({
        data: {
          studentCode,
          registrationId: reg.id,
          courseId: reg.courseId,
          trainerId: trainerId || null,
          batchId: batchId || null,
          confirmedById: req.user!.id,
        },
        include: {
          course: true,
          trainer: true,
          batch: true,
          registration: true,
        },
      });

      if (trainerId) {
        await tx.trainerAssignmentHistory.create({
          data: {
            studentId: created.id,
            newTrainerId: trainerId,
            assignedById: req.user!.id,
            note: 'Initial trainer assignment on confirmation',
          },
        });
      }

      if (batchId) {
        await tx.batchStudentHistory.create({
          data: {
            batchId,
            studentId: created.id,
            action: 'ADDED',
            changedById: req.user!.id,
            note: 'Initial batch allocation on confirmation',
          },
        });
      }

      return created;
    });

    const branding = await getSystemBranding();
    await sendEmailWithLog({
      to: reg.email,
      subject: `Enrollment Confirmed! Student ID: ${student.studentCode} — ${reg.course.name}`,
      templateName: 'joining_confirmation_student',
      referenceType: 'Student',
      referenceId: student.id,
      idempotencyKey: `student-confirm-${student.id}`,
      html: renderEmailLayout({
        ...branding,
        title: 'Internship Enrollment Confirmed',
        bodyHtml: `
          <p>Dear <strong>${reg.fullName}</strong>,</p>
          <p>Your internship enrollment has been officially confirmed!</p>
          <p><strong>Student ID:</strong> ${student.studentCode}<br/>
          <strong>Course:</strong> ${reg.course.name}<br/>
          <strong>Duration:</strong> ${reg.course.durationDays} Days (${reg.course.trainingMode})</p>
          ${
            student.trainer
              ? `<p><strong>Assigned Trainer:</strong> ${student.trainer.name}<br/>
                 <strong>Google Meet Link:</strong> <a href="${student.trainer.meetLink}">${student.trainer.meetLink}</a></p>`
              : '<p>Your trainer and batch schedule will be shared with you shortly.</p>'
          }
        `,
      }),
    });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'CONFIRM_STUDENT',
      entityType: 'Student',
      entityId: student.id,
      details: { studentCode, registrationId },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, student });
  } catch (err) {
    next(err);
  }
});

const assignTrainerSchema = z.object({
  trainerId: z.string().min(1),
  batchId: z.string().optional().nullable(),
  note: z.string().optional(),
});

router.patch('/:id/assign-trainer', authorize(UserRole.ADMIN), validateBody(assignTrainerSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { trainerId, batchId, note } = req.body;

    const [student, trainer, batch] = await Promise.all([
      prisma.student.findUnique({ where: { id }, include: { registration: true, course: true } }),
      prisma.trainer.findUnique({ where: { id: trainerId } }),
      batchId ? prisma.batch.findUnique({ where: { id: batchId } }) : Promise.resolve(null),
    ]);

    if (!student) throw new AppError('Student not found', 404, 'NOT_FOUND');
    if (!trainer || !trainer.isActive) throw new AppError('Trainer not found or inactive', 404, 'NOT_FOUND');
    if (batchId && !batch) throw new AppError('Batch not found', 404, 'NOT_FOUND');

    const nextBatchId = batchId === undefined ? student.batchId : batch ? batch.id : null;

    const updated = await prisma.$transaction(async (tx) => {
      const s = await tx.student.update({
        where: { id },
        data: {
          trainerId: trainer.id,
          ...(batchId !== undefined ? { batchId: nextBatchId } : {}),
        },
        include: { trainer: true, batch: true, course: true, registration: true },
      });

      await tx.trainerAssignmentHistory.create({
        data: {
          studentId: id,
          previousTrainerId: student.trainerId,
          newTrainerId: trainer.id,
          assignedById: req.user!.id,
          note: note || 'Trainer assigned by Admin',
        },
      });

      if (batchId !== undefined && nextBatchId !== student.batchId) {
        if (student.batchId) {
          await tx.batchStudentHistory.create({
            data: {
              batchId: student.batchId,
              studentId: id,
              action: 'REMOVED',
              changedById: req.user!.id,
              note: note || 'Batch changed during trainer assignment',
            },
          });
        }
        if (nextBatchId) {
          await tx.batchStudentHistory.create({
            data: {
              batchId: nextBatchId,
              studentId: id,
              action: 'ADDED',
              changedById: req.user!.id,
              note: note || 'Batch assigned with trainer',
            },
          });
        }
      }

      return s;
    });

    res.json({ success: true, student: updated });
  } catch (err) {
    next(err);
  }
});

const trainingStatusSchema = z.object({
  trainingStatus: z.nativeEnum(TrainingStatus),
});

router.patch('/:id/training-status', validateBody(trainingStatusSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { trainingStatus } = req.body;

    const student = await prisma.student.findUnique({ where: { id } });
    if (!student) throw new AppError('Student not found', 404, 'NOT_FOUND');

    if (req.user!.role === UserRole.TRAINER && student.trainerId !== req.user!.trainerId) {
      throw new AppError('You can only update training status for your assigned students', 403, 'FORBIDDEN');
    }

    const updated = await prisma.student.update({
      where: { id },
      data: {
        trainingStatus,
        trainingStartedAt:
          trainingStatus === TrainingStatus.ONGOING && !student.trainingStartedAt ? new Date() : student.trainingStartedAt,
        trainingCompletedAt: trainingStatus === TrainingStatus.COMPLETED ? new Date() : null,
      },
    });

    if (trainingStatus === TrainingStatus.COMPLETED) {
      await ensureRecommendationForCompletedStudent(updated.id);
    }

    res.json({ success: true, student: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
