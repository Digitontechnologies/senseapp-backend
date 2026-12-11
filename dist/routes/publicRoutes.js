"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const validate_1 = require("../middleware/validate");
const upload_1 = require("../middleware/upload");
const storageService_1 = require("../services/storageService");
const errors_1 = require("../utils/errors");
const env_1 = require("../config/env");
const idGenerator_1 = require("../utils/idGenerator");
const emailService_1 = require("../services/emailService");
const collegeSearchService_1 = require("../services/collegeSearchService");
const router = (0, express_1.Router)();
const publicLeadSchema = zod_1.z.object({
    studentName: zod_1.z.string().min(2).max(120),
    phone: zod_1.z.string().min(10).max(20),
    email: zod_1.z.string().email(),
    collegeName: zod_1.z.string().min(2).max(200),
    degree: zod_1.z.string().max(100).optional().default('-'),
    department: zod_1.z.string().max(100).optional().default('-'),
    yearOfStudy: zod_1.z.string().max(50).optional().default('-'),
    courseId: zod_1.z.string().min(1),
    customCourseName: zod_1.z.string().trim().max(150).optional(),
    source: zod_1.z.string().optional().default('Instagram'),
    utmSource: zod_1.z.string().optional(),
    utmMedium: zod_1.z.string().optional(),
    utmCampaign: zod_1.z.string().optional(),
    utmContent: zod_1.z.string().optional(),
    utmTerm: zod_1.z.string().optional(),
    adSetId: zod_1.z.string().optional(),
    adId: zod_1.z.string().optional(),
});
router.get('/landing', async (_req, res, next) => {
    try {
        const [branding, courses] = await Promise.all([
            (0, emailService_1.getSystemBranding)(),
            prisma_1.prisma.course.findMany({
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
    }
    catch (err) {
        next(err);
    }
});
router.get('/colleges', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 30) : 20;
    const colleges = (0, collegeSearchService_1.searchColleges)(q, limit);
    res.json({ success: true, colleges });
});
router.post('/leads', (0, validate_1.validateBody)(publicLeadSchema), async (req, res, next) => {
    try {
        const data = req.body;
        const normalizedEmail = data.email.toLowerCase().trim();
        const normalizedPhone = data.phone.trim();
        const isCustomCourse = data.courseId === 'OTHERS';
        const customCourseName = data.customCourseName?.trim() || '';
        if (isCustomCourse && customCourseName.length < 2) {
            throw new errors_1.AppError('Please enter your preferred course name', 400, 'CUSTOM_COURSE_REQUIRED');
        }
        const course = isCustomCourse
            ? await prisma_1.prisma.course.upsert({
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
            : await prisma_1.prisma.course.findFirst({
                where: { id: data.courseId, isActive: true },
            });
        if (!course) {
            throw new errors_1.AppError('Selected internship course is not available', 400, 'INVALID_COURSE');
        }
        const displayCourseName = isCustomCourse ? `${customCourseName} (Others)` : course.name;
        const settings = await prisma_1.prisma.systemSetting.findUnique({ where: { id: 'default' } });
        const windowDays = settings?.duplicateLeadWindowDays ?? 30;
        const sinceDate = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
        const duplicate = await prisma_1.prisma.lead.findFirst({
            where: {
                deletedAt: null,
                courseId: course.id,
                createdAt: { gte: sinceDate },
                OR: [{ email: normalizedEmail }, { phone: normalizedPhone }],
            },
        });
        if (duplicate) {
            throw new errors_1.AppError(`An enquiry for this course with the same email or mobile number already exists (Lead ID: ${duplicate.leadCode}).`, 409, 'DUPLICATE_LEAD');
        }
        // Automatically assign to the single active Telecaller
        const telecaller = await prisma_1.prisma.user.findFirst({
            where: { role: client_1.UserRole.TELECALLER, isActive: true, deletedAt: null },
            orderBy: { createdAt: 'asc' },
        });
        const leadCode = (0, idGenerator_1.generateBusinessCode)('LD');
        const registrationToken = (0, idGenerator_1.generateSecureToken)(24);
        const registrationTokenExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
        const registrationUrl = `${env_1.env.frontendUrl}/register/${registrationToken}`;
        const lead = await prisma_1.prisma.lead.create({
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
                status: client_1.LeadStatus.REGISTRATION_LINK_SENT,
                registrationToken,
                registrationTokenExpiresAt,
                assignedToId: telecaller?.id ?? null,
                activities: {
                    create: [
                        {
                            actionType: 'LEAD_CREATED',
                            newStatus: client_1.LeadStatus.NEW,
                            note: `Enquiry submitted via ${data.utmSource || data.source || 'Instagram'} landing page${isCustomCourse ? ` (Custom Course: ${customCourseName})` : ''}`,
                        },
                        {
                            actionType: 'REGISTRATION_LINK_SENT',
                            previousStatus: client_1.LeadStatus.NEW,
                            newStatus: client_1.LeadStatus.REGISTRATION_LINK_SENT,
                            note: `Registration link automatically emailed to ${normalizedEmail}`,
                        },
                    ],
                },
            },
            include: { course: true },
        });
        // Notify Admin & Send Confirmation Email to Student
        const branding = await (0, emailService_1.getSystemBranding)();
        await Promise.allSettled([
            (0, emailService_1.sendEmailWithLog)({
                to: branding.officialEmail,
                subject: `New Internship Lead: ${lead.studentName} (${lead.leadCode})`,
                templateName: 'new_lead_admin_alert',
                referenceType: 'Lead',
                referenceId: lead.id,
                idempotencyKey: `lead-created-${lead.id}`,
                html: (0, emailService_1.renderEmailLayout)({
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
            (0, emailService_1.sendEmailWithLog)({
                to: lead.email,
                subject: `Complete Your Registration — ${displayCourseName} (${lead.leadCode})`,
                templateName: 'lead_enquiry_confirmation_student',
                referenceType: 'Lead',
                referenceId: lead.id,
                idempotencyKey: `lead-student-ack-${lead.id}`,
                html: (0, emailService_1.renderEmailLayout)({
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
    }
    catch (err) {
        next(err);
    }
});
router.get('/registration/:token', async (req, res, next) => {
    try {
        const token = String(req.params.token);
        const lead = await prisma_1.prisma.lead.findUnique({
            where: { registrationToken: token },
            include: { course: true, registration: true },
        });
        if (!lead || !lead.registrationTokenExpiresAt || lead.registrationTokenExpiresAt < new Date()) {
            throw new errors_1.AppError('This registration link is invalid or has expired.', 404, 'INVALID_TOKEN');
        }
        if (lead.registration) {
            throw new errors_1.AppError(`Registration has already been submitted (${lead.registration.registrationCode}).`, 409, 'ALREADY_REGISTERED');
        }
        const [branding, courses] = await Promise.all([
            (0, emailService_1.getSystemBranding)(),
            prisma_1.prisma.course.findMany({ where: { isActive: true }, orderBy: { createdAt: 'asc' } }),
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
    }
    catch (err) {
        next(err);
    }
});
const registrationBodySchema = zod_1.z.object({
    fullName: zod_1.z.string().min(2).max(120),
    dob: zod_1.z.string().min(4),
    gender: zod_1.z.enum(['Male', 'Female', 'Other']),
    phone: zod_1.z.string().min(10).max(20),
    email: zod_1.z.string().email(),
    parentName: zod_1.z.string().min(2).max(120),
    parentPhone: zod_1.z.string().min(10).max(20),
    collegeName: zod_1.z.string().min(2).max(200),
    degree: zod_1.z.string().min(1).max(100),
    department: zod_1.z.string().min(1).max(100),
    yearOfStudy: zod_1.z.string().min(1).max(50),
    fullAddress: zod_1.z.string().min(5).max(500),
    courseId: zod_1.z.string().min(1),
});
router.post('/registration/:token', upload_1.imageUpload.single('profilePhoto'), async (req, res, next) => {
    try {
        const token = String(req.params.token);
        const lead = await prisma_1.prisma.lead.findUnique({
            where: { registrationToken: token },
            include: { registration: true },
        });
        if (!lead || !lead.registrationTokenExpiresAt || lead.registrationTokenExpiresAt < new Date()) {
            throw new errors_1.AppError('This registration link is invalid or has expired.', 404, 'INVALID_TOKEN');
        }
        if (lead.registration) {
            throw new errors_1.AppError('Registration already submitted for this link.', 409, 'ALREADY_REGISTERED');
        }
        const parsed = registrationBodySchema.parse(req.body);
        const course = await prisma_1.prisma.course.findFirst({ where: { id: parsed.courseId, isActive: true } });
        if (!course)
            throw new errors_1.AppError('Selected course is invalid or inactive', 400, 'INVALID_COURSE');
        // Prevent duplicate registrations by email/phone for the same course
        const duplicateReg = await prisma_1.prisma.registration.findFirst({
            where: {
                courseId: course.id,
                OR: [{ email: parsed.email.toLowerCase().trim() }, { phone: parsed.phone.trim() }],
            },
        });
        if (duplicateReg) {
            throw new errors_1.AppError(`A registration already exists for this course (${duplicateReg.registrationCode}).`, 409, 'DUPLICATE_REGISTRATION');
        }
        let profilePhotoPath = null;
        if (req.file) {
            const stored = storageService_1.storageService.saveBuffer('photos', req.file.originalname, req.file.buffer);
            profilePhotoPath = stored.relativePath;
        }
        const registrationCode = (0, idGenerator_1.generateBusinessCode)('REG');
        const paymentToken = (0, idGenerator_1.generateSecureToken)(24);
        const paymentExpiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
        const paymentLink = `${env_1.env.frontendUrl}/payment-proof/${paymentToken}`;
        const registration = await prisma_1.prisma.$transaction(async (tx) => {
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
                    status: client_1.PaymentStatus.PAYMENT_LINK_SENT,
                    paymentLink,
                    paymentProofToken: paymentToken,
                    paymentProofTokenExpiresAt: paymentExpiresAt,
                    history: {
                        create: {
                            newStatus: client_1.PaymentStatus.PAYMENT_LINK_SENT,
                            note: 'Payment link automatically generated on registration submission',
                        },
                    },
                },
            });
            await tx.lead.update({
                where: { id: lead.id },
                data: { status: client_1.LeadStatus.REGISTRATION_COMPLETED },
            });
            await tx.leadActivity.create({
                data: {
                    leadId: lead.id,
                    actionType: 'REGISTRATION_SUBMITTED',
                    previousStatus: lead.status,
                    newStatus: client_1.LeadStatus.REGISTRATION_COMPLETED,
                    note: `Student submitted registration (${registrationCode}); payment link emailed`,
                },
            });
            return created;
        });
        const branding = await (0, emailService_1.getSystemBranding)();
        await Promise.allSettled([
            (0, emailService_1.sendEmailWithLog)({
                to: branding.officialEmail,
                subject: `Registration Submitted: ${registration.fullName} (${registration.registrationCode})`,
                templateName: 'registration_submitted_admin',
                referenceType: 'Registration',
                referenceId: registration.id,
                idempotencyKey: `reg-submitted-${registration.id}`,
                html: (0, emailService_1.renderEmailLayout)({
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
            (0, emailService_1.sendEmailWithLog)({
                to: registration.email,
                subject: `Complete Fee Payment — ${course.name} (${registration.registrationCode})`,
                templateName: 'payment_link_student',
                referenceType: 'Registration',
                referenceId: registration.id,
                idempotencyKey: `reg-payment-link-${registration.id}`,
                html: (0, emailService_1.renderEmailLayout)({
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
    }
    catch (err) {
        next(err);
    }
});
router.get('/payment-proof/:token', async (req, res, next) => {
    try {
        const token = String(req.params.token);
        const payment = await prisma_1.prisma.payment.findUnique({
            where: { paymentProofToken: token },
            include: {
                registration: {
                    include: { course: true },
                },
            },
        });
        if (!payment || !payment.paymentProofTokenExpiresAt || payment.paymentProofTokenExpiresAt < new Date()) {
            throw new errors_1.AppError('This payment proof link is invalid or has expired.', 404, 'INVALID_TOKEN');
        }
        if (payment.registration.status === 'REJECTED') {
            throw new errors_1.AppError('This registration has been rejected and is no longer eligible for payment.', 400, 'REGISTRATION_REJECTED');
        }
        const branding = await (0, emailService_1.getSystemBranding)();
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
    }
    catch (err) {
        next(err);
    }
});
const proofSchema = zod_1.z.object({
    transactionRef: zod_1.z.string().min(4).max(100),
    paymentDate: zod_1.z.string().optional(),
});
router.post('/payment-proof/:token', upload_1.imageUpload.single('screenshot'), async (req, res, next) => {
    try {
        const token = String(req.params.token);
        const payment = await prisma_1.prisma.payment.findUnique({
            where: { paymentProofToken: token },
            include: { registration: true },
        });
        if (!payment || !payment.paymentProofTokenExpiresAt || payment.paymentProofTokenExpiresAt < new Date()) {
            throw new errors_1.AppError('This payment proof link is invalid or has expired.', 404, 'INVALID_TOKEN');
        }
        if (payment.registration.status === 'REJECTED') {
            throw new errors_1.AppError('This registration has been rejected and is no longer eligible for payment.', 400, 'REGISTRATION_REJECTED');
        }
        if (payment.status === client_1.PaymentStatus.PAID) {
            throw new errors_1.AppError('This payment has already been verified as Paid.', 409, 'ALREADY_PAID');
        }
        if (!req.file) {
            throw new errors_1.AppError('Payment screenshot image is required', 400, 'SCREENSHOT_REQUIRED');
        }
        const parsed = proofSchema.parse(req.body);
        const stored = storageService_1.storageService.saveBuffer('payments', req.file.originalname, req.file.buffer);
        const updated = await prisma_1.prisma.$transaction(async (tx) => {
            const p = await tx.payment.update({
                where: { id: payment.id },
                data: {
                    status: client_1.PaymentStatus.PROOF_SUBMITTED,
                    transactionRef: parsed.transactionRef.trim(),
                    screenshotPath: stored.relativePath,
                    paymentDate: parsed.paymentDate ? new Date(parsed.paymentDate) : new Date(),
                },
            });
            await tx.paymentHistory.create({
                data: {
                    paymentId: payment.id,
                    previousStatus: payment.status,
                    newStatus: client_1.PaymentStatus.PROOF_SUBMITTED,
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
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=publicRoutes.js.map