"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const zod_1 = require("zod");
const prisma_1 = require("../config/prisma");
const env_1 = require("../config/env");
const errors_1 = require("../utils/errors");
const validate_1 = require("../middleware/validate");
const auth_1 = require("../middleware/auth");
const audit_1 = require("../utils/audit");
const router = (0, express_1.Router)();
const loginSchema = zod_1.z.object({
    email: zod_1.z.string().email(),
    password: zod_1.z.string().min(6),
});
const changePasswordSchema = zod_1.z.object({
    currentPassword: zod_1.z.string().min(6),
    newPassword: zod_1.z.string().min(8),
});
router.post('/login', (0, validate_1.validateBody)(loginSchema), async (req, res, next) => {
    try {
        const { email, password } = req.body;
        const user = await prisma_1.prisma.user.findUnique({
            where: { email: email.toLowerCase().trim() },
            include: { trainerProfile: true },
        });
        if (!user || !user.isActive || user.deletedAt) {
            throw new errors_1.AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
        }
        const valid = await bcryptjs_1.default.compare(password, user.passwordHash);
        if (!valid) {
            throw new errors_1.AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
        }
        const token = jsonwebtoken_1.default.sign({ userId: user.id, role: user.role }, env_1.env.jwtSecret, {
            expiresIn: env_1.env.jwtExpiresIn,
        });
        await (0, audit_1.recordAuditLog)({
            userId: user.id,
            action: 'LOGIN',
            entityType: 'User',
            entityId: user.id,
            ipAddress: req.ip,
        });
        res.json({
            success: true,
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                phone: user.phone,
                trainerId: user.trainerProfile?.id ?? null,
            },
        });
    }
    catch (err) {
        next(err);
    }
});
router.get('/me', auth_1.authenticate, async (req, res, next) => {
    try {
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: req.user.id },
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                phone: true,
                isActive: true,
                trainerProfile: true,
            },
        });
        res.json({ success: true, user });
    }
    catch (err) {
        next(err);
    }
});
router.post('/change-password', auth_1.authenticate, (0, validate_1.validateBody)(changePasswordSchema), async (req, res, next) => {
    try {
        const { currentPassword, newPassword } = req.body;
        const user = await prisma_1.prisma.user.findUnique({ where: { id: req.user.id } });
        if (!user)
            throw new errors_1.AppError('User not found', 404, 'NOT_FOUND');
        const valid = await bcryptjs_1.default.compare(currentPassword, user.passwordHash);
        if (!valid)
            throw new errors_1.AppError('Current password is incorrect', 400, 'INVALID_PASSWORD');
        const passwordHash = await bcryptjs_1.default.hash(newPassword, 12);
        await prisma_1.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
        await (0, audit_1.recordAuditLog)({
            userId: user.id,
            action: 'CHANGE_PASSWORD',
            entityType: 'User',
            entityId: user.id,
            ipAddress: req.ip,
        });
        res.json({ success: true, message: 'Password updated successfully' });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=authRoutes.js.map