"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const validate_1 = require("../middleware/validate");
const errors_1 = require("../utils/errors");
const audit_1 = require("../utils/audit");
const router = (0, express_1.Router)();
const courseSchema = zod_1.z.object({
    code: zod_1.z.string().min(2).max(20),
    name: zod_1.z.string().min(3).max(160),
    description: zod_1.z.string().min(10),
    highlights: zod_1.z.array(zod_1.z.string()).optional().default([]),
    durationDays: zod_1.z.number().int().min(1).max(365).optional().default(30),
    trainingMode: zod_1.z.string().min(2).optional().default('Online'),
    platform: zod_1.z.string().min(2).optional().default('Google Meet'),
    currentFee: zod_1.z.number().int().min(0),
    feeChangeReason: zod_1.z.string().optional(),
    isActive: zod_1.z.boolean().optional().default(true),
});
function toSlug(name) {
    return name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
}
router.get('/', auth_1.authenticate, async (_req, res, next) => {
    try {
        const courses = await prisma_1.prisma.course.findMany({
            orderBy: { createdAt: 'asc' },
            include: {
                _count: {
                    select: { leads: true, registrations: true, students: true, batches: true },
                },
            },
        });
        res.json({ success: true, courses });
    }
    catch (err) {
        next(err);
    }
});
router.post('/', auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(courseSchema), async (req, res, next) => {
    try {
        const data = req.body;
        const slug = toSlug(data.name);
        const existing = await prisma_1.prisma.course.findFirst({
            where: { OR: [{ code: data.code }, { slug }] },
        });
        if (existing) {
            throw new errors_1.AppError('A course with this code or name already exists', 409, 'DUPLICATE_COURSE');
        }
        const course = await prisma_1.prisma.course.create({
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
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'CREATE_COURSE',
            entityType: 'Course',
            entityId: course.id,
            details: { name: course.name, currentFee: course.currentFee },
            ipAddress: req.ip,
        });
        res.status(201).json({ success: true, course });
    }
    catch (err) {
        next(err);
    }
});
router.put('/:id', auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(courseSchema.partial()), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.course.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('Course not found', 404, 'NOT_FOUND');
        const { feeChangeReason, ...rest } = req.body;
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            if (typeof rest.currentFee === 'number' && rest.currentFee !== existing.currentFee) {
                await tx.courseFeeHistory.create({
                    data: {
                        courseId: existing.id,
                        previousFee: existing.currentFee,
                        newFee: rest.currentFee,
                        changedById: req.user.id,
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
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'UPDATE_COURSE',
            entityType: 'Course',
            entityId: updated.id,
            details: { previousFee: existing.currentFee, newFee: updated.currentFee },
            ipAddress: req.ip,
        });
        res.json({ success: true, course: updated });
    }
    catch (err) {
        next(err);
    }
});
router.patch('/:id/toggle', auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.course.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('Course not found', 404, 'NOT_FOUND');
        const course = await prisma_1.prisma.course.update({
            where: { id },
            data: { isActive: !existing.isActive },
        });
        res.json({ success: true, course });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:id/fee-history', auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const history = await prisma_1.prisma.courseFeeHistory.findMany({
            where: { courseId: id },
            include: { changedBy: { select: { id: true, name: true, email: true } } },
            orderBy: { createdAt: 'desc' },
        });
        res.json({ success: true, history });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=courseRoutes.js.map