import { Router } from 'express';
import { PaymentStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';
import { validateBody } from '../middleware/validate';
import { AppError } from '../utils/errors';
import { generateSecureToken } from '../utils/idGenerator';
import { env } from '../config/env';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';
import { recordAuditLog } from '../utils/audit';

const router = Router();
router.use(authenticate, authorize(UserRole.ADMIN));

router.get('/', async (req, res, next) => {
  try {
    const status = (req.query.status as PaymentStatus) || '';
    const payments = await prisma.payment.findMany({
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
  } catch (err) {
    next(err);
  }
});

const sendLinkSchema = z.object({
  paymentLink: z.string().url(),
});

router.post('/:id/send-link', validateBody(sendLinkSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { paymentLink } = req.body;

    const existing = await prisma.payment.findUnique({
      where: { id },
      include: { registration: { include: { course: true } } },
    });
    if (!existing) throw new AppError('Payment record not found', 404, 'NOT_FOUND');

    const token = existing.paymentProofToken || generateSecureToken(24);
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id },
        data: {
          paymentLink,
          paymentProofToken: token,
          paymentProofTokenExpiresAt: expiresAt,
          status: PaymentStatus.PAYMENT_LINK_SENT,
        },
      });

      await tx.paymentHistory.create({
        data: {
          paymentId: id,
          previousStatus: existing.status,
          newStatus: PaymentStatus.PAYMENT_LINK_SENT,
          changedById: req.user!.id,
          note: `External payment link shared via email`,
        },
      });

      return p;
    });

    const proofUploadUrl = `${env.frontendUrl}/payment-proof/${token}`;
    const branding = await getSystemBranding();

    await sendEmailWithLog({
      to: existing.registration.email,
      subject: `Internship Fee Payment Link — ${existing.registration.course.name}`,
      templateName: 'payment_link_student',
      referenceType: 'Payment',
      referenceId: existing.id,
      html: renderEmailLayout({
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
  } catch (err) {
    next(err);
  }
});

const verifySchema = z.object({
  decision: z.enum(['PAID', 'REJECTED']),
  note: z.string().optional(),
});

router.patch('/:id/verify', validateBody(verifySchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { decision, note } = req.body;

    const existing = await prisma.payment.findUnique({
      where: { id },
      include: { registration: { include: { course: true } } },
    });
    if (!existing) throw new AppError('Payment record not found', 404, 'NOT_FOUND');

    const newStatus = decision === 'PAID' ? PaymentStatus.PAID : PaymentStatus.REJECTED;

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id },
        data: {
          status: newStatus,
          verifiedById: req.user!.id,
          verificationDate: new Date(),
          rejectionReason: decision === 'REJECTED' ? note || 'Payment proof could not be verified' : null,
        },
      });

      await tx.paymentHistory.create({
        data: {
          paymentId: id,
          previousStatus: existing.status,
          newStatus,
          changedById: req.user!.id,
          note: note || `Payment manually marked as ${newStatus} by Admin`,
        },
      });

      return p;
    });

    if (decision === 'PAID') {
      const branding = await getSystemBranding();
      await sendEmailWithLog({
        to: existing.registration.email,
        subject: `Payment Confirmed — ${existing.registration.course.name}`,
        templateName: 'payment_confirmed_student',
        referenceType: 'Payment',
        referenceId: existing.id,
        idempotencyKey: `payment-paid-${existing.id}`,
        html: renderEmailLayout({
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

    await recordAuditLog({
      userId: req.user!.id,
      action: `PAYMENT_${decision}`,
      entityType: 'Payment',
      entityId: id,
      details: { note },
      ipAddress: req.ip,
    });

    res.json({ success: true, payment: updated });
  } catch (err) {
    next(err);
  }
});

export default router;
