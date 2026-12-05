import { Router } from 'express';
import { BatchStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { generateBusinessCode } from '../utils/idGenerator';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN, UserRole.TRAINER));

router.get('/', async (req, res, next) => {
  try {
    const isTrainer = req.user!.role === UserRole.TRAINER;
    const batches = await prisma.batch.findMany({
      where: isTrainer ? { trainerId: req.user!.trainerId! } : {},
      include: {
        course: { select: { id: true, name: true, code: true, durationDays: true } },
        trainer: { select: { id: true, name: true, email: true, meetLink: true } },
        students: {
          include: {
            registration: {
              select: { fullName: true, email: true, phone: true, collegeName: true },
            },
          },
        },
        _count: { select: { students: true } },
      },
      orderBy: { startDate: 'desc' },
    });
    res.json({ success: true, batches });
  } catch (err) {
    next(err);
  }
});

const batchSchema = z.object({
  name: z.string().min(2),
  courseId: z.string().min(1),
  trainerId: z.string().min(1),
  startDate: z.string().min(4),
  endDate: z.string().min(4),
  durationDays: z.number().int().min(1).default(30),
  meetLink: z.string().url(),
  description: z.string().optional(),
  status: z.nativeEnum(BatchStatus).optional().default(BatchStatus.UPCOMING),
});

router.post('/', authorize(UserRole.ADMIN), validateBody(batchSchema), async (req, res, next) => {
  try {
    const data = req.body;
    const batchCode = generateBusinessCode('BAT');

    const batch = await prisma.batch.create({
      data: {
        batchCode,
        name: data.name,
        courseId: data.courseId,
        trainerId: data.trainerId,
        startDate: new Date(data.startDate),
        endDate: new Date(data.endDate),
        durationDays: data.durationDays,
        meetLink: data.meetLink,
        description: data.description,
        status: data.status,
      },
      include: { course: true, trainer: true },
    });

    res.status(201).json({ success: true, batch });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', authorize(UserRole.ADMIN), validateBody(batchSchema.partial()), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.batch.findUnique({ where: { id } });
    if (!existing) throw new AppError('Batch not found', 404, 'NOT_FOUND');

    const batch = await prisma.batch.update({
      where: { id },
      data: {
        ...req.body,
        ...(req.body.startDate ? { startDate: new Date(req.body.startDate) } : {}),
        ...(req.body.endDate ? { endDate: new Date(req.body.endDate) } : {}),
      },
      include: { course: true, trainer: true },
    });

    res.json({ success: true, batch });
  } catch (err) {
    next(err);
  }
});

const addStudentSchema = z.object({
  studentId: z.string().min(1),
});

router.post('/:id/students', authorize(UserRole.ADMIN), validateBody(addStudentSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { studentId } = req.body;

    const [batch, student] = await Promise.all([
      prisma.batch.findUnique({ where: { id } }),
      prisma.student.findUnique({ where: { id: studentId } }),
    ]);
    if (!batch) throw new AppError('Batch not found', 404, 'NOT_FOUND');
    if (!student) throw new AppError('Student not found', 404, 'NOT_FOUND');

    const updated = await prisma.$transaction(async (tx) => {
      const s = await tx.student.update({
        where: { id: studentId },
        data: {
          batchId: batch.id,
          trainerId: student.trainerId || batch.trainerId,
        },
      });

      await tx.batchStudentHistory.create({
        data: {
          batchId: batch.id,
          studentId,
          action: 'ADDED',
          changedById: req.user!.id,
          note: `Added to batch ${batch.batchCode}`,
        },
      });

      return s;
    });

    res.json({ success: true, student: updated });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/students/:studentId', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const studentId = String(req.params.studentId);

    const updated = await prisma.$transaction(async (tx) => {
      const s = await tx.student.update({
        where: { id: studentId },
        data: { batchId: null },
      });

      await tx.batchStudentHistory.create({
        data: {
          batchId: id,
          studentId,
          action: 'REMOVED',
          changedById: req.user!.id,
          note: 'Removed from batch by Admin',
        },
      });

      return s;
    });

    res.json({ success: true, student: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
