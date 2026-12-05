"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getSystemBranding = getSystemBranding;
exports.renderEmailLayout = renderEmailLayout;
exports.sendEmailWithLog = sendEmailWithLog;
const fs_1 = __importDefault(require("fs"));
const nodemailer_1 = __importDefault(require("nodemailer"));
const resend_1 = require("resend");
const client_1 = require("@prisma/client");
const env_1 = require("../config/env");
const prisma_1 = require("../config/prisma");
const storageService_1 = require("./storageService");
class ResendNotificationProvider {
    client;
    constructor(apiKey) {
        this.client = new resend_1.Resend(apiKey);
    }
    async sendEmail(params) {
        const { error } = await this.client.emails.send({
            from: params.from,
            to: params.to,
            subject: params.subject,
            html: params.html,
            attachments: params.attachments?.map((a) => ({
                filename: a.filename,
                content: a.content,
            })),
        });
        if (error) {
            throw new Error(error.message || 'Resend email failed');
        }
    }
}
class SmtpNotificationProvider {
    transporter;
    constructor() {
        this.transporter = nodemailer_1.default.createTransport({
            host: env_1.env.smtpHost || 'localhost',
            port: env_1.env.smtpPort,
            secure: env_1.env.smtpSecure,
            auth: env_1.env.smtpUser
                ? {
                    user: env_1.env.smtpUser,
                    pass: env_1.env.smtpPass,
                }
                : undefined,
        });
    }
    async sendEmail(params) {
        if (!env_1.env.smtpUser && env_1.env.nodeEnv !== 'production') {
            // In local dev without SMTP credentials configured, log cleanly instead of crashing
            console.info(`[EMAIL-DEV-PREVIEW] To: ${params.to} | Subject: ${params.subject}`);
            return;
        }
        await this.transporter.sendMail({
            from: params.from,
            to: params.to,
            subject: params.subject,
            html: params.html,
            attachments: params.attachments?.map((a) => ({
                filename: a.filename,
                content: a.content,
                contentType: a.contentType || 'application/pdf',
                ...(a.cid ? { cid: a.cid } : {}),
            })),
        });
    }
}
function getProvider(providerName) {
    if (providerName === 'RESEND' && env_1.env.resendApiKey) {
        return new ResendNotificationProvider(env_1.env.resendApiKey);
    }
    return new SmtpNotificationProvider();
}
async function getSystemBranding() {
    let settings = null;
    if (env_1.env.databaseUrl) {
        try {
            settings = await prisma_1.prisma.systemSetting.findUnique({ where: { id: 'default' } });
        }
        catch {
            settings = null;
        }
    }
    const logoPath = settings?.logoPath || '/storage/uploads/branding/senseapp-logo.png';
    const signaturePath = settings?.signaturePath || '/storage/uploads/branding/signature.png';
    return {
        companyName: settings?.companyName || 'Senseapp Technology Pvt. Ltd.',
        officialEmail: settings?.officialEmail || 'admin@senseapp.in',
        contactNumber: settings?.contactNumber || '8807282628',
        officeAddress: settings?.officeAddress || 'Chennai, Tamil Nadu, India',
        logoPath,
        logoUrl: logoPath ? `${env_1.env.backendUrl}${logoPath}` : null,
        signaturePath,
        authorizedSignatory: settings?.authorizedSignatory || 'B. Kumar',
        signatoryTitle: settings?.signatoryTitle || 'Associate General Manager',
        emailProvider: settings?.emailProvider || env_1.env.emailProvider,
    };
}
function renderEmailLayout(params) {
    const logoAbs = params.logoPath ? storageService_1.storageService.resolveAbsolutePath(params.logoPath) : '';
    const hasLocalLogo = Boolean(logoAbs && fs_1.default.existsSync(logoAbs));
    const imgSrc = hasLocalLogo ? 'cid:senseapp-logo' : params.logoUrl;
    const logoHtml = imgSrc
        ? `<img src="${imgSrc}" alt="${params.companyName}" style="max-height:34px;width:auto;display:block;" />`
        : `<div style="font-size:20px;font-weight:700;color:#1d4ed8;letter-spacing:-0.02em;">${params.companyName}</div>`;
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${params.title}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;box-shadow:0 4px 12px rgba(15,23,42,0.05);">
          <tr>
            <td style="height:4px;background-color:#2563eb;font-size:0;line-height:0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:28px 36px 22px;border-bottom:1px solid #f1f5f9;background-color:#ffffff;">
              ${logoHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:32px 36px;font-size:15px;line-height:1.7;color:#334155;">
              <h2 style="margin:0 0 18px;font-size:21px;font-weight:700;color:#0f172a;letter-spacing:-0.015em;">${params.title}</h2>
              ${params.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:22px 36px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.6;color:#64748b;">
              <div style="font-weight:600;color:#1e293b;margin-bottom:2px;">${params.companyName}</div>
              <div>${params.officeAddress}</div>
              <div style="margin-top:4px;">
                <a href="mailto:${params.officialEmail}" style="color:#2563eb;text-decoration:none;">${params.officialEmail}</a>
                &nbsp;•&nbsp;
                <span>${params.contactNumber}</span>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
async function sendEmailWithLog(payload) {
    if (payload.idempotencyKey) {
        const existing = await prisma_1.prisma.notificationLog.findUnique({
            where: { idempotencyKey: payload.idempotencyKey },
        });
        if (existing && existing.status === client_1.EmailDeliveryStatus.SENT) {
            return existing;
        }
    }
    const branding = await getSystemBranding();
    const fromAddress = `${branding.companyName} <${branding.officialEmail}>`;
    const log = await prisma_1.prisma.notificationLog.upsert({
        where: payload.idempotencyKey
            ? { idempotencyKey: payload.idempotencyKey }
            : { id: 'non-existent-id-fallback' },
        create: {
            channel: payload.channel || client_1.NotificationChannel.EMAIL,
            recipient: payload.to,
            subject: payload.subject,
            templateName: payload.templateName,
            referenceType: payload.referenceType,
            referenceId: payload.referenceId,
            idempotencyKey: payload.idempotencyKey,
            status: client_1.EmailDeliveryStatus.PENDING,
        },
        update: {
            retryCount: { increment: 1 },
            status: client_1.EmailDeliveryStatus.PENDING,
            errorMessage: null,
        },
    });
    try {
        const provider = getProvider(branding.emailProvider);
        const attachments = [...(payload.attachments || [])];
        if (payload.html.includes('cid:senseapp-logo') && branding.logoPath) {
            const logoAbs = storageService_1.storageService.resolveAbsolutePath(branding.logoPath);
            if (fs_1.default.existsSync(logoAbs)) {
                attachments.push({
                    filename: 'senseapp-logo.png',
                    content: fs_1.default.readFileSync(logoAbs),
                    contentType: 'image/png',
                    cid: 'senseapp-logo',
                });
            }
        }
        await provider.sendEmail({
            from: fromAddress,
            to: payload.to,
            subject: payload.subject,
            html: payload.html,
            attachments,
        });
        return await prisma_1.prisma.notificationLog.update({
            where: { id: log.id },
            data: {
                status: client_1.EmailDeliveryStatus.SENT,
                sentAt: new Date(),
                errorMessage: null,
            },
        });
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Unknown email error';
        return await prisma_1.prisma.notificationLog.update({
            where: { id: log.id },
            data: {
                status: client_1.EmailDeliveryStatus.FAILED,
                errorMessage: message,
            },
        });
    }
}
//# sourceMappingURL=emailService.js.map