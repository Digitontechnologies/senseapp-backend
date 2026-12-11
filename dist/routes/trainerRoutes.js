"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const validate_1 = require("../middleware/validate");
const errors_1 = require("../utils/errors");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate);
router.get('/', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (_req, res, next) => {
    try {
        const trainers = await prisma_1.prisma.trainer.findMany({
            include: {
                _count: { select: { students: true, batches: true } },
            },
            orderBy: { createdAt: 'asc' },
        });
        res.json({ success: true, trainers });
    }
    catch (err) {
        next(err);
    }
});
router.get('/me/dashboard', (0, auth_1.authorize)(client_1.UserRole.TRAINER), async (req, res, next) => {
    try {
        if (!req.user.trainerId)
            throw new errors_1.AppError('Trainer profile missing', 404, 'NOT_FOUND');
        const trainer = await prisma_1.prisma.trainer.findUnique({
            where: { id: req.user.trainerId },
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
    }
    catch (err) {
        next(err);
    }
});
const createTrainerSchema = zod_1.z.object({
    name: zod_1.z.string().min(2),
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
    phone: zod_1.z.string().min(10),
    specialization: zod_1.z.string().optional(),
    bio: zod_1.z.string().optional(),
    meetLink: zod_1.z.string().url(),
});
router.post('/', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(createTrainerSchema), async (req, res, next) => {
    try {
        const { name, email, password, phone, specialization, bio, meetLink } = req.body;
        const normalizedEmail = email.toLowerCase().trim();
        const exists = await prisma_1.prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (exists)
            throw new errors_1.AppError('A user with this email already exists', 409, 'DUPLICATE_EMAIL');
        const passwordHash = await bcryptjs_1.default.hash(password, 12);
        const trainer = await prisma_1.prisma.$transaction(async (tx) => {
            const user = await tx.user.create({
                data: {
                    name,
                    email: normalizedEmail,
                    passwordHash,
                    role: client_1.UserRole.TRAINER,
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
    }
    catch (err) {
        next(err);
    }
});
const updateTrainerSchema = zod_1.z.object({
    name: zod_1.z.string().min(2).optional(),
    email: zod_1.z.string().email().optional(),
    password: zod_1.z.string().min(8).optional(),
    phone: zod_1.z.string().min(10).optional(),
    specialization: zod_1.z.string().optional(),
    bio: zod_1.z.string().optional(),
    meetLink: zod_1.z.string().url().optional(),
    isActive: zod_1.z.boolean().optional(),
});
router.put('/:id', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(updateTrainerSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.trainer.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('Trainer not found', 404, 'NOT_FOUND');
        const { password, email, ...trainerFields } = req.body;
        const normalizedEmail = email ? email.toLowerCase().trim() : undefined;
        if (normalizedEmail && normalizedEmail !== existing.email.toLowerCase()) {
            const emailOwner = await prisma_1.prisma.user.findUnique({ where: { email: normalizedEmail } });
            if (emailOwner && emailOwner.id !== existing.userId) {
                throw new errors_1.AppError('A user with this email already exists', 409, 'DUPLICATE_EMAIL');
            }
        }
        const passwordHash = password ? await bcryptjs_1.default.hash(password, 12) : undefined;
        const trainer = await prisma_1.prisma.$transaction(async (tx) => {
            const t = await tx.trainer.update({
                where: { id },
                data: {
                    ...trainerFields,
                    ...(normalizedEmail ? { email: normalizedEmail } : {}),
                },
            });
            if (typeof req.body.isActive === 'boolean' ||
                req.body.name ||
                req.body.phone ||
                normalizedEmail ||
                passwordHash) {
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
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=trainerRoutes.js.map