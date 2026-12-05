"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticate = authenticate;
exports.authorize = authorize;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const env_1 = require("../config/env");
const prisma_1 = require("../config/prisma");
const errors_1 = require("../utils/errors");
async function authenticate(req, _res, next) {
    try {
        const authHeader = req.headers.authorization;
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            throw new errors_1.AppError('Authentication required', 401, 'UNAUTHORIZED');
        }
        const token = authHeader.slice(7);
        const decoded = jsonwebtoken_1.default.verify(token, env_1.env.jwtSecret);
        const user = await prisma_1.prisma.user.findUnique({
            where: { id: decoded.userId },
            include: { trainerProfile: { select: { id: true, isActive: true } } },
        });
        if (!user || !user.isActive || user.deletedAt) {
            throw new errors_1.AppError('Account is inactive or not found', 401, 'UNAUTHORIZED');
        }
        req.user = {
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
            trainerId: user.trainerProfile?.id ?? null,
        };
        next();
    }
    catch (err) {
        if (err instanceof errors_1.AppError)
            return next(err);
        return next(new errors_1.AppError('Invalid or expired token', 401, 'UNAUTHORIZED'));
    }
}
function authorize(...roles) {
    return (req, _res, next) => {
        if (!req.user) {
            return next(new errors_1.AppError('Authentication required', 401, 'UNAUTHORIZED'));
        }
        if (!roles.includes(req.user.role)) {
            return next(new errors_1.AppError('You do not have permission to perform this action', 403, 'FORBIDDEN'));
        }
        next();
    };
}
//# sourceMappingURL=auth.js.map