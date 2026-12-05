"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const validate_1 = require("../middleware/validate");
const errors_1 = require("../utils/errors");
const idGenerator_1 = require("../utils/idGenerator");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN, client_1.UserRole.TRAINER));
router.get('/', async (req, res, next) => {
    try {
        const isTrainer = req.user.role === client_1.UserRole.TRAINER;
        const batches = await prisma_1.prisma.batch.findMany({
            where: isTrainer ? { trainerId: req.user.trainerId } : {},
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
    }
    catch (err) {
        next(err);
    }
});
const batchSchema = zod_1.z.object({
    name: zod_1.z.string().min(2),
    courseId: zod_1.z.string().min(1),
    trainerId: zod_1.z.string().min(1),
    startDate: zod_1.z.string().min(4),
    endDate: zod_1.z.string().min(4),
    durationDays: zod_1.z.number().int().min(1).default(30),
    meetLink: zod_1.z.string().url(),
    description: zod_1.z.string().optional(),
    status: zod_1.z.nativeEnum(client_1.BatchStatus).optional().default(client_1.BatchStatus.UPCOMING),
});
router.post('/', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(batchSchema), async (req, res, next) => {
    try {
        const data = req.body;
        const batchCode = (0, idGenerator_1.generateBusinessCode)('BAT');
        const batch = await prisma_1.prisma.batch.create({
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
    }
    catch (err) {
        next(err);
    }
});
router.put('/:id', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(batchSchema.partial()), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.batch.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('Batch not found', 404, 'NOT_FOUND');
        const batch = await prisma_1.prisma.batch.update({
            where: { id },
            data: {
                ...req.body,
                ...(req.body.startDate ? { startDate: new Date(req.body.startDate) } : {}),
                ...(req.body.endDate ? { endDate: new Date(req.body.endDate) } : {}),
            },
            include: { course: true, trainer: true },
        });
        res.json({ success: true, batch });
    }
    catch (err) {
        next(err);
    }
});
const addStudentSchema = zod_1.z.object({
    studentId: zod_1.z.string().min(1),
});
router.post('/:id/students', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(addStudentSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { studentId } = req.body;
        const [batch, student] = await Promise.all([
            prisma_1.prisma.batch.findUnique({ where: { id } }),
            prisma_1.prisma.student.findUnique({ where: { id: studentId } }),
        ]);
        if (!batch)
            throw new errors_1.AppError('Batch not found', 404, 'NOT_FOUND');
        if (!student)
            throw new errors_1.AppError('Student not found', 404, 'NOT_FOUND');
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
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
                    changedById: req.user.id,
                    note: `Added to batch ${batch.batchCode}`,
                },
            });
            return s;
        });
        res.json({ success: true, student: updated });
    }
    catch (err) {
        next(err);
    }
});
router.delete('/:id/students/:studentId', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const studentId = String(req.params.studentId);
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const s = await tx.student.update({
                where: { id: studentId },
                data: { batchId: null },
            });
            await tx.batchStudentHistory.create({
                data: {
                    batchId: id,
                    studentId,
                    action: 'REMOVED',
                    changedById: req.user.id,
                    note: 'Removed from batch by Admin',
                },
            });
            return s;
        });
        res.json({ success: true, student: updated });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=batchRoutes.js.map