"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate);
router.get('/admin', (0, auth_1.authorize)(client_1.UserRole.ADMIN), async (_req, res, next) => {
    try {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const [totalLeads, newLeadsToday, totalRegistrations, pendingApprovals, paymentPending, paidPayments, activeBatches, totalTrainers, totalCompletedStudents, certificatesIssued, courses, leadsForCharts, trainers, recentLeads, recentRegistrations, recentPayments, recentRecommendations,] = await Promise.all([
            prisma_1.prisma.lead.count({ where: { deletedAt: null } }),
            prisma_1.prisma.lead.count({ where: { deletedAt: null, createdAt: { gte: startOfToday } } }),
            prisma_1.prisma.registration.count(),
            prisma_1.prisma.registration.count({ where: { status: client_1.RegistrationStatus.PENDING_APPROVAL } }),
            prisma_1.prisma.payment.count({
                where: {
                    registration: { status: { not: client_1.RegistrationStatus.REJECTED } },
                    status: {
                        in: [
                            client_1.PaymentStatus.NOT_REQUESTED,
                            client_1.PaymentStatus.PAYMENT_LINK_SENT,
                            client_1.PaymentStatus.AWAITING_PAYMENT,
                            client_1.PaymentStatus.PROOF_SUBMITTED,
                            client_1.PaymentStatus.VERIFICATION_PENDING,
                        ],
                    },
                },
            }),
            prisma_1.prisma.payment.findMany({
                where: { status: client_1.PaymentStatus.PAID },
                select: { courseFee: true, verificationDate: true, updatedAt: true },
            }),
            prisma_1.prisma.batch.count({ where: { status: client_1.BatchStatus.ACTIVE } }),
            prisma_1.prisma.trainer.count({ where: { isActive: true } }),
            prisma_1.prisma.student.count({ where: { trainingStatus: client_1.TrainingStatus.COMPLETED } }),
            prisma_1.prisma.certificate.count(),
            prisma_1.prisma.course.findMany({
                select: { id: true, name: true, _count: { select: { leads: { where: { deletedAt: null } } } } },
            }),
            prisma_1.prisma.lead.findMany({
                where: { deletedAt: null },
                select: { createdAt: true, status: true, source: true },
            }),
            prisma_1.prisma.trainer.findMany({
                select: { id: true, name: true, _count: { select: { students: true } } },
            }),
            prisma_1.prisma.lead.findMany({
                where: { deletedAt: null },
                orderBy: { createdAt: 'desc' },
                take: 5,
                select: { id: true, leadCode: true, studentName: true, createdAt: true, course: { select: { name: true } } },
            }),
            prisma_1.prisma.registration.findMany({
                orderBy: { submittedAt: 'desc' },
                take: 5,
                select: { id: true, registrationCode: true, fullName: true, status: true, submittedAt: true },
            }),
            prisma_1.prisma.payment.findMany({
                where: { status: { in: [client_1.PaymentStatus.PROOF_SUBMITTED, client_1.PaymentStatus.PAID] } },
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
            prisma_1.prisma.certificateRecommendation.findMany({
                where: { status: client_1.RecommendationStatus.PENDING },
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
        const dailyLeadMap = new Map();
        for (let i = 13; i >= 0; i--) {
            const d = new Date();
            d.setDate(d.getDate() - i);
            dailyLeadMap.set(d.toISOString().slice(0, 10), 0);
        }
        leadsForCharts.forEach((l) => {
            const key = l.createdAt.toISOString().slice(0, 10);
            if (dailyLeadMap.has(key))
                dailyLeadMap.set(key, (dailyLeadMap.get(key) || 0) + 1);
        });
        // Lead Conversion Breakdown & Lead Source Analytics
        const statusMap = new Map();
        const sourceMap = new Map();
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
        const monthMap = new Map();
        paidPayments.forEach((p) => {
            const d = p.verificationDate || p.updatedAt;
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            monthMap.set(key, (monthMap.get(key) || 0) + p.courseFee);
        });
        // Payment Status Breakdown
        const paymentStatusGroups = await prisma_1.prisma.payment.groupBy({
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
    }
    catch (err) {
        next(err);
    }
});
router.get('/telecaller', (0, auth_1.authorize)(client_1.UserRole.TELECALLER, client_1.UserRole.ADMIN), async (req, res, next) => {
    try {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const endOfToday = new Date();
        endOfToday.setHours(23, 59, 59, 999);
        const baseWhere = req.user.role === client_1.UserRole.TELECALLER ? { deletedAt: null, assignedToId: req.user.id } : { deletedAt: null };
        const [totalLeads, newLeads, contactedLeads, interestedLeads, followUpsDueToday, registrationLinksSent, convertedStudents, dueList,] = await Promise.all([
            prisma_1.prisma.lead.count({ where: baseWhere }),
            prisma_1.prisma.lead.count({ where: { ...baseWhere, status: client_1.LeadStatus.NEW } }),
            prisma_1.prisma.lead.count({ where: { ...baseWhere, status: client_1.LeadStatus.CONTACTED } }),
            prisma_1.prisma.lead.count({ where: { ...baseWhere, status: client_1.LeadStatus.INTERESTED } }),
            prisma_1.prisma.lead.count({
                where: { ...baseWhere, nextFollowUpDate: { gte: startOfToday, lte: endOfToday } },
            }),
            prisma_1.prisma.lead.count({ where: { ...baseWhere, status: client_1.LeadStatus.REGISTRATION_LINK_SENT } }),
            prisma_1.prisma.lead.count({ where: { ...baseWhere, status: client_1.LeadStatus.CONVERTED } }),
            prisma_1.prisma.lead.findMany({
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
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=dashboardRoutes.js.map