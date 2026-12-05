"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const fs_1 = __importDefault(require("fs"));
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const validate_1 = require("../middleware/validate");
const errors_1 = require("../utils/errors");
const idGenerator_1 = require("../utils/idGenerator");
const pdfService_1 = require("../services/pdfService");
const storageService_1 = require("../services/storageService");
const emailService_1 = require("../services/emailService");
const audit_1 = require("../utils/audit");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN, client_1.UserRole.TRAINER));
router.get('/recommendations', async (req, res, next) => {
    try {
        const isTrainer = req.user.role === client_1.UserRole.TRAINER;
        const recommendations = await prisma_1.prisma.certificateRecommendation.findMany({
            where: isTrainer ? { trainerId: req.user.trainerId } : {},
            include: {
                student: {
                    include: {
                        registration: { select: { fullName: true, email: true, collegeName: true } },
                        course: { select: { name: true, durationDays: true } },
                        batch: { select: { name: true, startDate: true, endDate: true } },
                    },
                },
                trainer: { select: { id: true, name: true } },
                certificate: true,
            },
            orderBy: { recommendedAt: 'desc' },
        });
        res.json({ success: true, recommendations });
    }
    catch (err) {
        next(err);
    }
});
const recommendSchema = zod_1.z.object({
    studentId: zod_1.z.string().min(1),
    remarks: zod_1.z.string().optional(),
});
router.post('/recommend', (0, auth_1.authorize)(client_1.UserRole.TRAINER), (0, validate_1.validateBody)(recommendSchema), async (req, res, next) => {
    try {
        const { studentId, remarks } = req.body;
        if (!req.user.trainerId)
            throw new errors_1.AppError('Trainer profile missing', 403, 'FORBIDDEN');
        const student = await prisma_1.prisma.student.findUnique({
            where: { id: studentId },
            include: { certificateRecommendation: true },
        });
        if (!student)
            throw new errors_1.AppError('Student not found', 404, 'NOT_FOUND');
        if (student.trainerId !== req.user.trainerId) {
            throw new errors_1.AppError('You can only recommend certificates for your assigned students', 403, 'FORBIDDEN');
        }
        if (student.trainingStatus !== client_1.TrainingStatus.COMPLETED) {
            throw new errors_1.AppError('Training status must be Completed before recommending a certificate', 400, 'TRAINING_NOT_COMPLETED');
        }
        if (student.certificateRecommendation) {
            throw new errors_1.AppError('Certificate recommendation already submitted for this student', 409, 'ALREADY_RECOMMENDED');
        }
        const recommendation = await prisma_1.prisma.certificateRecommendation.create({
            data: {
                studentId,
                trainerId: req.user.trainerId,
                remarks: remarks || 'Successfully completed 30-day internship training.',
                status: client_1.RecommendationStatus.PENDING,
            },
        });
        res.status(201).json({ success: true, recommendation });
    }
    catch (err) {
        next(err);
    }
});
const reviewRecSchema = zod_1.z.object({
    decision: zod_1.z.enum(['APPROVED', 'REJECTED']),
    reviewNote: zod_1.z.string().optional(),
    startDate: zod_1.z.string().optional(),
    endDate: zod_1.z.string().optional(),
});
router.patch('/recommendations/:id/review', (0, auth_1.authorize)(client_1.UserRole.ADMIN), (0, validate_1.validateBody)(reviewRecSchema), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const { decision, reviewNote, startDate, endDate } = req.body;
        const rec = await prisma_1.prisma.certificateRecommendation.findUnique({
            where: { id },
            include: {
                student: {
                    include: {
                        registration: true,
                        course: true,
                        batch: true,
                    },
                },
                certificate: true,
            },
        });
        if (!rec)
            throw new errors_1.AppError('Recommendation not found', 404, 'NOT_FOUND');
        const updatedRec = await prisma_1.prisma.certificateRecommendation.update({
            where: { id },
            data: {
                status: decision,
                reviewedById: req.user.id,
                reviewedAt: new Date(),
                reviewNote,
            },
        });
        let certificate = rec.certificate;
        if (decision === 'APPROVED') {
            const certCode = certificate?.certificateCode || (0, idGenerator_1.generateBusinessCode)('CERT');
            const certStart = startDate
                ? new Date(startDate)
                : rec.student.batch?.startDate || rec.student.trainingStartedAt || rec.student.confirmationDate;
            const certEnd = endDate
                ? new Date(endDate)
                : rec.student.batch?.endDate || rec.student.trainingCompletedAt || new Date();
            const pdfResult = await (0, pdfService_1.generateCertificatePdf)({
                certificateCode: certCode,
                studentName: rec.student.registration.fullName,
                courseName: rec.student.course.name,
                durationDays: rec.student.course.durationDays,
                startDate: certStart,
                endDate: certEnd,
            });
            certificate = await prisma_1.prisma.certificate.upsert({
                where: { studentId: rec.studentId },
                create: {
                    certificateCode: certCode,
                    studentId: rec.studentId,
                    recommendationId: rec.id,
                    startDate: certStart,
                    endDate: certEnd,
                    pdfPath: pdfResult.relativePath,
                    issuedById: req.user.id,
                    emailStatus: client_1.EmailDeliveryStatus.PENDING,
                },
                update: {
                    startDate: certStart,
                    endDate: certEnd,
                    pdfPath: pdfResult.relativePath,
                    issuedById: req.user.id,
                },
            });
            const branding = await (0, emailService_1.getSystemBranding)();
            const emailLog = await (0, emailService_1.sendEmailWithLog)({
                to: rec.student.registration.email,
                subject: `Internship Completion Certificate (${certCode}) — ${rec.student.course.name}`,
                templateName: 'certificate_issued_student',
                referenceType: 'Certificate',
                referenceId: certificate.id,
                idempotencyKey: `certificate-${certificate.id}`,
                html: (0, emailService_1.renderEmailLayout)({
                    ...branding,
                    title: 'Congratulations on Completing Your Internship!',
                    bodyHtml: `
              <p>Dear <strong>${rec.student.registration.fullName}</strong>,</p>
              <p>Congratulations on successfully completing your <strong>${rec.student.course.name}</strong> internship with ${branding.companyName}.</p>
              <p>Your verified Certificate of Completion (Certificate ID: <strong>${certCode}</strong>) is attached to this email.</p>
              <p>We wish you all the best in your career ahead!</p>
            `,
                }),
                attachments: [
                    {
                        filename: `${certCode}-Certificate.pdf`,
                        content: pdfResult.buffer,
                        contentType: 'application/pdf',
                    },
                ],
            });
            certificate = await prisma_1.prisma.certificate.update({
                where: { id: certificate.id },
                data: {
                    emailStatus: emailLog.status,
                    emailError: emailLog.errorMessage,
                    sentAt: emailLog.sentAt,
                },
            });
        }
        await (0, audit_1.recordAuditLog)({
            userId: req.user.id,
            action: `CERTIFICATE_${decision}`,
            entityType: 'CertificateRecommendation',
            entityId: id,
            ipAddress: req.ip,
        });
        res.json({ success: true, recommendation: updatedRec, certificate });
    }
    catch (err) {
        next(err);
    }
});
router.get('/', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (_req, res, next) => {
    try {
        const certificates = await prisma_1.prisma.certificate.findMany({
            include: {
                student: {
                    include: {
                        registration: { select: { fullName: true, email: true } },
                        course: { select: { name: true, durationDays: true } },
                    },
                },
            },
            orderBy: { issuedAt: 'desc' },
        });
        res.json({ success: true, certificates });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:id/download', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const cert = await prisma_1.prisma.certificate.findUnique({ where: { id } });
        if (!cert)
            throw new errors_1.AppError('Certificate not found', 404, 'NOT_FOUND');
        const absPath = storageService_1.storageService.resolveAbsolutePath(cert.pdfPath);
        if (!fs_1.default.existsSync(absPath))
            throw new errors_1.AppError('Certificate PDF not found', 404, 'FILE_NOT_FOUND');
        res.download(absPath, `${cert.certificateCode}.pdf`);
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=certificateRoutes.js.map