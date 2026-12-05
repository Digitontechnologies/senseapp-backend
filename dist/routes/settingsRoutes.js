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
const upload_1 = require("../middleware/upload");
const storageService_1 = require("../services/storageService");
const errors_1 = require("../utils/errors");
const audit_1 = require("../utils/audit");
const emailService_1 = require("../services/emailService");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN));
const settingsSchema = zod_1.z.object({
    companyName: zod_1.z.string().min(2).optional(),
    officialEmail: zod_1.z.string().email().optional(),
    contactNumber: zod_1.z.string().min(5).optional(),
    officeAddress: zod_1.z.string().min(5).optional(),
    authorizedSignatory: zod_1.z.string().min(2).optional(),
    signatoryTitle: zod_1.z.string().min(2).optional(),
    emailProvider: zod_1.z.enum(['SMTP', 'RESEND']).optional(),
    duplicateLeadWindowDays: zod_1.z.number().int().min(1).max(365).optional(),
    offerLetterConfig: zod_1.z.record(zod_1.z.unknown()).optional(),
    certificateConfig: zod_1.z.record(zod_1.z.unknown()).optional(),
    securityConfig: zod_1.z.record(zod_1.z.unknown()).optional(),
});
const createUserSchema = zod_1.z.object({
    name: zod_1.z.string().min(2),
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(8),
    role: zod_1.z.nativeEnum(client_1.UserRole),
    phone: zod_1.z.string().optional(),
    meetLink: zod_1.z.string().url().optional(),
    specialization: zod_1.z.string().optional(),
});
router.get('/', async (_req, res, next) => {
    try {
        let settings = await prisma_1.prisma.systemSetting.findUnique({ where: { id: 'default' } });
        if (!settings) {
            settings = await prisma_1.prisma.systemSetting.create({ data: { id: 'default' } });
        }
        res.json({ success: true, settings });
    }
    catch (err) {
        next(err);
    }
});
router.put('/', (0, validate_1.validateBody)(settingsSchema), async (req, res, next) => {
    try {
        const settings = await prisma_1.prisma.systemSetting.upsert({
            where: { id: 'default' },
            update: req.body,
            create: { id: 'default', ...req.body },
        });
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'UPDATE_SETTINGS',
            entityType: 'SystemSetting',
            entityId: 'default',
            ipAddress: req.ip,
        });
        res.json({ success: true, settings });
    }
    catch (err) {
        next(err);
    }
});
router.post('/logo', upload_1.imageUpload.single('logo'), async (req, res, next) => {
    try {
        if (!req.file)
            throw new errors_1.AppError('Logo image is required', 400, 'FILE_REQUIRED');
        const saved = storageService_1.storageService.saveBuffer('branding', req.file.originalname, req.file.buffer);
        const settings = await prisma_1.prisma.systemSetting.upsert({
            where: { id: 'default' },
            update: { logoPath: saved.relativePath },
            create: { id: 'default', logoPath: saved.relativePath },
        });
        res.json({ success: true, settings });
    }
    catch (err) {
        next(err);
    }
});
router.get('/users', async (_req, res, next) => {
    try {
        const users = await prisma_1.prisma.user.findMany({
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
    }
    catch (err) {
        next(err);
    }
});
router.post('/users', (0, validate_1.validateBody)(createUserSchema), async (req, res, next) => {
    try {
        const { name, email, password, role, phone, meetLink, specialization } = req.body;
        const normalizedEmail = email.toLowerCase().trim();
        const exists = await prisma_1.prisma.user.findUnique({ where: { email: normalizedEmail } });
        if (exists)
            throw new errors_1.AppError('Email already exists', 409, 'DUPLICATE_EMAIL');
        const passwordHash = await bcryptjs_1.default.hash(password, 12);
        const user = await prisma_1.prisma.$transaction(async (tx) => {
            const created = await tx.user.create({
                data: { name, email: normalizedEmail, passwordHash, role, phone },
            });
            if (role === client_1.UserRole.TRAINER) {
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
    }
    catch (err) {
        next(err);
    }
});
router.patch('/users/:id/toggle', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        if (id === req.user.id) {
            throw new errors_1.AppError('You cannot deactivate your own admin account', 400, 'SELF_DEACTIVATE');
        }
        const existing = await prisma_1.prisma.user.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('User not found', 404, 'NOT_FOUND');
        const updated = await prisma_1.prisma.user.update({
            where: { id },
            data: { isActive: !existing.isActive },
            select: { id: true, name: true, email: true, role: true, isActive: true },
        });
        res.json({ success: true, user: updated });
    }
    catch (err) {
        next(err);
    }
});
router.get('/email-logs', async (_req, res, next) => {
    try {
        const logs = await prisma_1.prisma.notificationLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: 100,
        });
        res.json({ success: true, logs });
    }
    catch (err) {
        next(err);
    }
});
router.post('/email-logs/:id/retry', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const log = await prisma_1.prisma.notificationLog.findUnique({ where: { id } });
        if (!log)
            throw new errors_1.AppError('Email log not found', 404, 'NOT_FOUND');
        const branding = await (0, emailService_1.getSystemBranding)();
        const updated = await (0, emailService_1.sendEmailWithLog)({
            to: log.recipient,
            subject: log.subject || 'Notification from Senseapp Technology',
            templateName: log.templateName,
            referenceType: log.referenceType || undefined,
            referenceId: log.referenceId || undefined,
            idempotencyKey: log.idempotencyKey || undefined,
            html: (0, emailService_1.renderEmailLayout)({
                ...branding,
                title: log.subject || 'Notification',
                bodyHtml: `<p>This is a retried notification for reference <strong>${log.referenceId || 'N/A'}</strong>.</p>`,
            }),
        });
        res.json({ success: true, log: updated });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=settingsRoutes.js.map