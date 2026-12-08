"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.env = void 0;
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
exports.env = {
    port: Number(process.env.PORT || 5000),
    nodeEnv: process.env.NODE_ENV || 'development',
    frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
    backendUrl: process.env.BACKEND_URL || 'http://localhost:5000',
    databaseUrl: process.env.DATABASE_URL || '',
    jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-in-production',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    emailProvider: (process.env.EMAIL_PROVIDER || 'SMTP').toUpperCase(),
    emailFrom: process.env.EMAIL_FROM || 'Senseapp Technology <admin@senseapp.in>',
    resendApiKey: process.env.RESEND_API_KEY || '',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT || 587),
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    storageDriver: process.env.STORAGE_DRIVER || 'local',
    uploadDir: process.env.UPLOAD_DIR || './storage/uploads',
    pdfDir: process.env.PDF_DIR || './storage/pdfs',
    maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 5),
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 900000),
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX || 300),
    publicFormRateLimitMax: Number(process.env.PUBLIC_FORM_RATE_LIMIT_MAX || 30),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID || '',
    razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET || '',
};
//# sourceMappingURL=env.js.map