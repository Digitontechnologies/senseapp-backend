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
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN));
router.get('/', async (req, res, next) => {
    try {
        const status = req.query.status || '';
        const payments = await prisma_1.prisma.payment.findMany({
            where: status ? { status } : {},
            include: {
                registration: {
                    include: {
                        course: { select: { id: true, name: true } },
                        student: { select: { id: true, studentCode: true } },
                    },
                },
                verifiedBy: { select: { id: true, name: true } },
                history: { orderBy: { createdAt: 'desc' } },
            },
            orderBy: { updatedAt: 'desc' },
        });
        res.json({ success: true, payments });
    }
    catch (err) {
        next(err);
    }
});
const sendLinkSchema = zod_1.z.object({
    paymentLink: zod_1.z.string().url(),
});
router.post('/:id/send-link', (0, validate_1.validateBody)(sendLinkSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { paymentLink } = req.body;
        const existing = await prisma_1.prisma.payment.findUnique({
            where: { id },
            include: { registration: { include: { course: true } } },
        });
        if (!existing)
            throw new errors_1.AppError('Payment record not found', 404, 'NOT_FOUND');
        const token = existing.paymentProofToken || (0, idGenerator_1.generateSecureToken)(24);
        const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const p = await tx.payment.update({
                where: { id },
                data: {
                    paymentLink,
                    paymentProofToken: token,
                    paymentProofTokenExpiresAt: expiresAt,
                    status: client_1.PaymentStatus.PAYMENT_LINK_SENT,
                },
            });
            await tx.paymentHistory.create({
                data: {
                    paymentId: id,
                    previousStatus: existing.status,
                    newStatus: client_1.PaymentStatus.PAYMENT_LINK_SENT,
                    changedById: req.user.id,
                    note: `External payment link shared via email`,
                },
            });
            return p;
        });
        const proofUploadUrl = `${env_1.env.frontendUrl}/payment-proof/${token}`;
        const branding = await (0, emailService_1.getSystemBranding)();
        await (0, emailService_1.sendEmailWithLog)({
            to: existing.registration.email,
            subject: `Internship Fee Payment Link — ${existing.registration.course.name}`,
            templateName: 'payment_link_student',
            referenceType: 'Payment',
            referenceId: existing.id,
            html: (0, emailService_1.renderEmailLayout)({
                ...branding,
                title: 'Internship Fee Payment Instructions',
                bodyHtml: `
          <p>Dear <strong>${existing.registration.fullName}</strong>,</p>
          <p>To confirm your seat for <strong>${existing.registration.course.name}</strong> (Registration ID: <strong>${existing.registration.registrationCode}</strong>), please complete the fee payment of <strong>₹${existing.courseFee.toLocaleString('en-IN')}</strong>.</p>
          <p><strong>Step 1:</strong> Pay using our official payment link:</p>
          <p style="margin:16px 0;">
            <a href="${paymentLink}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
              Proceed to Payment
            </a>
          </p>
          <p><strong>Step 2:</strong> After completing the payment, upload your payment screenshot and UTR / Transaction Reference Number here:</p>
          <p style="margin:16px 0;">
            <a href="${proofUploadUrl}" style="display:inline-block;background-color:#0f172a;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:8px;font-weight:600;">
              Upload Payment Proof
            </a>
          </p>
        `,
            }),
        });
        res.json({ success: true, payment: updated, proofUploadUrl });
    }
    catch (err) {
        next(err);
    }
});
const verifySchema = zod_1.z.object({
    decision: zod_1.z.enum(['PAID', 'REJECTED']),
    note: zod_1.z.string().optional(),
});
router.patch('/:id/verify', (0, validate_1.validateBody)(verifySchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { decision, note } = req.body;
        const existing = await prisma_1.prisma.payment.findUnique({
            where: { id },
            include: { registration: { include: { course: true } } },
        });
        if (!existing)
            throw new errors_1.AppError('Payment record not found', 404, 'NOT_FOUND');
        const newStatus = decision === 'PAID' ? client_1.PaymentStatus.PAID : client_1.PaymentStatus.REJECTED;
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const p = await tx.payment.update({
                where: { id },
                data: {
                    status: newStatus,
                    verifiedById: req.user.id,
                    verificationDate: new Date(),
                    rejectionReason: decision === 'REJECTED' ? note || 'Payment proof could not be verified' : null,
                },
            });
            await tx.paymentHistory.create({
                data: {
                    paymentId: id,
                    previousStatus: existing.status,
                    newStatus,
                    changedById: req.user.id,
                    note: note || `Payment manually marked as ${newStatus} by Admin`,
                },
            });
            return p;
        });
        if (decision === 'PAID') {
            const branding = await (0, emailService_1.getSystemBranding)();
            await (0, emailService_1.sendEmailWithLog)({
                to: existing.registration.email,
                subject: `Payment Confirmed — ${existing.registration.course.name}`,
                templateName: 'payment_confirmed_student',
                referenceType: 'Payment',
                referenceId: existing.id,
                idempotencyKey: `payment-paid-${existing.id}`,
                html: (0, emailService_1.renderEmailLayout)({
                    ...branding,
                    title: 'Payment Verified & Confirmed',
                    bodyHtml: `
            <p>Dear <strong>${existing.registration.fullName}</strong>,</p>
            <p>We have verified your payment of <strong>₹${existing.courseFee.toLocaleString('en-IN')}</strong> (Transaction Ref: <strong>${existing.transactionRef || 'Verified'}</strong>).</p>
            <p>Our team will now confirm your student enrollment and assign your trainer & Google Meet batch details shortly.</p>
          `,
                }),
            });
        }
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: `PAYMENT_${decision}`,
            entityType: 'Payment',
            entityId: id,
            details: { note },
            ipAddress: req.ip,
        });
        res.json({ success: true, payment: updated });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=paymentRoutes.js.map