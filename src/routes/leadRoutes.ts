import { Router } from 'express';
import { LeadStatus, Prisma, UserRole } from '@prisma/client';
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
router.use(authenticate, authorize(UserRole.ADMIN, UserRole.TELECALLER));

router.get('/', async (req, res, next) => {
  try {
    const search = (req.query.search as string) || '';
    const courseId = (req.query.courseId as string) || '';
    const status = (req.query.status as LeadStatus) || '';
    const dueToday = req.query.dueToday === 'true';

    const where: Prisma.LeadWhereInput = { deletedAt: null };

    if (search.trim()) {
      where.OR = [
        { studentName: { contains: search.trim(), mode: 'insensitive' } },
        { phone: { contains: search.trim(), mode: 'insensitive' } },
        { email: { contains: search.trim(), mode: 'insensitive' } },
        { leadCode: { contains: search.trim(), mode: 'insensitive' } },
        { collegeName: { contains: search.trim(), mode: 'insensitive' } },
      ];
    }

    if (courseId) where.courseId = courseId;
    if (status) where.status = status;

    if (dueToday) {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const end = new Date();
      end.setHours(23, 59, 59, 999);
      where.nextFollowUpDate = { gte: start, lte: end };
    }

    const leads = await prisma.lead.findMany({
      where,
      include: {
        course: { select: { id: true, name: true, code: true } },
        assignedTo: { select: { id: true, name: true, email: true } },
        registration: { select: { id: true, registrationCode: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ success: true, leads });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const lead = await prisma.lead.findUnique({
      where: { id },
      include: {
        course: true,
        assignedTo: { select: { id: true, name: true, email: true } },
        registration: true,
        activities: {
          include: { user: { select: { id: true, name: true, role: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!lead || lead.deletedAt) throw new AppError('Lead not found', 404, 'NOT_FOUND');
    res.json({ success: true, lead });
  } catch (err) {
    next(err);
  }
});

const activitySchema = z.object({
  status: z.nativeEnum(LeadStatus).optional(),
  note: z.string().min(1).max(2000),
  nextFollowUpDate: z.string().nullable().optional(),
});

router.patch('/:id/activity', validateBody(activitySchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.lead.findUnique({ where: { id } });
    if (!existing || existing.deletedAt) throw new AppError('Lead not found', 404, 'NOT_FOUND');

    const { status, note, nextFollowUpDate } = req.body;
    const nextStatus = status ?? existing.status;

    const updated = await prisma.$transaction(async (tx) => {
      const lead = await tx.lead.update({
        where: { id },
        data: {
          status: nextStatus,
          lastContactDate: new Date(),
          nextFollowUpDate:
            nextFollowUpDate === null
              ? null
              : nextFollowUpDate
                ? new Date(nextFollowUpDate)
                : existing.nextFollowUpDate,
          notes: note,
        },
      });

      await tx.leadActivity.create({
        data: {
          leadId: id,
          userId: req.user!.id,
          actionType: status && status !== existing.status ? 'STATUS_AND_NOTE' : 'CALL_NOTE',
          previousStatus: existing.status,
          newStatus: nextStatus,
          note,
          nextFollowUpDate: nextFollowUpDate ? new Date(nextFollowUpDate) : null,
        },
      });

      return lead;
    });

    res.json({ success: true, lead: updated });
  } catch (err) {
    next(err);
  }
});

const assignSchema = z.object({
  telecallerId: z.string().min(1),
});

router.patch('/:id/assign', authorize(UserRole.ADMIN), validateBody(assignSchema), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const { telecallerId } = req.body;

    const telecaller = await prisma.user.findFirst({
      where: { id: telecallerId, role: UserRole.TELECALLER, isActive: true },
    });
    if (!telecaller) throw new AppError('Telecaller not found or inactive', 404, 'NOT_FOUND');

    const existing = await prisma.lead.findUnique({ where: { id } });
    if (!existing) throw new AppError('Lead not found', 404, 'NOT_FOUND');

    const lead = await prisma.$transaction(async (tx) => {
      const updated = await tx.lead.update({
        where: { id },
        data: {
          assignedToId: telecaller.id,
          status: existing.status === LeadStatus.NEW ? LeadStatus.ASSIGNED : existing.status,
        },
      });

      await tx.leadActivity.create({
        data: {
          leadId: id,
          userId: req.user!.id,
          actionType: 'ASSIGNED_TELECALLER',
          previousStatus: existing.status,
          newStatus: updated.status,
          note: `Lead assigned to ${telecaller.name}`,
        },
      });

      return updated;
    });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'ASSIGN_LEAD',
      entityType: 'Lead',
      entityId: id,
      details: { telecallerId },
      ipAddress: req.ip,
    });

    res.json({ success: true, lead });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/send-registration-link', async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const lead = await prisma.lead.findUnique({
      where: { id },
      include: { course: true, registration: true },
    });

    if (!lead || lead.deletedAt) throw new AppError('Lead not found', 404, 'NOT_FOUND');
    if (lead.registration) {
      throw new AppError('This student has already completed registration.', 409, 'ALREADY_REGISTERED');
    }

    const token = lead.registrationToken || generateSecureToken(24);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days expiry

    const updated = await prisma.$transaction(async (tx) => {
      const l = await tx.lead.update({
        where: { id },
        data: {
          registrationToken: token,
          registrationTokenExpiresAt: expiresAt,
          status: LeadStatus.REGISTRATION_LINK_SENT,
          lastContactDate: new Date(),
        },
      });

      await tx.leadActivity.create({
        data: {
          leadId: id,
          userId: req.user!.id,
          actionType: 'REGISTRATION_LINK_SENT',
          previousStatus: lead.status,
          newStatus: LeadStatus.REGISTRATION_LINK_SENT,
          note: `Unique registration link emailed to ${lead.email}`,
        },
      });

      return l;
    });

    const registrationUrl = `${env.frontendUrl}/register/${token}`;
    const branding = await getSystemBranding();

    await sendEmailWithLog({
      to: lead.email,
      subject: `Complete Your Internship Registration — ${lead.course.name}`,
      templateName: 'registration_link_student',
      referenceType: 'Lead',
      referenceId: lead.id,
      html: renderEmailLayout({
        ...branding,
        title: 'Complete Your Internship Registration',
        bodyHtml: `
          <p style="margin:0 0 14px;">Dear <strong>${lead.studentName}</strong>,</p>
          <p style="margin:0 0 14px;">Thank you for your interest in the <strong>${lead.course.name}</strong> at <strong>${branding.companyName}</strong></p>
          <p style="margin:0 0 22px;">Please use the secure link below to complete your official internship registration form (valid for 7 days):</p>
          <p style="margin:0 0 24px;">
            <a href="${registrationUrl}" style="display:inline-block;background-color:#2563eb;color:#ffffff;text-decoration:none;padding:13px 26px;border-radius:8px;font-weight:600;font-size:14px;">
              Complete Registration Form
            </a>
          </p>
          <div style="padding:14px 16px;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:12.5px;color:#64748b;word-break:break-all;">
            <div style="font-weight:600;color:#475569;margin-bottom:4px;">Direct Registration Link</div>
            <a href="${registrationUrl}" style="color:#2563eb;text-decoration:none;">${registrationUrl}</a>
          </div>
        `,
      }),
    });

    res.json({
      success: true,
      registrationUrl,
      lead: updated,
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', authorize(UserRole.ADMIN), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const lead = await prisma.lead.findUnique({ where: { id } });
    if (!lead || lead.deletedAt) throw new AppError('Lead not found', 404, 'NOT_FOUND');

    await prisma.lead.update({
      where: { id },
      data: { deletedAt: new Date() },
    });

    await recordAuditLog({
      userId: req.user!.id,
      action: 'LEAD_DELETED',
      entityType: 'Lead',
      entityId: id,
      details: { leadCode: lead.leadCode, studentName: lead.studentName },
      ipAddress: req.ip,
    });

    res.json({ success: true, message: 'Lead deleted successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
