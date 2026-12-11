import { Router } from 'express';
import fs from 'fs';
import { PaymentStatus, UserRole } from '@prisma/client';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { AppError } from '../utils/errors';
import { storageService } from '../services/storageService';
import { generateOfferLetterPdf } from '../services/pdfService';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN));

router.get('/', async (_req, res, next) => {
  try {
    const offerLetters = await prisma.offerLetter.findMany({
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
  } catch (err) {
    next(err);
  }
});

router.get('/:id/download', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const offer = await prisma.offerLetter.findUnique({ where: { id } });
    if (!offer) throw new AppError('Offer letter not found', 404, 'NOT_FOUND');

    const absPath = storageService.resolveAbsolutePath(offer.pdfPath);
    if (!fs.existsSync(absPath)) throw new AppError('PDF file not found on storage', 404, 'FILE_NOT_FOUND');

    res.download(absPath, `${offer.offerCode}.pdf`);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/regenerate', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const offer = await prisma.offerLetter.findUnique({
      where: { id },
      include: { registration: { include: { course: true, payment: true, student: true } } },
    });
    if (!offer) throw new AppError('Offer letter not found', 404, 'NOT_FOUND');
    if (!offer.registration.payment || offer.registration.payment.status !== PaymentStatus.PAID) {
      throw new AppError('Offer letter can only be sent after payment status is PAID.', 400, 'PAYMENT_NOT_PAID');
    }

    const joiningDate = offer.startDate || offer.registration.student?.confirmationDate || offer.createdAt;
    const pdfResult = await generateOfferLetterPdf({
      offerCode: offer.offerCode,
      studentName: offer.registration.fullName,
      studentAddress: offer.registration.fullAddress,
      courseName: offer.registration.course.name,
      durationDays: offer.registration.course.durationDays,
      trainingMode: offer.registration.course.trainingMode,
      startDate: joiningDate,
      registrationCode: offer.registration.registrationCode,
    });

    const updated = await prisma.offerLetter.update({
      where: { id },
      data: { startDate: joiningDate, pdfPath: pdfResult.relativePath, generatedById: req.user!.id },
    });

    res.json({ success: true, offerLetter: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/resend', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const offer = await prisma.offerLetter.findUnique({
      where: { id },
      include: { registration: { include: { course: true, payment: true } } },
    });
    if (!offer) throw new AppError('Offer letter not found', 404, 'NOT_FOUND');
    if (!offer.registration.payment || offer.registration.payment.status !== PaymentStatus.PAID) {
      throw new AppError('Offer letter can only be sent after payment status is PAID.', 400, 'PAYMENT_NOT_PAID');
    }

    const absPath = storageService.resolveAbsolutePath(offer.pdfPath);
    if (!fs.existsSync(absPath)) throw new AppError('PDF file missing; regenerate first', 404, 'FILE_NOT_FOUND');

    const buffer = fs.readFileSync(absPath);
    const branding = await getSystemBranding();

    const log = await sendEmailWithLog({
      to: offer.registration.email,
      subject: `Internship Offer Letter (${offer.offerCode}) — ${offer.registration.course.name}`,
      templateName: 'offer_letter_resend',
      referenceType: 'OfferLetter',
      referenceId: offer.id,
      html: renderEmailLayout({
        ...branding,
        title: 'Your Internship Offer Letter',
        bodyHtml: `<p>Dear <strong>${offer.registration.fullName}</strong>,</p><p>Please find attached your Internship Offer Letter (<strong>${offer.offerCode}</strong>).</p>`,
      }),
      attachments: [{ filename: `${offer.offerCode}.pdf`, content: buffer, contentType: 'application/pdf' }],
    });

    const updated = await prisma.offerLetter.update({
      where: { id },
      data: { emailStatus: log.status, emailError: log.errorMessage, sentAt: log.sentAt },
    });

    res.json({ success: true, offerLetter: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
