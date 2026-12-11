import fs from 'fs';
import { EmailDeliveryStatus, RecommendationStatus, TrainingStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { generateBusinessCode } from '../utils/idGenerator';
import { generateCertificatePdf } from './pdfService';
import { storageService } from './storageService';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from './emailService';
import { AppError } from '../utils/errors';

/**
 * Ensures a PENDING CertificateRecommendation row exists for a COMPLETED student
 * so their details appear in the Certificates page without generating a PDF yet.
 */
export async function ensureRecommendationForCompletedStudent(studentId: string) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: { certificateRecommendation: true },
  });

  if (!student || student.trainingStatus !== TrainingStatus.COMPLETED) {
    return null;
  }

  if (student.certificateRecommendation) {
    return student.certificateRecommendation;
  }

  let trainerId = student.trainerId;
  if (!trainerId) {
    const fallbackTrainer = await prisma.trainer.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!fallbackTrainer) return null;
    trainerId = fallbackTrainer.id;
  }

  return prisma.certificateRecommendation.create({
    data: {
      studentId: student.id,
      trainerId,
      remarks: 'Training completed — ready for certificate generation.',
      status: RecommendationStatus.PENDING,
    },
  });
}

/**
 * Ensures a CertificateRecommendation (APPROVED) and generated Certificate PDF exist
 * for a student whose trainingStatus is COMPLETED. Does NOT send email automatically
 * so Admin can review/send from the Certificates page.
 */
export async function ensureCertificateForCompletedStudent(studentId: string, actorUserId: string) {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: {
      registration: true,
      course: true,
      batch: true,
      certificateRecommendation: true,
      certificate: true,
    },
  });

  if (!student || student.trainingStatus !== TrainingStatus.COMPLETED) {
    return null;
  }

  if (student.certificate && student.certificateRecommendation) {
    return student.certificate;
  }

  let trainerId = student.trainerId;
  if (!trainerId) {
    const fallbackTrainer = await prisma.trainer.findFirst({
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!fallbackTrainer) return null;
    trainerId = fallbackTrainer.id;
  }

  const recommendation =
    student.certificateRecommendation ??
    (await prisma.certificateRecommendation.create({
      data: {
        studentId: student.id,
        trainerId,
        remarks: 'Auto-generated upon training completion.',
        status: RecommendationStatus.APPROVED,
        reviewedById: actorUserId,
        reviewedAt: new Date(),
      },
    }));

  if (student.certificate) {
    return student.certificate;
  }

  const certCode = generateBusinessCode('CERT');
  const certStart = student.batch?.startDate || student.trainingStartedAt || student.confirmationDate;
  let certEnd = student.batch?.endDate || student.trainingCompletedAt || new Date();
  if (!student.batch?.endDate && certEnd.toDateString() === certStart.toDateString()) {
    certEnd = new Date(certStart.getTime() + Math.max(student.course.durationDays - 1, 1) * 86400000);
  }

  const pdfResult = await generateCertificatePdf({
    certificateCode: certCode,
    studentName: student.registration.fullName,
    courseName: student.course.name,
    durationDays: student.course.durationDays,
    startDate: certStart,
    endDate: certEnd,
  });

  return prisma.certificate.create({
    data: {
      certificateCode: certCode,
      studentId: student.id,
      recommendationId: recommendation.id,
      startDate: certStart,
      endDate: certEnd,
      pdfPath: pdfResult.relativePath,
      issuedById: actorUserId,
      emailStatus: EmailDeliveryStatus.PENDING,
    },
  });
}

/**
 * Emails a generated certificate PDF to the student and updates emailStatus/sentAt.
 */
export async function sendCertificateEmailById(certificateId: string) {
  const cert = await prisma.certificate.findUnique({
    where: { id: certificateId },
    include: {
      student: {
        include: {
          registration: true,
          course: true,
        },
      },
    },
  });

  if (!cert) {
    throw new AppError('Certificate not found', 404, 'NOT_FOUND');
  }

  const regenerated = await generateCertificatePdf({
    certificateCode: cert.certificateCode,
    studentName: cert.student.registration.fullName,
    courseName: cert.student.course.name,
    durationDays: cert.student.course.durationDays,
    startDate: cert.startDate,
    endDate: cert.endDate,
  });
  const pdfBuffer = regenerated.buffer;

  const branding = await getSystemBranding();
  const cleanCompany = branding.companyName.replace(/\.+$/, '');
  const formattedName = cert.student.registration.fullName
    .trim()
    .split(/\s+/)
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
  const programLabel = /internship/i.test(cert.student.course.name)
    ? cert.student.course.name
    : `${cert.student.course.name} Internship`;

  const emailLog = await sendEmailWithLog({
    to: cert.student.registration.email,
    subject: `Certificate of Completion — ${programLabel} | ${cleanCompany}`,
    templateName: 'certificate_issued_student',
    referenceType: 'Certificate',
    referenceId: cert.id,
    idempotencyKey: `certificate-send-${cert.id}-${Date.now()}`,
    html: renderEmailLayout({
      ...branding,
      title: 'Certificate of Internship Completion',
      bodyHtml: `
        <p>Dear <strong>${formattedName}</strong>,</p>
        <p>Congratulations on successfully completing the <strong>${programLabel}</strong> program with <strong>${cleanCompany}</strong>.</p>
        <p>Please find your official Certificate of Completion attached to this email in PDF format for your academic and professional records.</p>
        <p>We appreciate your dedication and wish you continued success in your career ahead.</p>
      `,
    }),
    attachments: [
      {
        filename: `${formattedName.replace(/[^a-zA-Z0-9]+/g, '_')}_Internship_Certificate.pdf`,
        content: pdfBuffer,
        contentType: 'application/pdf',
      },
    ],
  });

  return prisma.certificate.update({
    where: { id: cert.id },
    data: {
      emailStatus: emailLog.status,
      emailError: emailLog.errorMessage,
      sentAt: emailLog.sentAt,
    },
  });
}
