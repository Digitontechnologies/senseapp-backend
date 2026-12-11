import { Router } from 'express';
import {
  BatchStatus,
  LeadStatus,
  PaymentStatus,
  RecommendationStatus,
  RegistrationStatus,
  TrainingStatus,
  UserRole,
} from '@prisma/client';
import { prisma } from '../config/prisma';
import { authenticate, authorize } from '../middleware/auth';

const router = Router();
router.use(authenticate);

router.get('/admin', authorize(UserRole.ADMIN), async (_req, res, next) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      totalLeads,
      newLeadsToday,
      totalRegistrations,
      pendingApprovals,
      paymentPending,
      paidPayments,
      activeBatches,
      totalTrainers,
      totalCompletedStudents,
      certificatesIssued,
      courses,
      leadsForCharts,
      trainers,
      recentLeads,
      recentRegistrations,
      recentPayments,
      recentRecommendations,
    ] = await Promise.all([
      prisma.lead.count({ where: { deletedAt: null } }),
      prisma.lead.count({ where: { deletedAt: null, createdAt: { gte: startOfToday } } }),
      prisma.registration.count(),
      prisma.registration.count({ where: { status: RegistrationStatus.PENDING_APPROVAL } }),
      prisma.payment.count({
        where: {
          registration: { status: { not: RegistrationStatus.REJECTED } },
          status: {
            in: [
              PaymentStatus.NOT_REQUESTED,
              PaymentStatus.PAYMENT_LINK_SENT,
              PaymentStatus.AWAITING_PAYMENT,
              PaymentStatus.PROOF_SUBMITTED,
              PaymentStatus.VERIFICATION_PENDING,
            ],
          },
        },
      }),
      prisma.payment.findMany({
        where: { status: PaymentStatus.PAID },
        select: { courseFee: true, verificationDate: true, updatedAt: true },
      }),
      prisma.batch.count({ where: { status: BatchStatus.ACTIVE } }),
      prisma.trainer.count({ where: { isActive: true } }),
      prisma.student.count({ where: { trainingStatus: TrainingStatus.COMPLETED } }),
      prisma.certificate.count(),
      prisma.course.findMany({
        select: { id: true, name: true, _count: { select: { leads: { where: { deletedAt: null } } } } },
      }),
      prisma.lead.findMany({
        where: { deletedAt: null },
        select: { createdAt: true, status: true, source: true },
      }),
      prisma.trainer.findMany({
        select: { id: true, name: true, _count: { select: { students: true } } },
      }),
      prisma.lead.findMany({
        where: { deletedAt: null },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, leadCode: true, studentName: true, createdAt: true, course: { select: { name: true } } },
      }),
      prisma.registration.findMany({
        orderBy: { submittedAt: 'desc' },
        take: 5,
        select: { id: true, registrationCode: true, fullName: true, status: true, submittedAt: true },
      }),
      prisma.payment.findMany({
        where: { status: { in: [PaymentStatus.PROOF_SUBMITTED, PaymentStatus.PAID] } },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          status: true,
          courseFee: true,
          updatedAt: true,
          registration: { select: { fullName: true, registrationCode: true } },
        },
      }),
      prisma.certificateRecommendation.findMany({
        where: { status: RecommendationStatus.PENDING },
        orderBy: { recommendedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          recommendedAt: true,
          trainer: { select: { name: true } },
          student: { select: { studentCode: true, registration: { select: { fullName: true } } } },
        },
      }),
    ]);

    const totalPaidStudents = paidPayments.length;
    const totalRevenue = paidPayments.reduce((sum, p) => sum + p.courseFee, 0);

    // Daily Lead Growth (last 14 days)
    const dailyLeadMap = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      dailyLeadMap.set(d.toISOString().slice(0, 10), 0);
    }
    leadsForCharts.forEach((l) => {
      const key = l.createdAt.toISOString().slice(0, 10);
      if (dailyLeadMap.has(key)) dailyLeadMap.set(key, (dailyLeadMap.get(key) || 0) + 1);
    });

    // Lead Conversion Breakdown & Lead Source Analytics
    const statusMap = new Map<string, number>();
    const sourceMap = new Map<string, number>();
    leadsForCharts.forEach((l) => {
      statusMap.set(l.status, (statusMap.get(l.status) || 0) + 1);
      const src = (l.source || 'Direct').trim() || 'Direct';
      sourceMap.set(src, (sourceMap.get(src) || 0) + 1);
    });
    const totalLeadCountForSource = leadsForCharts.length || 1;
    const leadSources = Array.from(sourceMap.entries())
      .map(([source, count]) => ({
        source,
        count,
        percentage: Math.round((count / totalLeadCountForSource) * 100),
      }))
      .sort((a, b) => b.count - a.count);

    // Monthly Revenue
    const monthMap = new Map<string, number>();
    paidPayments.forEach((p) => {
      const d = p.verificationDate || p.updatedAt;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      monthMap.set(key, (monthMap.get(key) || 0) + p.courseFee);
    });

    // Payment Status Breakdown
    const paymentStatusGroups = await prisma.payment.groupBy({
      by: ['status'],
      _count: { id: true },
    });

    res.json({
      success: true,
      kpis: {
        totalLeads,
        newLeadsToday,
        totalRegistrations,
        pendingApprovals,
        paymentPending,
        totalPaidStudents,
        totalRevenue,
        activeBatches,
        totalTrainers,
        totalCompletedStudents,
        certificatesIssued,
      },
      charts: {
        dailyLeadGrowth: Array.from(dailyLeadMap.entries()).map(([date, count]) => ({ date, count })),
        courseWiseEnquiries: courses.map((c) => ({ name: c.name, count: c._count.leads })),
        leadConversion: Array.from(statusMap.entries()).map(([status, count]) => ({ status, count })),
        monthlyRevenue: Array.from(monthMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, revenue]) => ({ month, revenue })),
        paymentStatus: paymentStatusGroups.map((g) => ({ status: g.status, count: g._count.id })),
        trainerWiseStudents: trainers.map((t) => ({ name: t.name, count: t._count.students })),
        leadSources,
      },
      recentActivities: {
        recentLeads,
        recentRegistrations,
        recentPayments,
        recentRecommendations,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/telecaller', authorize(UserRole.TELECALLER, UserRole.ADMIN), async (req, res, next) => {
  try {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    const baseWhere = req.user!.role === UserRole.TELECALLER ? { deletedAt: null, assignedToId: req.user!.id } : { deletedAt: null };

    const [
      totalLeads,
      newLeads,
      contactedLeads,
      interestedLeads,
      followUpsDueToday,
      registrationLinksSent,
      convertedStudents,
      dueList,
    ] = await Promise.all([
      prisma.lead.count({ where: baseWhere }),
      prisma.lead.count({ where: { ...baseWhere, status: LeadStatus.NEW } }),
      prisma.lead.count({ where: { ...baseWhere, status: LeadStatus.CONTACTED } }),
      prisma.lead.count({ where: { ...baseWhere, status: LeadStatus.INTERESTED } }),
      prisma.lead.count({
        where: { ...baseWhere, nextFollowUpDate: { gte: startOfToday, lte: endOfToday } },
      }),
      prisma.lead.count({ where: { ...baseWhere, status: LeadStatus.REGISTRATION_LINK_SENT } }),
      prisma.lead.count({ where: { ...baseWhere, status: LeadStatus.CONVERTED } }),
      prisma.lead.findMany({
        where: { ...baseWhere, nextFollowUpDate: { lte: endOfToday } },
        include: { course: { select: { name: true } } },
        orderBy: { nextFollowUpDate: 'asc' },
        take: 15,
      }),
    ]);

    res.json({
      success: true,
      kpis: {
        totalLeads,
        newLeads,
        contactedLeads,
        interestedLeads,
        followUpsDueToday,
        registrationLinksSent,
        convertedStudents,
      },
      dueList,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
