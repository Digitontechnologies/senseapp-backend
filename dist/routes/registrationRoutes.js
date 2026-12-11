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
const pdfService_1 = require("../services/pdfService");
const emailService_1 = require("../services/emailService");
const audit_1 = require("../utils/audit");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN, client_1.UserRole.TELECALLER));
router.get('/', async (req, res, next) => {
    try {
        const status = req.query.status || '';
        const courseId = req.query.courseId || '';
        const registrations = await prisma_1.prisma.registration.findMany({
            where: {
                ...(status ? { status } : {}),
                ...(courseId ? { courseId } : {}),
            },
            include: {
                course: { select: { id: true, name: true, code: true, durationDays: true, trainingMode: true } },
                lead: { select: { id: true, leadCode: true, source: true } },
                offerLetter: true,
                payment: true,
                student: { select: { id: true, studentCode: true, trainingStatus: true } },
            },
            orderBy: { submittedAt: 'desc' },
        });
        res.json({ success: true, registrations });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:id', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const registration = await prisma_1.prisma.registration.findUnique({
            where: { id },
            include: {
                course: true,
                lead: true,
                reviewedBy: { select: { id: true, name: true, email: true } },
                offerLetter: true,
                payment: { include: { history: { orderBy: { createdAt: 'desc' } } } },
                student: { include: { trainer: true, batch: true } },
            },
        });
        if (!registration)
            throw new errors_1.AppError('Registration not found', 404, 'NOT_FOUND');
        res.json({ success: true, registration });
    }
    catch (err) {
        next(err);
    }
});
const reviewSchema = zod_1.z.object({
    status: zod_1.z.enum(['APPROVED', 'REJECTED', 'MORE_INFO_REQUIRED']),
    reviewNotes: zod_1.z.string().optional(),
    startDate: zod_1.z.string().optional(),
});
router.patch('/:id/review', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(reviewSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { status, reviewNotes, startDate } = req.body;
        const existing = await prisma_1.prisma.registration.findUnique({
            where: { id },
            include: { course: true, offerLetter: true, payment: true },
        });
        if (!existing)
            throw new errors_1.AppError('Registration not found', 404, 'NOT_FOUND');
        if (status === 'APPROVED' && existing.payment?.status !== client_1.PaymentStatus.PAID) {
            throw new errors_1.AppError('Payment status must be PAID before approving and sending the Offer Letter.', 400, 'PAYMENT_NOT_PAID');
        }
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const reg = await tx.registration.update({
                where: { id },
                data: {
                    status: status,
                    reviewNotes: reviewNotes || null,
                    reviewedById: req.user.id,
                    reviewedAt: new Date(),
                },
            });
            if (status === 'APPROVED') {
                if (existing.leadId) {
                    await tx.lead.update({
                        where: { id: existing.leadId },
                        data: { status: client_1.LeadStatus.CONVERTED },
                    });
                }
                if (!existing.payment) {
                    await tx.payment.create({
                        data: {
                            registrationId: existing.id,
                            courseFee: existing.feeSnapshot,
                            status: client_1.PaymentStatus.NOT_REQUESTED,
                            history: {
                                create: {
                                    newStatus: client_1.PaymentStatus.NOT_REQUESTED,
                                    changedById: req.user.id,
                                    note: 'Payment record initialized on registration approval',
                                },
                            },
                        },
                    });
                }
            }
            if (status === 'REJECTED') {
                if (existing.leadId) {
                    await tx.lead.update({
                        where: { id: existing.leadId },
                        data: { status: client_1.LeadStatus.LOST },
                    });
                }
                if (existing.payment && existing.payment.status !== client_1.PaymentStatus.PAID) {
                    await tx.payment.update({
                        where: { id: existing.payment.id },
                        data: {
                            status: client_1.PaymentStatus.REJECTED,
                            rejectionReason: reviewNotes || 'Registration rejected by Admin',
                        },
                    });
                    await tx.paymentHistory.create({
                        data: {
                            paymentId: existing.payment.id,
                            previousStatus: existing.payment.status,
                            newStatus: client_1.PaymentStatus.REJECTED,
                            changedById: req.user.id,
                            note: reviewNotes || 'Payment closed because registration was rejected',
                        },
                    });
                }
            }
            return reg;
        });
        let offerLetter = existing.offerLetter;
        // On Approval, generate & email Offer Letter PDF ONLY if payment is already PAID
        if (status === 'APPROVED' && existing.payment?.status === client_1.PaymentStatus.PAID) {
            const offerCode = offerLetter?.offerCode || (0, idGenerator_1.generateBusinessCode)('OFR');
            const parsedStartDate = startDate ? new Date(startDate) : (offerLetter?.startDate || new Date());
            const pdfResult = await (0, pdfService_1.generateOfferLetterPdf)({
                offerCode,
                studentName: existing.fullName,
                studentAddress: existing.fullAddress,
                courseName: existing.course.name,
                durationDays: existing.course.durationDays,
                trainingMode: existing.course.trainingMode,
                startDate: parsedStartDate,
                registrationCode: existing.registrationCode,
            });
            offerLetter = await prisma_1.prisma.offerLetter.upsert({
                where: { registrationId: existing.id },
                create: {
                    offerCode,
                    registrationId: existing.id,
                    startDate: parsedStartDate,
                    pdfPath: pdfResult.relativePath,
                    generatedById: req.user.id,
                    emailStatus: client_1.EmailDeliveryStatus.PENDING,
                },
                update: {
                    startDate: parsedStartDate,
                    pdfPath: pdfResult.relativePath,
                    generatedById: req.user.id,
                },
            });
            const branding = await (0, emailService_1.getSystemBranding)();
            const emailLog = await (0, emailService_1.sendEmailWithLog)({
                to: existing.email,
                subject: `Internship Offer Letter (${offerCode}) — ${existing.course.name}`,
                templateName: 'registration_approved_offer_letter',
                referenceType: 'OfferLetter',
                referenceId: offerLetter.id,
                idempotencyKey: `offer-letter-${offerLetter.id}`,
                html: (0, emailService_1.renderEmailLayout)({
                    ...branding,
                    title: 'Congratulations! Your Internship Registration is Approved',
                    bodyHtml: `
            <p>Dear <strong>${existing.fullName}</strong>,</p>
            <p>We are delighted to inform you that your registration (<strong>${existing.registrationCode}</strong>) for the <strong>${existing.course.name}</strong> has been <strong>approved</strong>.</p>
            <p>Please find your official Internship Offer Letter (<strong>${offerCode}</strong>) attached to this email as a PDF.</p>
            <p>You will receive the payment link shortly to confirm your seat.</p>
          `,
                }),
                attachments: [
                    {
                        filename: `${offerCode}-Offer-Letter.pdf`,
                        content: pdfResult.buffer,
                        contentType: 'application/pdf',
                    },
                ],
            });
            offerLetter = await prisma_1.prisma.offerLetter.update({
                where: { id: offerLetter.id },
                data: {
                    emailStatus: emailLog.status,
                    emailError: emailLog.errorMessage,
                    sentAt: emailLog.sentAt,
                },
            });
        }
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: `REGISTRATION_${status}`,
            entityType: 'Registration',
            entityId: id,
            details: { reviewNotes },
            ipAddress: req.ip,
        });
        res.json({ success: true, registration: updated, offerLetter });
    }
    catch (err) {
        next(err);
    }
});
router.delete('/:id', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const existing = await prisma_1.prisma.registration.findUnique({
            where: { id },
            include: { student: true, payment: true, offerLetter: true },
        });
        if (!existing)
            throw new errors_1.AppError('Registration not found', 404, 'NOT_FOUND');
        if (status === 'APPROVED' && existing.payment?.status !== client_1.PaymentStatus.PAID) {
            throw new errors_1.AppError('Payment status must be PAID before approving and sending the Offer Letter.', 400, 'PAYMENT_NOT_PAID');
        }
        await prisma_1.prisma.$transaction(async (tx) => {
            if (existing.student) {
                await tx.certificate.deleteMany({ where: { studentId: existing.student.id } });
                await tx.certificateRecommendation.deleteMany({ where: { studentId: existing.student.id } });
                await tx.batchStudentHistory.deleteMany({ where: { studentId: existing.student.id } });
                await tx.trainerAssignmentHistory.deleteMany({ where: { studentId: existing.student.id } });
                await tx.student.delete({ where: { id: existing.student.id } });
            }
            if (existing.payment) {
                await tx.paymentHistory.deleteMany({ where: { paymentId: existing.payment.id } });
                await tx.payment.delete({ where: { id: existing.payment.id } });
            }
            if (existing.offerLetter) {
                await tx.offerLetter.delete({ where: { id: existing.offerLetter.id } });
            }
            await tx.registration.delete({ where: { id } });
        });
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: 'REGISTRATION_DELETED',
            entityType: 'Registration',
            entityId: id,
            details: { registrationCode: existing.registrationCode, fullName: existing.fullName },
            ipAddress: req.ip,
        });
        res.json({ success: true, message: 'Registration deleted successfully' });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=registrationRoutes.js.map