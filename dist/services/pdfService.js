"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateOfferLetterPdf = generateOfferLetterPdf;
exports.generateCertificatePdf = generateCertificatePdf;
const pdfkit_1 = __importDefault(require("pdfkit"));
const fs_1 = __importDefault(require("fs"));
const storageService_1 = require("./storageService");
const emailService_1 = require("./emailService");
function formatDate(d) {
    if (!d)
        return 'To Be Announced';
    return d.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
    });
}
async function generateOfferLetterPdf(params) {
    const branding = await (0, emailService_1.getSystemBranding)();
    const letterheadPath = storageService_1.storageService.resolveAbsolutePath('/storage/uploads/branding/letterhead.jpg');
    const hasLetterhead = fs_1.default.existsSync(letterheadPath);
    const fmtSlash = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const issueDateStr = fmtSlash(new Date());
    const startDateObj = params.startDate || null;
    const endDateObj = startDateObj
        ? new Date(startDateObj.getTime() + params.durationDays * 24 * 60 * 60 * 1000)
        : null;
    const buffer = await new Promise((resolve, reject) => {
        const doc = new pdfkit_1.default({ size: 'A4', margin: 54 });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        const verdanaPath = 'C:\\Windows\\Fonts\\verdana.ttf';
        const verdanaBoldPath = 'C:\\Windows\\Fonts\\verdanab.ttf';
        const hasVerdana = fs_1.default.existsSync(verdanaPath) && fs_1.default.existsSync(verdanaBoldPath);
        if (hasVerdana) {
            doc.registerFont('BodyFont', verdanaPath);
            doc.registerFont('BodyFontBold', verdanaBoldPath);
        }
        const fontRegular = hasVerdana ? 'BodyFont' : 'Helvetica';
        const fontBold = hasVerdana ? 'BodyFontBold' : 'Helvetica-Bold';
        if (hasLetterhead) {
            doc.image(letterheadPath, 0, 0, { width: doc.page.width, height: doc.page.height });
        }
        else {
            doc.rect(0, 0, doc.page.width, 96).fill('#1e40af');
            doc.fillColor('#ffffff').fontSize(20).font(fontBold).text(branding.companyName, 54, 30);
            doc.fontSize(10).font(fontRegular).text(`${branding.officialEmail} | ${branding.contactNumber}`, 54, 58);
        }
        const contentWidth = doc.page.width - 108;
        // Title (Centered, Bold, Underlined)
        doc.fillColor('#000000').fontSize(13).font(fontBold).text('Internship Offer Letter', 54, 112, {
            align: 'center',
            width: contentWidth,
            underline: true,
        });
        // Date (Right-aligned without overlap)
        doc.fontSize(11).font(fontBold);
        const labelW = doc.widthOfString('Date: ');
        doc.font(fontRegular);
        const valW = doc.widthOfString(issueDateStr);
        const dateStartX = doc.page.width - 54 - labelW - valW;
        doc.font(fontBold).text('Date: ', dateStartX, 144, { lineBreak: false });
        doc.font(fontRegular).text(issueDateStr, dateStartX + labelW, 144);
        // Recipient Name & Address (Bold, matching Word template)
        doc.fillColor('#000000').font(fontBold).fontSize(11).text(params.studentName, 54, 174);
        if (params.studentAddress) {
            doc.font(fontBold).fontSize(10.5).text(params.studentAddress, 54, 192, {
                width: 300,
                lineGap: 2,
            });
        }
        // Salutation
        const salutationY = params.studentAddress ? Math.max(doc.y + 12, 232) : 206;
        doc.fillColor('#000000').font(fontBold).fontSize(11).text(`Dear ${params.studentName},`, 54, salutationY);
        // Opening paragraph
        const dateClause = startDateObj && endDateObj
            ? `Your internship will commence on ${fmtSlash(startDateObj)} and will end on ${fmtSlash(endDateObj)}.`
            : `Your ${params.durationDays}-day ${params.trainingMode.toLowerCase()} internship will commence on the scheduled batch start date.`;
        const cleanCompany = branding.companyName.replace(/\.+$/, '');
        doc.font(fontRegular).fontSize(11).fillColor('#000000').lineGap(3);
        doc.text(`We are pleased to offer you an internship in the ${params.courseName} at ${cleanCompany}. ${dateClause}`, 54, salutationY + 24, { width: contentWidth, align: 'justify' });
        // Terms & Conditions
        doc.moveDown(0.9);
        doc.font(fontRegular).fontSize(11).text('The terms and conditions of your internship with the company are as follows:', { width: contentWidth });
        const terms = [
            'Subject to your acceptance of the terms and conditions contained herein, your project and responsibilities during the internship will be determined by the supervisor assigned to you for the duration of the internship.',
            'Your working hours will be from 10:00 AM to 4:00 PM, Monday to Friday.',
            'You will be required to sign a confidentiality agreement with the company before commencing your internship.',
            `This internship cannot be construed as employment or an offer of employment with ${cleanCompany}.`,
        ];
        doc.font(fontRegular).fontSize(10.5).lineGap(2.5);
        terms.forEach((term, idx) => {
            doc.moveDown(0.45);
            doc.text(`${idx + 1}.  ${term}`, 74, doc.y, {
                width: contentWidth - 20,
                align: 'justify',
            });
        });
        // Closing paragraph
        doc.moveDown(0.9);
        const acceptByClause = startDateObj ? ` no later than ${fmtSlash(startDateObj)}` : '';
        doc.font(fontRegular).fontSize(11).lineGap(3).text(`Kindly acknowledge your acceptance of this offer by signing and returning the acceptance copy to ${branding.officialEmail}${acceptByClause}. We look forward to having you on our team! If you have any questions, please feel free to reach out to us.`, 54, doc.y, { width: contentWidth, align: 'justify' });
        // Sign-off + Signature Image
        doc.moveDown(1);
        doc.font(fontRegular).fontSize(11).text('Sincerely,', 54, doc.y);
        doc.moveDown(0.35);
        doc.font(fontBold).fontSize(11).text(`For ${branding.companyName.toUpperCase()},`, 54, doc.y);
        const sigAbsPath = branding.signaturePath ? storageService_1.storageService.resolveAbsolutePath(branding.signaturePath) : '';
        if (sigAbsPath && fs_1.default.existsSync(sigAbsPath)) {
            const sigY = doc.y + 4;
            doc.image(sigAbsPath, 54, sigY, { fit: [115, 40] });
            doc.y = sigY + 44;
        }
        else {
            doc.moveDown(1.8);
        }
        doc.font(fontBold).fontSize(11).text(branding.authorizedSignatory, 54, doc.y);
        doc.font(fontRegular).fontSize(10.5).text(branding.signatoryTitle, 54, doc.y);
        doc.end();
    });
    const saved = storageService_1.storageService.saveBuffer('pdf:offer-letters', `${params.offerCode}.pdf`, buffer);
    return { relativePath: saved.relativePath, buffer };
}
async function generateCertificatePdf(params) {
    const branding = await (0, emailService_1.getSystemBranding)();
    const buffer = await new Promise((resolve, reject) => {
        const doc = new pdfkit_1.default({ size: 'A4', layout: 'landscape', margin: 48 });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        const w = doc.page.width;
        const h = doc.page.height;
        // Outer border
        doc.rect(20, 20, w - 40, h - 40).lineWidth(3).strokeColor('#1e40af').stroke();
        doc.rect(28, 28, w - 56, h - 56).lineWidth(1).strokeColor('#93c5fd').stroke();
        // Company Header
        const certLogoPath = branding.logoPath ? storageService_1.storageService.resolveAbsolutePath(branding.logoPath) : '';
        if (certLogoPath && fs_1.default.existsSync(certLogoPath)) {
            doc.image(certLogoPath, w / 2 - 80, 44, { fit: [160, 32], align: 'center' });
            doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(11).text(branding.companyName.toUpperCase(), 48, 82, {
                align: 'center',
                width: w - 96,
            });
        }
        else {
            doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(18).text(branding.companyName.toUpperCase(), 48, 56, {
                align: 'center',
                width: w - 96,
            });
        }
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(30).text('CERTIFICATE OF COMPLETION', 48, 108, {
            align: 'center',
            width: w - 96,
        });
        doc.fillColor('#64748b').font('Helvetica').fontSize(13).text('This is to proudly certify that', 48, 168, {
            align: 'center',
            width: w - 96,
        });
        doc.fillColor('#1e3a8a').font('Helvetica-Bold').fontSize(26).text(params.studentName, 48, 202, {
            align: 'center',
            width: w - 96,
        });
        doc.moveTo(w / 2 - 160, 240).lineTo(w / 2 + 160, 240).lineWidth(1).strokeColor('#cbd5e1').stroke();
        doc.fillColor('#334155').font('Helvetica').fontSize(13).text(`has successfully completed the ${params.durationDays}-day online internship program in`, 48, 264, { align: 'center', width: w - 96 });
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(18).text(params.courseName, 48, 294, {
            align: 'center',
            width: w - 96,
        });
        doc.fillColor('#475569').font('Helvetica').fontSize(12).text(`Conducted from ${formatDate(params.startDate)} to ${formatDate(params.endDate)}.`, 48, 332, { align: 'center', width: w - 96 });
        // Footer Metadata & Signature
        doc.fillColor('#475569').font('Helvetica').fontSize(10).text(`Certificate ID: ${params.certificateCode}`, 72, h - 120);
        doc.text(`Issued On: ${formatDate(new Date())}`, 72, h - 102);
        const certSigPath = branding.signaturePath ? storageService_1.storageService.resolveAbsolutePath(branding.signaturePath) : '';
        if (certSigPath && fs_1.default.existsSync(certSigPath)) {
            doc.image(certSigPath, w - 250, h - 166, { fit: [120, 40] });
        }
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text(branding.authorizedSignatory, w - 310, h - 122, {
            width: 238,
            align: 'center',
        });
        doc.fillColor('#64748b').font('Helvetica').fontSize(10).text(branding.signatoryTitle, w - 310, h - 104, {
            width: 238,
            align: 'center',
        });
        doc.end();
    });
    const saved = storageService_1.storageService.saveBuffer('pdf:certificates', `${params.certificateCode}.pdf`, buffer);
    return { relativePath: saved.relativePath, buffer };
}
//# sourceMappingURL=pdfService.js.map