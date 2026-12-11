import { Router } from 'express';
import { LeadStatus, PaymentStatus, UserRole } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { validateBody } from '../middleware/validate';
import { imageUpload } from '../middleware/upload';
import { storageService } from '../services/storageService';
import { AppError } from '../utils/errors';
import { env } from '../config/env';
import { generateBusinessCode, generateSecureToken } from '../utils/idGenerator';
import { getSystemBranding, renderEmailLayout, sendEmailWithLog } from '../services/emailService';
import { searchColleges } from '../services/collegeSearchService';

const router = Router();

const publicLeadSchema = z.object({
  studentName: z.string().min(2).max(120),
  phone: z.string().min(10).max(20),
  email: z.string().email(),
  collegeName: z.string().min(2).max(200),
  degree: z.string().max(100).optional().default('-'),
  department: z.string().max(100).optional().default('-'),
  yearOfStudy: z.string().max(50).optional().default('-'),
  courseId: z.string().min(1),
  customCourseName: z.string().trim().max(150).optional(),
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

router.get('/colleges', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 30) : 20;
  const colleges = searchColleges(q, limit);
  res.json({ success: true, colleges });
});

router.post('/leads', validateBody(publicLeadSchema), async (req, res, next) => {
  try {
    const data = req.body;
    const normalizedEmail = data.email.toLowerCase().trim();
    const normalizedPhone = data.phone.trim();

    const isCustomCourse = data.courseId === 'OTHERS';
    const customCourseName = data.customCourseName?.trim() || '';

    if (isCustomCourse && customCourseName.length < 2) {
      throw new AppError('Please enter your preferred course name', 400, 'CUSTOM_COURSE_REQUIRED');
    }

    const course = isCustomCourse
      ? await prisma.course.upsert({
          where: { code: 'CUSTOM-OTHER' },
          update: {},
          create: {
            code: 'CUSTOM-OTHER',
            name: 'Other / Custom Course',
            slug: 'other-custom-course',
            description: 'Custom course enquiry submitted via Others option.',
            highlights: ['Custom Internship Track'],
            durationDays: 30,
            trainingMode: 'Online',
            platform: 'Google Meet',
            currentFee: 4999,
            isActive: false,
          },
        })
      : await prisma.course.findFirst({
          where: { id: data.courseId, isActive: true },
        });
    if (!course) {
      throw new AppError('Selected internship course is not available', 400, 'INVALID_COURSE');
    }
    const displayCourseName = isCustomCourse ? `${customCourseName} (Others)` : course.name;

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
    const registrationToken = generateSecureToken(24);
    const registrationTokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const registrationUrl = `${env.frontendUrl}/register/${registrationToken}`;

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
        status: LeadStatus.REGISTRATION_LINK_SENT,
        registrationToken,
        registrationTokenExpiresAt,
        assignedToId: telecaller?.id ?? null,
        activities: {
          create: [
            {
              actionType: 'LEAD_CREATED',
              newStatus: LeadStatus.NEW,
              note: `Enquiry submitted via ${data.utmSource || data.source || 'Instagram'} landing page${isCustomCourse ? ` (Custom Course: ${customCourseName})` : ''}`,
            },
            {
              actionType: 'REGISTRATION_LINK_SENT',
              previousStatus: LeadStatus.NEW,
              newStatus: LeadStatus.REGISTRATION_LINK_SENT,
              note: `Registration link automatically emailed to ${normalizedEmail}`,
            },
          ],
        },
      },
      include: { course: true },
    });

    // Notify Admin & Send Confirmation Email to Student
    const branding = await getSystemBranding();
    await Promise.allSettled([
      sendEmailWithLog({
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
              <tr><td style="padding:6px 0;color:#64748b;">Course:</td><td style="font-weight:600;">${displayCourseName}</td></tr>
              <tr><td style="padding:6px 0;color:#64748b;">Source / Campaign:</td><td>${lead.source} ${lead.utmCampaign ? `/ ${lead.utmCampaign}` : ''}</td></tr>
            </table>
          `,
        }),
      }),
      sendEmailWithLog({
        to: lead.email,
        subject: `Complete Your Registration — ${displayCourseName} (${lead.leadCode})`,
        templateName: 'lead_enquiry_confirmation_student',
        referenceType: 'Lead',
        referenceId: lead.id,
        idempotencyKey: `lead-student-ack-${lead.id}`,
        html: renderEmailLayout({
          ...branding,
          title: 'Thank You! Complete Your Internship Registration',
          bodyHtml: `
            <p>Dear <strong>${lead.studentName}</strong>,</p>
            <p>Thank you for submitting your enquiry for <strong>${displayCourseName}</strong> at <strong>${branding.companyName}</strong>.</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0;background:#f8fafc;border-radius:8px;padding:12px;">
              <tr><td style="padding:6px 12px;color:#64748b;">Enquiry Reference:</td><td style="padding:6px 12px;font-weight:600;">${lead.leadCode}</td></tr>
              <tr><td style="padding:6px 12px;color:#64748b;">Program:</td><td style="padding:6px 12px;font-weight:600;">${displayCourseName}</td></tr>
              <tr><td style="padding:6px 12px;color:#64748b;">Duration &amp; Mode:</td><td style="padding:6px 12px;">${course.durationDays} Days • ${course.trainingMode} (${course.platform})</td></tr>
              <tr><td style="padding:6px 12px;color:#64748b;">Program Fee:</td><td style="padding:6px 12px;font-weight:600;">₹${course.currentFee.toLocaleString('en-IN')}</td></tr>
            </table>
            <p>Please click the button below to complete your internship registration form (valid for 7 days):</p>
            <p style="margin:20px 0;">
              <a href="${registrationUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
                Complete Registration Form
              </a>
            </p>
            <p style="font-size:12px;color:#64748b;">If the button does not work, copy and paste this link: <a href="${registrationUrl}">${registrationUrl}</a></p>
          `,
        }),
      }),
    ]);

    res.status(201).json({
      success: true,
      message: 'Your enquiry has been submitted! We have emailed your registration link.',
      lead: {
        leadCode: lead.leadCode,
        studentName: lead.studentName,
        courseName: displayCourseName,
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
        degree: lead.degree === '-' ? '' : lead.degree,
        department: lead.department === '-' ? '' : lead.department,
        yearOfStudy: lead.yearOfStudy === '-' ? '' : lead.yearOfStudy,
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
    const paymentToken = generateSecureToken(24);
    const paymentExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
    const paymentLink = `${env.frontendUrl}/payment-proof/${paymentToken}`;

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

      await tx.payment.create({
        data: {
          registrationId: created.id,
          courseFee: course.currentFee,
          status: PaymentStatus.PAYMENT_LINK_SENT,
          paymentLink,
          paymentProofToken: paymentToken,
          paymentProofTokenExpiresAt: paymentExpiresAt,
          history: {
            create: {
              newStatus: PaymentStatus.PAYMENT_LINK_SENT,
              note: 'Payment link automatically generated on registration submission',
            },
          },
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
          note: `Student submitted registration (${registrationCode}); payment link emailed`,
        },
      });

      return created;
    });

    const branding = await getSystemBranding();
    await Promise.allSettled([
      sendEmailWithLog({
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
            <p>The Razorpay payment link has been automatically emailed to the student.</p>
          `,
        }),
      }),
      sendEmailWithLog({
        to: registration.email,
        subject: `Complete Fee Payment — ${course.name} (${registration.registrationCode})`,
        templateName: 'payment_link_student',
        referenceType: 'Registration',
        referenceId: registration.id,
        idempotencyKey: `reg-payment-link-${registration.id}`,
        html: renderEmailLayout({
          ...branding,
          title: 'Registration Received! Complete Your Fee Payment',
          bodyHtml: `
            <p>Dear <strong>${registration.fullName}</strong>,</p>
            <p>Thank you for completing your registration (<strong>${registration.registrationCode}</strong>) for <strong>${course.name}</strong>.</p>
            <p>To confirm your internship seat and receive your official Offer Letter, please complete the fee payment of <strong>₹${course.currentFee.toLocaleString('en-IN')}</strong> using the link below:</p>
            <p style="margin:20px 0;">
              <a href="${paymentLink}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:600;">
                Pay ₹${course.currentFee.toLocaleString('en-IN')} Online Now
              </a>
            </p>
            <p style="font-size:12px;color:#64748b;">Once your payment is completed, your seat will be confirmed and your Offer Letter PDF will be emailed automatically.</p>
          `,
        }),
      }),
    ]);

    res.status(201).json({
      success: true,
      paymentLink,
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
    if (payment.registration.status === 'REJECTED') {
      throw new AppError('This registration has been rejected and is no longer eligible for payment.', 400, 'REGISTRATION_REJECTED');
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
    if (payment.registration.status === 'REJECTED') {
      throw new AppError('This registration has been rejected and is no longer eligible for payment.', 400, 'REGISTRATION_REJECTED');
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
