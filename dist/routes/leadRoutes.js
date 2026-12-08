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
const env_1 = require("../config/env");
const emailService_1 = require("../services/emailService");
const audit_1 = require("../utils/audit");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN, client_1.UserRole.TELECALLER));
router.get('/', async (req, res, next) => {
    try {
        const search = req.query.search || '';
        const courseId = req.query.courseId || '';
        const status = req.query.status || '';
        const dueToday = req.query.dueToday === 'true';
        const where = { deletedAt: null };
        if (search.trim()) {
            where.OR = [
                { studentName: { contains: search.trim(), mode: 'insensitive' } },
                { phone: { contains: search.trim(), mode: 'insensitive' } },
                { email: { contains: search.trim(), mode: 'insensitive' } },
                { leadCode: { contains: search.trim(), mode: 'insensitive' } },
                { collegeName: { contains: search.trim(), mode: 'insensitive' } },
            ];
        }
        if (courseId)
            where.courseId = courseId;
        if (status)
            where.status = status;
        if (dueToday) {
            const start = new Date();
            start.setHours(0, 0, 0, 0);
            const end = new Date();
            end.setHours(23, 59, 59, 999);
            where.nextFollowUpDate = { gte: start, lte: end };
        }
        const leads = await prisma_1.prisma.lead.findMany({
            where,
            include: {
                course: { select: { id: true, name: true, code: true } },
                assignedTo: { select: { id: true, name: true, email: true } },
                registration: { select: { id: true, registrationCode: true, status: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json({ success: true, leads });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:id', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const lead = await prisma_1.prisma.lead.findUnique({
            where: { id },
            include: {
                course: true,
                assignedTo: { select: { id: true, name: true, email: true } },
                registration: true,
                activities: {
                    include: { user: { select: { id: true, name: true, role: true } } },
                    orderBy: { createdAt: 'desc' },
                },
            },
        });
        if (!lead || lead.deletedAt)
            throw new errors_1.AppError('Lead not found', 404, 'NOT_FOUND');
        res.json({ success: true, lead });
    }
    catch (err) {
        next(err);
    }
});
const activitySchema = zod_1.z.object({
    status: zod_1.z.nativeEnum(client_1.LeadStatus).optional(),
    note: zod_1.z.string().min(1).max(2000),
    nextFollowUpDate: zod_1.z.string().nullable().optional(),
});
router.patch('/:id/activity', (0, validate_1.validateBody)(activitySchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.lead.findUnique({ where: { id } });
        if (!existing || existing.deletedAt)
            throw new errors_1.AppError('Lead not found', 404, 'NOT_FOUND');
        const { status, note, nextFollowUpDate } = req.body;
        const nextStatus = status ?? existing.status;
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const lead = await tx.lead.update({
                where: { id },
                data: {
                    status: nextStatus,
                    lastContactDate: new Date(),
                    nextFollowUpDate: nextFollowUpDate === null
                        ? null
                        : nextFollowUpDate
                            ? new Date(nextFollowUpDate)
                            : existing.nextFollowUpDate,
                    notes: note,
                },
            });
            await tx.leadActivity.create({
                data: {
                    leadId: id,
                    userId: req.user.id,
                    actionType: status && status !== existing.status ? 'STATUS_AND_NOTE' : 'CALL_NOTE',
                    previousStatus: existing.status,
                    newStatus: nextStatus,
                    note,
                    nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
                },
            });
            return lead;
        });
        res.json({ success: true, lead: updated });
    }
    catch (err) {
        next(err);
    }
});
const assignSchema = zod_1.z.object({
    telecallerId: zod_1.z.string().min(1),
});
router.patch('/:id/assign', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(assignSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { telecallerId } = req.body;
        const telecaller = await prisma_1.prisma.user.findFirst({
            where: { id: telecallerId, role: client_1.UserRole.TELECALLER, isActive: true },
        });
        if (!telecaller)
            throw new errors_1.AppError('Telecaller not found or inactive', 404, 'NOT_FOUND');
        const existing = await prisma_1.prisma.lead.findUnique({ where: { id } });
        if (!existing)
            throw new errors_1.AppError('Lead not found', 404, 'NOT_FOUND');
        const lead = await prisma_1.prisma.$transaction(async (tx) => {
            const updated = await tx.lead.update({
                where: { id },
                data: {
                    assignedToId: telecaller.id,
                    status: existing.status === client_1.LeadStatus.NEW ? client_1.LeadStatus.ASSIGNED : existing.status,
                },
            });
            await tx.leadActivity.create({
                data: {
                    leadId: id,
                    userId: req.user.id,
                    actionType: 'ASSIGNED_TELECALLER',
                    previousStatus: existing.status,
                    newStatus: updated.status,
                    note: `Lead assigned to ${telecaller.name}`,
                },
            });
            return updated;
        });
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'ASSIGN_LEAD',
            entityType: 'Lead',
            entityId: id,
            details: { telecallerId },
            ipAddress: req.ip,
        });
        res.json({ success: true, lead });
    }
    catch (err) {
        next(err);
    }
});
router.post('/:id/send-registration-link', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const lead = await prisma_1.prisma.lead.findUnique({
            where: { id },
            include: { course: true, registration: true },
        });
        if (!lead || lead.deletedAt)
            throw new errors_1.AppError('Lead not found', 404, 'NOT_FOUND');
        if (lead.registration) {
            throw new errors_1.AppError('This student has already completed registration.', 409, 'ALREADY_REGISTERED');
        }
        const token = lead.registrationToken || (0, idGenerator_1.generateSecureToken)(24);
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days expiry
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const l = await tx.lead.update({
                where: { id },
                data: {
                    registrationToken: token,
                    registrationTokenExpiresAt: expiresAt,
                    status: client_1.LeadStatus.REGISTRATION_LINK_SENT,
                    lastContactDate: new Date(),
                },
            });
            await tx.leadActivity.create({
                data: {
                    leadId: id,
                    userId: req.user.id,
                    actionType: 'REGISTRATION_LINK_SENT',
                    previousStatus: lead.status,
                    newStatus: client_1.LeadStatus.REGISTRATION_LINK_SENT,
                    note: `Unique registration link emailed to ${lead.email}`,
                },
            });
            return l;
        });
        const registrationUrl = `${env_1.env.frontendUrl}/register/${token}`;
        const branding = await (0, emailService_1.getSystemBranding)();
        await (0, emailService_1.sendEmailWithLog)({
            to: lead.email,
            subject: `Complete Your Internship Registration — ${lead.course.name}`,
            templateName: 'registration_link_student',
            referenceType: 'Lead',
            referenceId: lead.id,
            html: (0, emailService_1.renderEmailLayout)({
                ...branding,
                title: 'Complete Your Internship Registration',
                bodyHtml: `
          <p style="margin:0 0 14px;">Dear <strong>${lead.studentName}</strong>,</p>
          <p style="margin:0 0 14px;">Thank you for your interest in the <strong>${lead.course.name}</strong> at <strong>${branding.companyName}</strong></p>
          <p style="margin:0 0 22px;">Please use the secure link below to complete your official internship registration form (valid for 7 days):</p>
          <p style="margin:0 0 24px;">
            <a href="${registrationUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:8px;font-weight:600;font-size:14px;">
              Complete Registration Form
            </a>
          </p>
          <div style="padding:14px 16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;color:#64748b;word-break:break-all;">
            <div style="font-weight:600;color:#475569;margin-bottom:4px;">Direct Registration Link</div>
            <a href="${registrationUrl}" style="color:#2563eb;text-decoration:none;">${registrationUrl}</a>
          </div>
        `,
            }),
        });
        res.json({
            success: true,
            registrationUrl,
            lead: updated,
        });
    }
    catch (err) {
        next(err);
    }
});
router.delete('/:id', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const lead = await prisma_1.prisma.lead.findUnique({ where: { id } });
        if (!lead || lead.deletedAt)
            throw new errors_1.AppError('Lead not found', 404, 'NOT_FOUND');
        await prisma_1.prisma.lead.update({
            where: { id },
            data: { deletedAt: new Date() },
        });
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'LEAD_DELETED',
            entityType: 'Lead',
            entityId: id,
            details: { leadCode: lead.leadCode, studentName: lead.studentName },
            ipAddress: req.ip,
        });
        res.json({ success: true, message: 'Lead deleted successfully' });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=leadRoutes.js.map