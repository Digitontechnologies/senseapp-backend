"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const fs_1 = __importDefault(require("fs"));
const client_1 = require("@prisma/client");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const errors_1 = require("../utils/errors");
const storageService_1 = require("../services/storageService");
const pdfService_1 = require("../services/pdfService");
const emailService_1 = require("../services/emailService");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN));
router.get('/', async (_req, res, next) => {
    try {
        const offerLetters = await prisma_1.prisma.offerLetter.findMany({
            include: {
                registration: {
                    select: {
                        id: true,
                        registrationCode: true,
                        fullName: true,
                        email: true,
                        course: { select: { name: true, durationDays: true, trainingMode: true } },
                    },
                },
            },
            orderBy: { createdAt: 'desc' },
        });
        res.json({ success: true, offerLetters });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:id/download', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const offer = await prisma_1.prisma.offerLetter.findUnique({ where: { id } });
        if (!offer)
            throw new errors_1.AppError('Offer letter not found', 404, 'NOT_FOUND');
        const absPath = storageService_1.storageService.resolveAbsolutePath(offer.pdfPath);
        if (!fs_1.default.existsSync(absPath))
            throw new errors_1.AppError('PDF file not found on storage', 404, 'FILE_NOT_FOUND');
        res.download(absPath, `${offer.offerCode}.pdf`);
    }
    catch (err) {
        next(err);
    }
});
router.post('/:id/regenerate', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const offer = await prisma_1.prisma.offerLetter.findUnique({
            where: { id },
            include: { registration: { include: { course: true, payment: true, student: true } } },
        });
        if (!offer)
            throw new errors_1.AppError('Offer letter not found', 404, 'NOT_FOUND');
        if (!offer.registration.payment || offer.registration.payment.status !== client_1.PaymentStatus.PAID) {
            throw new errors_1.AppError('Offer letter can only be sent after payment status is PAID.', 400, 'PAYMENT_NOT_PAID');
        }
        const joiningDate = offer.startDate || offer.registration.student?.confirmationDate || offer.createdAt;
        const pdfResult = await (0, pdfService_1.generateOfferLetterPdf)({
            offerCode: offer.offerCode,
            studentName: offer.registration.fullName,
            studentAddress: offer.registration.fullAddress,
            courseName: offer.registration.course.name,
            durationDays: offer.registration.course.durationDays,
            trainingMode: offer.registration.course.trainingMode,
            startDate: joiningDate,
            registrationCode: offer.registration.registrationCode,
        });
        const updated = await prisma_1.prisma.offerLetter.update({
            where: { id },
            data: { startDate: joiningDate, pdfPath: pdfResult.relativePath, generatedById: req.user.id },
        });
        res.json({ success: true, offerLetter: updated });
    }
    catch (err) {
        next(err);
    }
});
router.post('/:id/resend', async (req, res, next) => {
    try {
        const id = String(req.params.id);
        const offer = await prisma_1.prisma.offerLetter.findUnique({
            where: { id },
            include: { registration: { include: { course: true, payment: true } } },
        });
        if (!offer)
            throw new errors_1.AppError('Offer letter not found', 404, 'NOT_FOUND');
        if (!offer.registration.payment || offer.registration.payment.status !== client_1.PaymentStatus.PAID) {
            throw new errors_1.AppError('Offer letter can only be sent after payment status is PAID.', 400, 'PAYMENT_NOT_PAID');
        }
        const absPath = storageService_1.storageService.resolveAbsolutePath(offer.pdfPath);
        if (!fs_1.default.existsSync(absPath))
            throw new errors_1.AppError('PDF file missing; regenerate first', 404, 'FILE_NOT_FOUND');
        const buffer = fs_1.default.readFileSync(absPath);
        const branding = await (0, emailService_1.getSystemBranding)();
        const log = await (0, emailService_1.sendEmailWithLog)({
            to: offer.registration.email,
            subject: `Internship Offer Letter (${offer.offerCode}) — ${offer.registration.course.name}`,
            templateName: 'offer_letter_resend',
            referenceType: 'OfferLetter',
            referenceId: offer.id,
            html: (0, emailService_1.renderEmailLayout)({
                ...branding,
                title: 'Your Internship Offer Letter',
                bodyHtml: `<p>Dear <strong>${offer.registration.fullName}</strong>,</p><p>Please find attached your Internship Offer Letter (<strong>${offer.offerCode}</strong>).</p>`,
            }),
            attachments: [{ filename: `${offer.offerCode}.pdf`, content: buffer, contentType: 'application/pdf' }],
        });
        const updated = await prisma_1.prisma.offerLetter.update({
            where: { id },
            data: { emailStatus: log.status, emailError: log.errorMessage, sentAt: log.sentAt },
        });
        res.json({ success: true, offerLetter: updated });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=offerLetterRoutes.js.map