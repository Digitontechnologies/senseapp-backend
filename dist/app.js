"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.createApp = createApp;
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const path_1 = __importDefault(require("path"));
const env_1 = require("./config/env");
const errorHandler_1 = require("./middleware/errorHandler");
const storageService_1 = require("./services/storageService");
const authRoutes_1 = __importDefault(require("./routes/authRoutes"));
const publicRoutes_1 = __importDefault(require("./routes/publicRoutes"));
const courseRoutes_1 = __importDefault(require("./routes/courseRoutes"));
const leadRoutes_1 = __importDefault(require("./routes/leadRoutes"));
const registrationRoutes_1 = __importDefault(require("./routes/registrationRoutes"));
const offerLetterRoutes_1 = __importDefault(require("./routes/offerLetterRoutes"));
const paymentRoutes_1 = __importDefault(require("./routes/paymentRoutes"));
const studentRoutes_1 = __importDefault(require("./routes/studentRoutes"));
const trainerRoutes_1 = __importDefault(require("./routes/trainerRoutes"));
const batchRoutes_1 = __importDefault(require("./routes/batchRoutes"));
const certificateRoutes_1 = __importDefault(require("./routes/certificateRoutes"));
const dashboardRoutes_1 = __importDefault(require("./routes/dashboardRoutes"));
const reportRoutes_1 = __importDefault(require("./routes/reportRoutes"));
const settingsRoutes_1 = __importDefault(require("./routes/settingsRoutes"));
const razorpayRoutes_1 = __importDefault(require("./routes/razorpayRoutes"));
function createApp() {
    storageService_1.storageService.init();
    const app = (0, express_1.default)();
    app.use((0, helmet_1.default)({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
    app.use((0, cors_1.default)({
        origin: [
            env_1.env.frontendUrl,
            'http://localhost:5173',
            'http://localhost:5174',
            'http://localhost:5175',
            'http://127.0.0.1:5173',
            'http://127.0.0.1:5174',
            'http://127.0.0.1:5175',
        ],
        credentials: true,
    }));
    app.use(express_1.default.json({ limit: '2mb' }));
    app.use(express_1.default.urlencoded({ extended: true }));
    const generalLimiter = (0, express_rate_limit_1.default)({
        windowMs: env_1.env.rateLimitWindowMs,
        max: env_1.env.rateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
    });
    const publicFormLimiter = (0, express_rate_limit_1.default)({
        windowMs: env_1.env.rateLimitWindowMs,
        max: env_1.env.publicFormRateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        message: { success: false, message: 'Too many submissions. Please try again later.' },
    });
    app.use('/api', generalLimiter);
    app.use('/api/public/leads', publicFormLimiter);
    // Serve uploaded images (branding, photos, payment screenshots)
    app.use('/storage/uploads', express_1.default.static(path_1.default.resolve(env_1.env.uploadDir)));
    app.get('/api/health', (_req, res) => {
        res.json({ success: true, service: 'senseapp-ims-backend', timestamp: new Date().toISOString() });
    });
    app.use('/api/auth', authRoutes_1.default);
    app.use('/api/public', publicRoutes_1.default);
    app.use('/api/courses', courseRoutes_1.default);
    app.use('/api/leads', leadRoutes_1.default);
    app.use('/api/registrations', registrationRoutes_1.default);
    app.use('/api/offer-letters', offerLetterRoutes_1.default);
    app.use('/api/payments', paymentRoutes_1.default);
    app.use('/api/students', studentRoutes_1.default);
    app.use('/api/trainers', trainerRoutes_1.default);
    app.use('/api/batches', batchRoutes_1.default);
    app.use('/api/certificates', certificateRoutes_1.default);
    app.use('/api/dashboard', dashboardRoutes_1.default);
    app.use('/api/reports', reportRoutes_1.default);
    app.use('/api/settings', settingsRoutes_1.default);
    app.use('/api', razorpayRoutes_1.default);
    app.use(errorHandler_1.errorHandler);
    return app;
}
//# sourceMappingURL=app.js.map