import { Router } from 'express';
import { LeadStatus, PaymentStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { validateBody } from '../middleware/validate';
import { imageUpload } from '../middleware/upload';
import { storageService } from '../services/storageService';
import { AppError } from '../utils/errors';
import { generateBusinessCode } from '../utils/idGenerator';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';

const router = Router();

const publicLeadSchema = z.object({
  studentName: z.string().min(2).max(120),
  phone: z.string().min(10).max(20),
  email: z.string().email(),
  collegeName: z.string().min(2).max(200),
  degree: z.string().min(1).max(100),
  department: z.string().min(1).max(100),
  yearOfStudy: z.string().min(1).max(50),
  courseId: z.string().min(1),
  source: z.string().optional().default('Instagram'),
  utmSource: z.string().optional(),
  utmMedium: z.string().optional(),
  utmCampaign: z.string().optional(),
  utmContent: z.string().optional(),
  utmTerm: z.string().optional(),
  adSetId: z.string().optional(),
  adId: z.string().optional(),
});

router.get('/landing', async (_req, res, next) => {
  try {
    const [branding, courses] = await Promise.all([
      getSystemBranding(),
      prisma.course.findMany({
        where: { isActive: true },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          slug: true,
          description: true,
          highlights: true,
          durationDays: true,
          trainingMode: true,
          platform: true,
          currentFee: true,
        },
      }),
    ]);

    res.json({ success: true, branding, courses });
  } catch (err) {
    next(err);
  }
});

router.post('/leads', validateBody(publicLeadSchema), async (req, res, next) => {
  try {
    const data = req.body;
    const normalizedEmail = data.email.toLowerCase().trim();
    const normalizedPhone = data.phone.trim();

    const course = await prisma.course.findFirst({
      where: { id: data.courseId, isActive: true },
    });
    if (!course) {
      throw new AppError('Selected internship course is not available', 400, 'INVALID_COURSE');
    }

    const settings = await prisma.systemSetting.findUnique({ where: { id: 'default' } });
    const windowDays = settings?.duplicateLeadWindowDays ?? 30;
    const sinceDate = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

    const duplicate = await prisma.lead.findFirst({
      where: {
        deletedAt: null,
        courseId: course.id,
        createdAt: { gte: sinceDate },
        OR: [{ email: normalizedEmail }, { phone: normalizedPhone }],
      },
    });

    if (duplicate) {
      throw new AppError(
        `An enquiry for this course with the same email or mobile number already exists (Lead ID: ${duplicate.leadCode}).`,
        409,
        'DUPLICATE_LEAD'
      );
    }

    // Automatically assign to the single active Telecaller
    const telecaller = await prisma.user.findFirst({
      where: { role: UserRole.TELECALLER, isActive: true, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });

    const leadCode = generateBusinessCode('LD');

    const lead = await prisma.lead.create({
      data: {
        leadCode,
        studentName: data.studentName.trim(),
        phone: normalizedPhone,
        email: normalizedEmail,
        collegeName: data.collegeName.trim(),
        degree: data.degree.trim(),
        department: data.department.trim(),
        yearOfStudy: data.yearOfStudy.trim(),
        courseId: course.id,
        source: data.utmSource || data.source || 'Instagram',
        utmSource: data.utmSource,
        utmMedium: data.utmMedium,
        utmCampaign: data.utmCampaign,
        utmContent: data.utmContent,
        utmTerm: data.utmTerm,
        adSetId: data.adSetId,
        adId: data.adId,
        status: LeadStatus.NEW,
        assignedToId: telecaller?.id ?? null,
        activities: {
          create: {
            actionType: 'LEAD_CREATED',
            newStatus: LeadStatus.NEW,
            note: `Enquiry submitted via ${data.utmSource || data.source || 'Instagram'} landing page`,
          },
        },
      },
      include: { course: true },
    });

    // Notify Admin via Email
    const branding = await getSystemBranding();
    await sendEmailWithLog({
      to: branding.officialEmail,
      subject: `New Internship Lead: ${lead.studentName} (${lead.leadCode})`,
      templateName: 'new_lead_admin_alert',
      referenceType: 'Lead',
      referenceId: lead.id,
      idempotencyKey: `lead-created-${lead.id}`,
      html: renderEmailLayout({
        ...branding,
        title: 'New Internship Lead Received',
        bodyHtml: `
          <p>A new student enquiry has been submitted on the landing page.</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            <tr><td style="padding:6px 0;color:#64748b;">Lead ID:</td><td style="font-weight:600;">${lead.leadCode}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Student:</td><td style="font-weight:600;">${lead.studentName}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Phone:</td><td>${lead.phone}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Email:</td><td>${lead.email}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">College:</td><td>${lead.collegeName} (${lead.degree} - ${lead.department}, ${lead.yearOfStudy})</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Course:</td><td style="font-weight:600;">${course.name}</td></tr>
            <tr><td style="padding:6px 0;color:#64748b;">Source / Campaign:</td><td>${lead.source} ${lead.utmCampaign ? `/ ${lead.utmCampaign}` : ''}</td></tr>
          </table>
        `,
      }),
    });

    res.status(201).json({
      success: true,
      message: 'Your internship enquiry has been submitted successfully! Our counselor will contact you shortly.',
      lead: {
        leadCode: lead.leadCode,
        studentName: lead.studentName,
        courseName: course.name,
        createdAt: lead.createdAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/registration/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const lead = await prisma.lead.findUnique({
      where: { registrationToken: token },
      include: { course: true, registration: true },
    });

    if (!lead || !lead.registrationTokenExpiresAt || lead.registrationTokenExpiresAt < new Date()) {
      throw new AppError('This registration link is invalid or has expired.', 404, 'INVALID_TOKEN');
    }

    if (lead.registration) {
      throw new AppError(
        `Registration has already been submitted (${lead.registration.registrationCode}).`,
        409,
        'ALREADY_REGISTERED'
      );
    }

    const [branding, courses] = await Promise.all([
      getSystemBranding(),
      prisma.course.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }),
    ]);

    res.json({
      success: true,
      branding,
      courses,
      prefill: {
        leadCode: lead.leadCode,
        fullName: lead.studentName,
        phone: lead.phone,
        email: lead.email,
        collegeName: lead.collegeName,
        degree: lead.degree,
        department: lead.department,
        yearOfStudy: lead.yearOfStudy,
        courseId: lead.courseId,
      },
    });
  } catch (err) {
    next(err);
  }
});

const registrationBodySchema = z.object({
  fullName: z.string().min(2).max(120),
  dob: z.string().min(4),
  gender: z.enum(['Male', 'Female', 'Other']),
  phone: z.string().min(10).max(20),
  email: z.string().email(),
  parentName: z.string().min(2).max(120),
  parentPhone: z.string().min(10).max(20),
  collegeName: z.string().min(2).max(200),
  degree: z.string().min(1).max(100),
  department: z.string().min(1).max(100),
  yearOfStudy: z.string().min(1).max(50),
  fullAddress: z.string().min(5).max(500),
  courseId: z.string().min(1),
});

router.post('/registration/:token', imageUpload.single('profilePhoto'), async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const lead = await prisma.lead.findUnique({
      where: { registrationToken: token },
      include: { registration: true },
    });

    if (!lead || !lead.registrationTokenExpiresAt || lead.registrationTokenExpiresAt < new Date()) {
      throw new AppError('This registration link is invalid or has expired.', 404, 'INVALID_TOKEN');
    }
    if (lead.registration) {
      throw new AppError('Registration already submitted for this link.', 409, 'ALREADY_REGISTERED');
    }

    const parsed = registrationBodySchema.parse(req.body);
    const course = await prisma.course.findFirst({ where: { id: parsed.courseId, isActive: true } });
    if (!course) throw new AppError('Selected course is invalid or inactive', 400, 'INVALID_COURSE');

    // Prevent duplicate registrations by email/phone for the same course
    const duplicateReg = await prisma.registration.findFirst({
      where: {
        courseId: course.id,
        OR: [{ email: parsed.email.toLowerCase().trim() }, { phone: parsed.phone.trim() }],
      },
    });
    if (duplicateReg) {
      throw new AppError(
        `A registration already exists for this course (${duplicateReg.registrationCode}).`,
        409,
        'DUPLICATE_REGISTRATION'
      );
    }

    let profilePhotoPath: string | null = null;
    if (req.file) {
      const stored = storageService.saveBuffer('photos', req.file.originalname, req.file.buffer);
      profilePhotoPath = stored.relativePath;
    }

    const registrationCode = generateBusinessCode('REG');

    const registration = await prisma.$transaction(async (tx) => {
      const created = await tx.registration.create({
        data: {
          registrationCode,
          leadId: lead.id,
          courseId: course.id,
          feeSnapshot: course.currentFee,
          fullName: parsed.fullName.trim(),
          dob: new Date(parsed.dob),
          gender: parsed.gender,
          phone: parsed.phone.trim(),
          email: parsed.email.toLowerCase().trim(),
          parentName: parsed.parentName.trim(),
          parentPhone: parsed.parentPhone.trim(),
          collegeName: parsed.collegeName.trim(),
          degree: parsed.degree.trim(),
          department: parsed.department.trim(),
          yearOfStudy: parsed.yearOfStudy.trim(),
          fullAddress: parsed.fullAddress.trim(),
          profilePhotoPath,
        },
      });

      await tx.lead.update({
        where: { id: lead.id },
        data: { status: LeadStatus.REGISTRATION_COMPLETED },
      });

      await tx.leadActivity.create({
        data: {
          leadId: lead.id,
          actionType: 'REGISTRATION_SUBMITTED',
          previousStatus: lead.status,
          newStatus: LeadStatus.REGISTRATION_COMPLETED,
          note: `Student submitted registration (${registrationCode})`,
        },
      });

      return created;
    });

    const branding = await getSystemBranding();
    await sendEmailWithLog({
      to: branding.officialEmail,
      subject: `Registration Submitted: ${registration.fullName} (${registration.registrationCode})`,
      templateName: 'registration_submitted_admin',
      referenceType: 'Registration',
      referenceId: registration.id,
      idempotencyKey: `reg-submitted-${registration.id}`,
      html: renderEmailLayout({
        ...branding,
        title: 'New Student Registration Submitted',
        bodyHtml: `
          <p><strong>${registration.fullName}</strong> has completed the internship registration form.</p>
          <p>Registration ID: <strong>${registration.registrationCode}</strong><br/>
          Course: <strong>${course.name}</strong><br/>
          Fee Snapshot: <strong>₹${registration.feeSnapshot.toLocaleString('en-IN')}</strong></p>
          <p>Please review and approve this registration in the Admin Portal.</p>
        `,
      }),
    });

    res.status(201).json({
      success: true,
      registration: {
        registrationCode: registration.registrationCode,
        fullName: registration.fullName,
        courseName: course.name,
        status: registration.status,
        submittedAt: registration.submittedAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/payment-proof/:token', async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const payment = await prisma.payment.findUnique({
      where: { paymentProofToken: token },
      include: {
        registration: {
          include: { course: true },
        },
      },
    });

    if (!payment || !payment.paymentProofTokenExpiresAt || payment.paymentProofTokenExpiresAt < new Date()) {
      throw new AppError('This payment proof link is invalid or has expired.', 404, 'INVALID_TOKEN');
    }

    const branding = await getSystemBranding();
    res.json({
      success: true,
      branding,
      payment: {
        id: payment.id,
        status: payment.status,
        courseFee: payment.courseFee,
        paymentLink: payment.paymentLink,
        transactionRef: payment.transactionRef,
        registrationCode: payment.registration.registrationCode,
        studentName: payment.registration.fullName,
        courseName: payment.registration.course.name,
      },
    });
  } catch (err) {
    next(err);
  }
});

const proofSchema = z.object({
  transactionRef: z.string().min(4).max(100),
  paymentDate: z.string().optional(),
});

router.post('/payment-proof/:token', imageUpload.single('screenshot'), async (req, res, next) => {
  try {
    const token = String(req.params.token);
    const payment = await prisma.payment.findUnique({
      where: { paymentProofToken: token },
      include: { registration: true },
    });

    if (!payment || !payment.paymentProofTokenExpiresAt || payment.paymentProofTokenExpiresAt < new Date()) {
      throw new AppError('This payment proof link is invalid or has expired.', 404, 'INVALID_TOKEN');
    }

    if (payment.status === PaymentStatus.PAID) {
      throw new AppError('This payment has already been verified as Paid.', 409, 'ALREADY_PAID');
    }

    if (!req.file) {
      throw new AppError('Payment screenshot image is required', 400, 'SCREENSHOT_REQUIRED');
    }

    const parsed = proofSchema.parse(req.body);
    const stored = storageService.saveBuffer('payments', req.file.originalname, req.file.buffer);

    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: PaymentStatus.PROOF_SUBMITTED,
          transactionRef: parsed.transactionRef.trim(),
          screenshotPath: stored.relativePath,
          paymentDate: parsed.paymentDate ? new Date(parsed.paymentDate) : new Date(),
        },
      });

      await tx.paymentHistory.create({
        data: {
          paymentId: payment.id,
          previousStatus: payment.status,
          newStatus: PaymentStatus.PROOF_SUBMITTED,
          note: `Student uploaded payment proof (Ref: ${parsed.transactionRef.trim()})`,
        },
      });

      return p;
    });

    res.json({
      success: true,
      message: 'Payment proof submitted successfully. Admin will verify your payment shortly.',
      payment: {
        status: updated.status,
        transactionRef: updated.transactionRef,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
