import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';

const router = Router();

const courseSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(3).max(160),
  description: z.string().min(10),
  highlights: z.array(z.string()).optional().default([]),
  durationDays: z.number().int().min(1).max(365).optional().default(30),
  trainingMode: z.string().min(2).optional().default('Online'),
  platform: z.string().min(2).optional().default('Google Meet'),
  currentFee: z.number().int().min(0),
  feeChangeReason: z.string().optional(),
  isActive: z.boolean().optional().default(true),
});

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

router.get('/', authenticate, async (_req, res, next) => {
  try {
    const courses = await prisma.course.findMany({
      orderBy: { createdAt: 'asc' },
      include: {
        _count: {
          select: { leads: true, registrations: true, students: true, batches: true },
        },
      },
    });
    res.json({ success: true, courses });
  } catch (err) {
    next(err);
  }
});

router.post('/', authenticate, authorize(UserRole.ADMIN), validateBody(courseSchema), async (req, res, next) => {
  try {
    const data = req.body;
    const slug = toSlug(data.name);

    const existing = await prisma.course.findFirst({
      where: { OR: [{ code: data.code }, { slug }] },
    });
    if (existing) {
      throw new AppError('A course with this code or name already exists', 409, 'DUPLICATE_COURSE');
    }

    const course = await prisma.course.create({
      data: {
        code: data.code,
        name: data.name,
        slug,
        description: data.description,
        highlights: data.highlights,
        durationDays: data.durationDays,
        trainingMode: data.trainingMode,
        platform: data.platform,
        currentFee: data.currentFee,
        isActive: data.isActive,
      },
    });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'CREATE_COURSE',
      entityType: 'Course',
      entityId: course.id,
      details: { name: course.name, currentFee: course.currentFee },
      ipAddress: req.ip,
    });

    res.status(201).json({ success: true, course });
  } catch (err) {
    next(err);
  }
});

router.put('/:id', authenticate, authorize(UserRole.ADMIN), validateBody(courseSchema.partial()), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.course.findUnique({ where: { id } });
    if (!existing) throw new AppError('Course not found', 404, 'NOT_FOUND');

    const { feeChangeReason, ...rest } = req.body;
    const updated = await prisma.$transaction(async (tx) => {
      if (typeof rest.currentFee === 'number' && rest.currentFee !== existing.currentFee) {
        await tx.courseFeeHistory.create({
          data: {
            courseId: existing.id,
            previousFee: existing.currentFee,
            newFee: rest.currentFee,
            changedById: req.user!.id,
            reason: feeChangeReason || 'Admin fee update',
          },
        });
      }

      return tx.course.update({
        where: { id: existing.id },
        data: {
          ...rest,
          slug: rest.name ? toSlug(rest.name) : undefined,
        },
      });
    });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'UPDATE_COURSE',
      entityType: 'Course',
      entityId: updated.id,
      details: { previousFee: existing.currentFee, newFee: updated.currentFee },
      ipAddress: req.ip,
    });

    res.json({ success: true, course: updated });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/toggle', authenticate, authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.course.findUnique({ where: { id } });
    if (!existing) throw new AppError('Course not found', 404, 'NOT_FOUND');

    const course = await prisma.course.update({
      where: { id },
      data: { isActive: !existing.isActive },
    });

    res.json({ success: true, course });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/fee-history', authenticate, authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const history = await prisma.courseFeeHistory.findMany({
      where: { courseId: id },
      include: { changedBy: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, history });
  } catch (err) {
    next(err);
  }
});

export default router;
