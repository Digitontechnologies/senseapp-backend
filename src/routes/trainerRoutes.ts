import { Router } from 'express';
import { UserRole } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';

const router = Router();
router.use(authenticate);

router.get('/', authorize(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const trainers = await prisma.trainer.findMany({
      include: {
        _count: { select: { students: true, batches: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ success: true, trainers });
  } catch (err) {
    next(err);
  }
});

router.get('/me/dashboard', authorize(UserRole.TRAINER), async (req, res, next) => {
  try {
    if (!req.user!.trainerId) throw new AppError('Trainer profile missing', 404, 'NOT_FOUND');

    const trainer = await prisma.trainer.findUnique({
      where: { id: req.user!.trainerId },
      include: {
        batches: {
          include: {
            course: true,
            _count: { select: { students: true } },
          },
          orderBy: { startDate: 'desc' },
        },
        students: {
          include: {
            course: true,
            batch: true,
            registration: {
              select: {
                fullName: true,
                email: true,
                phone: true,
                collegeName: true,
                degree: true,
                department: true,
                yearOfStudy: true,
                profilePhotoPath: true,
              },
            },
            certificateRecommendation: true,
            certificate: true,
          },
          orderBy: { confirmationDate: 'desc' },
        },
      },
    });

    res.json({ success: true, trainer });
  } catch (err) {
    next(err);
  }
});

const createTrainerSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8),
  phone: z.string().min(10),
  specialization: z.string().optional(),
  bio: z.string().optional(),
  meetLink: z.string().url(),
});

router.post('/', authorize(UserRole.ADMIN), validateBody(createTrainerSchema), async (req, res, next) => {
  try {
    const { name, email, password, phone, specialization, bio, meetLink } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const exists = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (exists) throw new AppError('A user with this email already exists', 409, 'DUPLICATE_EMAIL');

    const passwordHash = await bcrypt.hash(password, 12);

    const trainer = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name,
          email: normalizedEmail,
          passwordHash,
          role: UserRole.TRAINER,
          phone,
          isActive: true,
        },
      });
      return tx.trainer.create({
        data: {
          userId: user.id,
          name,
          email: normalizedEmail,
          phone,
          specialization,
          bio,
          meetLink,
        },
      });
    });

    res.status(201).json({ success: true, trainer });
  } catch (err) {
    next(err);
  }
});

const updateTrainerSchema = z.object({
  name: z.string().min(2).optional(),
  email: z.string().email().optional(),
  password: z.string().min(8).optional(),
  phone: z.string().min(10).optional(),
  specialization: z.string().optional(),
  bio: z.string().optional(),
  meetLink: z.string().url().optional(),
  isActive: z.boolean().optional(),
});

router.put('/:id', authorize(UserRole.ADMIN), validateBody(updateTrainerSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.trainer.findUnique({ where: { id } });
    if (!existing) throw new AppError('Trainer not found', 404, 'NOT_FOUND');

    const { password, email, ...trainerFields } = req.body;
    const normalizedEmail = email ? email.toLowerCase().trim() : undefined;

    if (normalizedEmail && normalizedEmail !== existing.email.toLowerCase()) {
      const emailOwner = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (emailOwner && emailOwner.id !== existing.userId) {
        throw new AppError('A user with this email already exists', 409, 'DUPLICATE_EMAIL');
      }
    }

    const passwordHash = password ? await bcrypt.hash(password, 12) : undefined;

    const trainer = await prisma.$transaction(async (tx) => {
      const t = await tx.trainer.update({
        where: { id },
        data: {
          ...trainerFields,
          ...(normalizedEmail ? { email: normalizedEmail } : {}),
        },
      });
      if (
        typeof req.body.isActive === 'boolean' ||
        req.body.name ||
        req.body.phone ||
        normalizedEmail ||
        passwordHash
      ) {
        await tx.user.update({
          where: { id: existing.userId },
          data: {
            ...(req.body.name ? { name: req.body.name } : {}),
            ...(req.body.phone ? { phone: req.body.phone } : {}),
            ...(normalizedEmail ? { email: normalizedEmail } : {}),
            ...(passwordHash ? { passwordHash } : {}),
            ...(typeof req.body.isActive === 'boolean' ? { isActive: req.body.isActive } : {}),
          },
        });
      }
      return t;
    });

    res.json({ success: true, trainer });
  } catch (err) {
    next(err);
  }
});

export default router;
