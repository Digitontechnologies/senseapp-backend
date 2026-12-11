import { EmailDeliveryStatus, LeadStatus, PaymentStatus, RegistrationStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { generateBusinessCode } from '../utils/idGenerator';
import { generateOfferLetterPdf } from './pdfService';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from './emailService';

/**
 * Automatically confirms a student's seat after payment verification,
 * marks their registration APPROVED & lead CONVERTED, generates the
 * Offer Letter PDF, and emails the seat confirmation + offer letter.
 */
export async function confirmSeatAndSendOfferLetter(registrationId: string, actorUserId?: string) {
  const reg = await prisma.registration.findUnique({
    where: { id: registrationId },
    include: {
      course: true,
      offerLetter: true,
      student: true,
      payment: true,
    },
  });

  if (!reg || reg.payment?.status !== PaymentStatus.PAID) return null;

  let resolvedActorId = actorUserId;
  if (!resolvedActorId) {
    const fallbackAdmin = await prisma.user.findFirst({
      where: { role: 'ADMIN', isActive: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!fallbackAdmin) {
      throw new Error('No active Admin user found to attribute automated enrollment confirmation');
    }
    resolvedActorId = fallbackAdmin.id;
  }

  const student = await prisma.$transaction(async (tx) => {
    if (reg.status !== RegistrationStatus.APPROVED) {
      await tx.registration.update({
        where: { id: reg.id },
        data: {
          status: RegistrationStatus.APPROVED,
          reviewedById: actorUserId || reg.reviewedById,
          reviewedAt: reg.reviewedAt || new Date(),
        },
      });
    }

    if (reg.leadId) {
      await tx.lead.update({
        where: { id: reg.leadId },
        data: { status: LeadStatus.CONVERTED },
      });
    }

    if (reg.student) return reg.student;

    const studentCode = generateBusinessCode('STU');
    return tx.student.create({
      data: {
        studentCode,
        registrationId: reg.id,
        courseId: reg.courseId,
        confirmedById: resolvedActorId,
      },
    });
  });

  let offerLetter = reg.offerLetter;
  const offerCode = offerLetter?.offerCode || generateBusinessCode('OFR');
  const joiningDate = offerLetter?.startDate || student.confirmationDate || new Date();

  const pdfResult = await generateOfferLetterPdf({
    offerCode,
    studentName: reg.fullName,
    studentAddress: reg.fullAddress,
    courseName: reg.course.name,
    durationDays: reg.course.durationDays,
    trainingMode: reg.course.trainingMode,
    startDate: joiningDate,
    registrationCode: reg.registrationCode,
  });

  offerLetter = await prisma.offerLetter.upsert({
    where: { registrationId: reg.id },
    create: {
      offerCode,
      registrationId: reg.id,
      startDate: joiningDate,
      pdfPath: pdfResult.relativePath,
      generatedById: resolvedActorId,
      emailStatus: EmailDeliveryStatus.PENDING,
    },
    update: {
      startDate: joiningDate,
      pdfPath: pdfResult.relativePath,
      ...(actorUserId ? { generatedById: actorUserId } : {}),
    },
  });

  if (offerLetter.emailStatus !== EmailDeliveryStatus.SENT) {
    const branding = await getSystemBranding();
    const emailLog = await sendEmailWithLog({
      to: reg.email,
      subject: `Seat Confirmed & Offer Letter (${offerCode}) — ${reg.course.name}`,
      templateName: 'seat_confirmed_offer_letter',
      referenceType: 'OfferLetter',
      referenceId: offerLetter.id,
      idempotencyKey: `seat-offer-${offerLetter.id}`,
      html: renderEmailLayout({
        ...branding,
        title: 'Seat Confirmed! Welcome to Senseapp Internship',
        bodyHtml: `
          <p>Dear <strong>${reg.fullName}</strong>,</p>
          <p>Your fee payment has been verified and your internship seat is now <strong>confirmed</strong>!</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#f8fafc;border-radius:8px;padding:12px;">
            <tr><td style="padding:6px 12px;color:#64748b;">Student ID:</td><td style="padding:6px 12px;font-weight:600;">${student.studentCode}</td></tr>
            <tr><td style="padding:6px 12px;color:#64748b;">Offer Letter No:</td><td style="padding:6px 12px;font-weight:600;">${offerCode}</td></tr>
            <tr><td style="padding:6px 12px;color:#64748b;">Program:</td><td style="padding:6px 12px;font-weight:600;">${reg.course.name}</td></tr>
            <tr><td style="padding:6px 12px;color:#64748b;">Duration &amp; Mode:</td><td style="padding:6px 12px;">${reg.course.durationDays} Days • ${reg.course.trainingMode} (${reg.course.platform})</td></tr>
          </table>
          <p>Please find your official <strong>Internship Offer Letter (${offerCode})</strong> attached to this email as a PDF.</p>
          <p>Our training team will assign your trainer and Google Meet batch schedule shortly.</p>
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

    offerLetter = await prisma.offerLetter.update({
      where: { id: offerLetter.id },
      data: {
        emailStatus: emailLog.status,
        emailError: emailLog.errorMessage,
        sentAt: emailLog.sentAt,
      },
    });
  }

  return { student, offerLetter };
}
