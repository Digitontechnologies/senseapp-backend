"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const client_1 = require("@prisma/client");
const exceljs_1 = __importDefault(require("exceljs"));
const pdfkit_1 = __importDefault(require("pdfkit"));
const prisma_1 = require("../config/prisma");
const auth_1 = require("../middleware/auth");
const errors_1 = require("../utils/errors");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, (0, auth_1.authorize)(client_1.UserRole.ADMIN));
function resolveDateRange(preset, startDate, endDate) {
    const now = new Date();
    if (preset === 'today') {
        const gte = new Date(now);
        gte.setHours(0, 0, 0, 0);
        const lte = new Date(now);
        lte.setHours(23, 59, 59, 999);
        return { gte, lte };
    }
    if (preset === 'yesterday') {
        const d = new Date(now);
        d.setDate(d.getDate() - 1);
        const gte = new Date(d);
        gte.setHours(0, 0, 0, 0);
        const lte = new Date(d);
        lte.setHours(23, 59, 59, 999);
        return { gte, lte };
    }
    if (preset === 'week') {
        const gte = new Date(now);
        gte.setDate(gte.getDate() - 7);
        gte.setHours(0, 0, 0, 0);
        return { gte, lte: now };
    }
    if (preset === 'month') {
        const gte = new Date(now.getFullYear(), now.getMonth(), 1);
        return { gte, lte: now };
    }
    if (startDate || endDate) {
        return {
            ...(startDate ? { gte: new Date(startDate) } : {}),
            ...(endDate ? { lte: new Date(`${endDate}T23:59:59.999Z`) } : {}),
        };
    }
    return {};
}
async function buildReport(type, query) {
    const dateFilter = resolveDateRange(query.preset, query.startDate, query.endDate);
    const hasDate = Boolean(dateFilter.gte || dateFilter.lte);
    switch (type) {
        case 'daily-new-leads': {
            const leads = await prisma_1.prisma.lead.findMany({
                where: {
                    deletedAt: null,
                    ...(hasDate ? { createdAt: dateFilter } : {}),
                    ...(query.courseId ? { courseId: query.courseId } : {}),
                    ...(query.status ? { status: query.status } : {}),
                },
                include: { course: true, assignedTo: true },
                orderBy: { createdAt: 'desc' },
            });
            return {
                title: 'Daily New Leads Report',
                columns: [
                    { key: 'leadCode', header: 'Lead ID' },
                    { key: 'studentName', header: 'Student Name' },
                    { key: 'phone', header: 'Phone' },
                    { key: 'email', header: 'Email' },
                    { key: 'course', header: 'Course' },
                    { key: 'source', header: 'Source' },
                    { key: 'status', header: 'Status' },
                    { key: 'createdAt', header: 'Created Date' },
                ],
                rows: leads.map((l) => ({
                    leadCode: l.leadCode,
                    studentName: l.studentName,
                    phone: l.phone,
                    email: l.email,
                    course: l.course.name,
                    source: l.source,
                    status: l.status,
                    createdAt: l.createdAt.toISOString().slice(0, 10),
                })),
            };
        }
        case 'telecaller-followup': {
            const activities = await prisma_1.prisma.leadActivity.findMany({
                where: {
                    ...(hasDate ? { createdAt: dateFilter } : {}),
                    ...(query.courseId ? { lead: { courseId: query.courseId } } : {}),
                },
                include: { lead: { include: { course: true } }, user: true },
                orderBy: { createdAt: 'desc' },
            });
            return {
                title: 'Telecaller Follow-up Report',
                columns: [
                    { key: 'leadCode', header: 'Lead ID' },
                    { key: 'studentName', header: 'Student' },
                    { key: 'course', header: 'Course' },
                    { key: 'telecaller', header: 'Telecaller' },
                    { key: 'actionType', header: 'Action' },
                    { key: 'newStatus', header: 'Status' },
                    { key: 'note', header: 'Notes' },
                    { key: 'date', header: 'Timestamp' },
                ],
                rows: activities.map((a) => ({
                    leadCode: a.lead.leadCode,
                    studentName: a.lead.studentName,
                    course: a.lead.course.name,
                    telecaller: a.user?.name || 'System',
                    actionType: a.actionType,
                    newStatus: a.newStatus || '-',
                    note: a.note || '-',
                    date: a.createdAt.toISOString().slice(0, 16).replace('T', ' '),
                })),
            };
        }
        case 'course-enquiry': {
            const courses = await prisma_1.prisma.course.findMany({
                where: query.courseId ? { id: query.courseId } : {},
                include: {
                    leads: { where: { deletedAt: null, ...(hasDate ? { createdAt: dateFilter } : {}) } },
                    registrations: { where: hasDate ? { submittedAt: dateFilter } : {} },
                },
            });
            return {
                title: 'Course-wise Enquiry Report',
                columns: [
                    { key: 'code', header: 'Course Code' },
                    { key: 'name', header: 'Course Name' },
                    { key: 'fee', header: 'Current Fee (INR)' },
                    { key: 'enquiries', header: 'Total Enquiries' },
                    { key: 'registrations', header: 'Registrations' },
                ],
                rows: courses.map((c) => ({
                    code: c.code,
                    name: c.name,
                    fee: c.currentFee,
                    enquiries: c.leads.length,
                    registrations: c.registrations.length,
                })),
            };
        }
        case 'registration-conversion': {
            const regs = await prisma_1.prisma.registration.findMany({
                where: {
                    ...(hasDate ? { submittedAt: dateFilter } : {}),
                    ...(query.courseId ? { courseId: query.courseId } : {}),
                    ...(query.status ? { status: query.status } : {}),
                },
                include: { course: true, lead: true, payment: true },
                orderBy: { submittedAt: 'desc' },
            });
            return {
                title: 'Registration Conversion Report',
                columns: [
                    { key: 'registrationCode', header: 'Registration ID' },
                    { key: 'leadCode', header: 'Lead ID' },
                    { key: 'fullName', header: 'Student Name' },
                    { key: 'course', header: 'Course' },
                    { key: 'feeSnapshot', header: 'Agreed Fee' },
                    { key: 'status', header: 'Registration Status' },
                    { key: 'paymentStatus', header: 'Payment Status' },
                    { key: 'submittedAt', header: 'Submitted Date' },
                ],
                rows: regs.map((r) => ({
                    registrationCode: r.registrationCode,
                    leadCode: r.lead?.leadCode || 'Direct',
                    fullName: r.fullName,
                    course: r.course.name,
                    feeSnapshot: r.feeSnapshot,
                    status: r.status,
                    paymentStatus: r.payment?.status || 'N/A',
                    submittedAt: r.submittedAt.toISOString().slice(0, 10),
                })),
            };
        }
        case 'payment-collection': {
            const payments = await prisma_1.prisma.payment.findMany({
                where: {
                    status: client_1.PaymentStatus.PAID,
                    ...(hasDate ? { verificationDate: dateFilter } : {}),
                    ...(query.courseId ? { registration: { courseId: query.courseId } } : {}),
                },
                include: { registration: { include: { course: true } }, verifiedBy: true },
                orderBy: { verificationDate: 'desc' },
            });
            return {
                title: 'Payment Collection Report',
                columns: [
                    { key: 'registrationCode', header: 'Registration ID' },
                    { key: 'studentName', header: 'Student Name' },
                    { key: 'course', header: 'Course' },
                    { key: 'amount', header: 'Amount (INR)' },
                    { key: 'transactionRef', header: 'UTR / Ref' },
                    { key: 'verifiedBy', header: 'Verified By' },
                    { key: 'verifiedAt', header: 'Verified Date' },
                ],
                rows: payments.map((p) => ({
                    registrationCode: p.registration.registrationCode,
                    studentName: p.registration.fullName,
                    course: p.registration.course.name,
                    amount: p.courseFee,
                    transactionRef: p.transactionRef || '-',
                    verifiedBy: p.verifiedBy?.name || '-',
                    verifiedAt: p.verificationDate ? p.verificationDate.toISOString().slice(0, 10) : '-',
                })),
            };
        }
        case 'pending-payment': {
            const payments = await prisma_1.prisma.payment.findMany({
                where: {
                    status: { not: client_1.PaymentStatus.PAID },
                    ...(hasDate ? { updatedAt: dateFilter } : {}),
                    ...(query.courseId ? { registration: { courseId: query.courseId } } : {}),
                    ...(query.status ? { status: query.status } : {}),
                },
                include: { registration: { include: { course: true } } },
                orderBy: { updatedAt: 'desc' },
            });
            return {
                title: 'Pending Payment Report',
                columns: [
                    { key: 'registrationCode', header: 'Registration ID' },
                    { key: 'studentName', header: 'Student Name' },
                    { key: 'phone', header: 'Phone' },
                    { key: 'course', header: 'Course' },
                    { key: 'amount', header: 'Fee (INR)' },
                    { key: 'status', header: 'Payment Status' },
                ],
                rows: payments.map((p) => ({
                    registrationCode: p.registration.registrationCode,
                    studentName: p.registration.fullName,
                    phone: p.registration.phone,
                    course: p.registration.course.name,
                    amount: p.courseFee,
                    status: p.status,
                })),
            };
        }
        case 'trainer-students': {
            const students = await prisma_1.prisma.student.findMany({
                where: {
                    ...(query.trainerId ? { trainerId: query.trainerId } : {}),
                    ...(query.courseId ? { courseId: query.courseId } : {}),
                    ...(query.status ? { trainingStatus: query.status } : {}),
                },
                include: { registration: true, course: true, trainer: true, batch: true },
            });
            return {
                title: 'Trainer-wise Student Report',
                columns: [
                    { key: 'studentCode', header: 'Student ID' },
                    { key: 'studentName', header: 'Student Name' },
                    { key: 'trainer', header: 'Trainer' },
                    { key: 'course', header: 'Course' },
                    { key: 'batch', header: 'Batch' },
                    { key: 'trainingStatus', header: 'Training Status' },
                ],
                rows: students.map((s) => ({
                    studentCode: s.studentCode,
                    studentName: s.registration.fullName,
                    trainer: s.trainer?.name || 'Unassigned',
                    course: s.course.name,
                    batch: s.batch?.name || 'Unassigned',
                    trainingStatus: s.trainingStatus,
                })),
            };
        }
        case 'batch-students': {
            const batches = await prisma_1.prisma.batch.findMany({
                where: {
                    ...(query.courseId ? { courseId: query.courseId } : {}),
                    ...(query.trainerId ? { trainerId: query.trainerId } : {}),
                    ...(query.status ? { status: query.status } : {}),
                },
                include: { course: true, trainer: true, _count: { select: { students: true } } },
            });
            return {
                title: 'Batch-wise Student Report',
                columns: [
                    { key: 'batchCode', header: 'Batch Code' },
                    { key: 'name', header: 'Batch Name' },
                    { key: 'course', header: 'Course' },
                    { key: 'trainer', header: 'Trainer' },
                    { key: 'studentCount', header: 'Enrolled Students' },
                    { key: 'startDate', header: 'Start Date' },
                    { key: 'status', header: 'Status' },
                ],
                rows: batches.map((b) => ({
                    batchCode: b.batchCode,
                    name: b.name,
                    course: b.course.name,
                    trainer: b.trainer.name,
                    studentCount: b._count.students,
                    startDate: b.startDate.toISOString().slice(0, 10),
                    status: b.status,
                })),
            };
        }
        case 'certificates-issued': {
            const certs = await prisma_1.prisma.certificate.findMany({
                where: {
                    ...(hasDate ? { issuedAt: dateFilter } : {}),
                    ...(query.courseId ? { student: { courseId: query.courseId } } : {}),
                },
                include: { student: { include: { registration: true, course: true } } },
                orderBy: { issuedAt: 'desc' },
            });
            return {
                title: 'Certificate Issued Report',
                columns: [
                    { key: 'certificateCode', header: 'Certificate ID' },
                    { key: 'studentCode', header: 'Student ID' },
                    { key: 'studentName', header: 'Student Name' },
                    { key: 'course', header: 'Course' },
                    { key: 'emailStatus', header: 'Email Status' },
                    { key: 'issuedAt', header: 'Issued Date' },
                ],
                rows: certs.map((c) => ({
                    certificateCode: c.certificateCode,
                    studentCode: c.student.studentCode,
                    studentName: c.student.registration.fullName,
                    course: c.student.course.name,
                    emailStatus: c.emailStatus,
                    issuedAt: c.issuedAt.toISOString().slice(0, 10),
                })),
            };
        }
        case 'monthly-revenue': {
            const payments = await prisma_1.prisma.payment.findMany({
                where: {
                    status: client_1.PaymentStatus.PAID,
                    ...(hasDate ? { verificationDate: dateFilter } : {}),
                    ...(query.courseId ? { registration: { courseId: query.courseId } } : {}),
                },
                include: { registration: { include: { course: true } } },
            });
            const grouped = new Map();
            payments.forEach((p) => {
                const d = p.verificationDate || p.updatedAt;
                const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                const prev = grouped.get(key) || { count: 0, total: 0 };
                grouped.set(key, { count: prev.count + 1, total: prev.total + p.courseFee });
            });
            return {
                title: 'Monthly Revenue Report',
                columns: [
                    { key: 'month', header: 'Month' },
                    { key: 'paidStudents', header: 'Paid Students' },
                    { key: 'revenue', header: 'Total Revenue (INR)' },
                ],
                rows: Array.from(grouped.entries())
                    .sort(([a], [b]) => a.localeCompare(b))
                    .map(([month, v]) => ({
                    month,
                    paidStudents: v.count,
                    revenue: v.total,
                })),
            };
        }
        default:
            throw new errors_1.AppError(`Unknown report type: ${type}`, 400, 'INVALID_REPORT_TYPE');
    }
}
router.get('/:type', async (req, res, next) => {
    try {
        const type = String(req.params.type);
        const report = await buildReport(type, req.query);
        res.json({ success: true, report });
    }
    catch (err) {
        next(err);
    }
});
router.get('/:type/export', async (req, res, next) => {
    try {
        const type = String(req.params.type);
        const format = String(req.query.format || 'xlsx');
        const report = await buildReport(type, req.query);
        if (format === 'xlsx') {
            const workbook = new exceljs_1.default.Workbook();
            const sheet = workbook.addWorksheet(report.title.slice(0, 31));
            sheet.columns = report.columns.map((c) => ({ header: c.header, key: c.key, width: 22 }));
            report.rows.forEach((r) => sheet.addRow(r));
            sheet.getRow(1).font = { bold: true };
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${type}.xlsx"`);
            await workbook.xlsx.write(res);
            res.end();
            return;
        }
        if (format === 'pdf') {
            const doc = new pdfkit_1.default({ size: 'A4', layout: 'landscape', margin: 36 });
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${type}.pdf"`);
            doc.pipe(res);
            doc.fontSize(16).font('Helvetica-Bold').text(`Senseapp Technology Pvt. Ltd. — ${report.title}`);
            doc.moveDown(0.5);
            doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`Generated: ${new Date().toLocaleString('en-IN')}`);
            doc.moveDown(1);
            const headerLine = report.columns.map((c) => c.header).join('  |  ');
            doc.fontSize(9).font('Helvetica-Bold').fillColor('#0f172a').text(headerLine);
            doc.moveDown(0.3);
            report.rows.forEach((row) => {
                const line = report.columns.map((c) => String(row[c.key] ?? '')).join('  |  ');
                doc.fontSize(8.5).font('Helvetica').fillColor('#334155').text(line);
            });
            doc.end();
            return;
        }
        throw new errors_1.AppError('Supported export formats are xlsx and pdf', 400, 'INVALID_FORMAT');
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=reportRoutes.js.map