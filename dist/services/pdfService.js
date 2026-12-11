"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateOfferLetterPdf = generateOfferLetterPdf;
exports.generateCertificatePdf = generateCertificatePdf;
const pdfkit_1 = __importDefault(require("pdfkit"));
const fs_1 = __importDefault(require("fs"));
const canvas_1 = require("@napi-rs/canvas");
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
    const startDateObj = params.startDate || new Date();
    const endDateObj = new Date(startDateObj.getTime() + params.durationDays * 24 * 60 * 60 * 1000);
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
        const dateStartX = doc.page.width - 54 - labelW - valW - 2;
        doc.font(fontBold).text('Date: ', dateStartX, 144, { lineBreak: false });
        doc.font(fontRegular).text(issueDateStr, dateStartX + labelW, 144, { lineBreak: false });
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
        const dateClause = `Your ${params.durationDays}-day ${params.trainingMode.toLowerCase()} internship will commence on ${fmtSlash(startDateObj)} and will end on ${fmtSlash(endDateObj)}.`;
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
function drawRichParagraph(ctx, tokens, options) {
    const { x, y, maxWidth, lineHeight, fontSize, fontRegular, fontBold, firstLineIndent = 0, justify = true, } = options;
    // Split tokens into individual words preserving bold flag
    const words = [];
    for (const tok of tokens) {
        const parts = tok.text.split(/\s+/).filter(Boolean);
        for (const part of parts) {
            words.push({ text: part, bold: tok.bold });
        }
    }
    const measureWord = (w) => {
        ctx.font = `${w.bold ? 'bold ' : ''}${fontSize}px "${w.bold ? fontBold : fontRegular}"`;
        return ctx.measureText(w.text).width;
    };
    ctx.font = `${fontSize}px "${fontRegular}"`;
    const spaceWidth = ctx.measureText(' ').width;
    const lines = [];
    let currentLine = [];
    let currentIndent = firstLineIndent;
    let currentWidth = currentIndent;
    for (const word of words) {
        const wWidth = measureWord(word);
        const needed = currentLine.length === 0 ? wWidth : spaceWidth + wWidth;
        if (currentLine.length > 0 && currentWidth + needed > maxWidth) {
            lines.push({ words: currentLine, indent: currentIndent });
            currentLine = [{ word, width: wWidth }];
            currentIndent = 0;
            currentWidth = wWidth;
        }
        else {
            currentLine.push({ word, width: wWidth });
            currentWidth += needed;
        }
    }
    if (currentLine.length > 0) {
        lines.push({ words: currentLine, indent: currentIndent });
    }
    let cursorY = y;
    lines.forEach((line, lineIdx) => {
        const isLastLine = lineIdx === lines.length - 1;
        const totalWordsWidth = line.words.reduce((sum, item) => sum + item.width, 0);
        const gaps = line.words.length - 1;
        const availableWidth = maxWidth - line.indent;
        let gapWidth = spaceWidth;
        if (justify && !isLastLine && gaps > 0) {
            const idealGap = (availableWidth - totalWordsWidth) / gaps;
            // Cap justification stretch at 2.1x normal space to prevent awkward gaps
            gapWidth = idealGap <= spaceWidth * 2.1 ? Math.max(spaceWidth, idealGap) : spaceWidth;
        }
        let cursorX = x + line.indent;
        for (const item of line.words) {
            ctx.font = `${item.word.bold ? 'bold ' : ''}${fontSize}px "${item.word.bold ? fontBold : fontRegular}"`;
            ctx.fillText(item.word.text, cursorX, cursorY);
            cursorX += item.width + gapWidth;
        }
        cursorY += lineHeight;
    });
    return cursorY;
}
async function generateCertificatePdf(params) {
    const branding = await (0, emailService_1.getSystemBranding)();
    const letterheadPath = storageService_1.storageService.resolveAbsolutePath('/storage/uploads/branding/letterhead.jpg');
    const hasLetterhead = fs_1.default.existsSync(letterheadPath);
    const fmtSlash = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const issueDateStr = fmtSlash(new Date());
    const cleanCompany = branding.companyName.replace(/\.+$/, '').toUpperCase();
    const formattedStudentName = params.studentName
        .trim()
        .split(/\s+/)
        .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
        .join(' ');
    // Register Verdana TTF fonts on Canvas for crisp corporate rendering
    const verdanaPath = 'C:\\Windows\\Fonts\\verdana.ttf';
    const verdanaBoldPath = 'C:\\Windows\\Fonts\\verdanab.ttf';
    const hasVerdana = fs_1.default.existsSync(verdanaPath) && fs_1.default.existsSync(verdanaBoldPath);
    if (hasVerdana) {
        if (!canvas_1.GlobalFonts.has('VerdanaCert'))
            canvas_1.GlobalFonts.registerFromPath(verdanaPath, 'VerdanaCert');
        if (!canvas_1.GlobalFonts.has('VerdanaCertBold'))
            canvas_1.GlobalFonts.registerFromPath(verdanaBoldPath, 'VerdanaCertBold');
    }
    const fontRegular = hasVerdana ? 'VerdanaCert' : 'sans-serif';
    const fontBold = hasVerdana ? 'VerdanaCertBold' : 'sans-serif';
    // Render certificate at high-res A4 (200 DPI: 1654 x 2339) as a flat image so text cannot be copied/edited
    const W = 1654;
    const H = 2339;
    const marginX = 150;
    const contentWidth = W - marginX * 2;
    const canvas = (0, canvas_1.createCanvas)(W, H);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (hasLetterhead) {
        const letterheadImg = await (0, canvas_1.loadImage)(letterheadPath);
        ctx.drawImage(letterheadImg, 0, 0, W, H);
    }
    else {
        ctx.fillStyle = '#1e40af';
        ctx.fillRect(0, 0, W, 240);
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold 48px "${fontBold}"`;
        ctx.fillText(cleanCompany, marginX, 115);
        ctx.font = `24px "${fontRegular}"`;
        ctx.fillText(`${branding.officialEmail} | ${branding.contactNumber}`, marginX, 170);
    }
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0f172a';
    // Date (Right-aligned on a single line)
    const dateFontSize = 30;
    ctx.font = `${dateFontSize}px "${fontRegular}"`;
    const valW = ctx.measureText(issueDateStr).width;
    ctx.font = `bold ${dateFontSize}px "${fontBold}"`;
    const labelW = ctx.measureText('Date: ').width;
    const dateStartX = W - marginX - labelW - valW;
    ctx.fillText('Date: ', dateStartX, 328);
    ctx.font = `${dateFontSize}px "${fontRegular}"`;
    ctx.fillText(issueDateStr, dateStartX + labelW, 328);
    // Subject (Centered, Bold, Underlined)
    const subjectText = 'SUB: INTERNSHIP COMPLETION CERTIFICATE';
    ctx.font = `bold 33px "${fontBold}"`;
    const subjW = ctx.measureText(subjectText).width;
    const subjX = (W - subjW) / 2;
    const subjY = 442;
    ctx.fillStyle = '#000000';
    ctx.fillText(subjectText, subjX, subjY);
    ctx.fillRect(subjX, subjY + 40, subjW, 2.5);
    // Body Paragraph 1 (Justified with capped word-spacing for clean even edges)
    ctx.fillStyle = '#111827';
    const afterPara1Y = drawRichParagraph(ctx, [
        { text: 'This is to certify that', bold: false },
        { text: formattedStudentName, bold: true },
        { text: `has successfully completed ${params.courseName} program at`, bold: false },
        { text: `${cleanCompany},`, bold: true },
        { text: 'Chennai from', bold: false },
        { text: formatDate(params.startDate), bold: true },
        { text: 'to', bold: false },
        { text: `${formatDate(params.endDate)}.`, bold: true },
        {
            text: 'We found them extremely inquisitive and hardworking and also willing to put their best effort and get into the depth of the subject to understand it better.',
            bold: false,
        },
    ], {
        x: marginX,
        y: 572,
        maxWidth: contentWidth,
        lineHeight: 50,
        fontSize: 29,
        fontRegular,
        fontBold,
        firstLineIndent: 88,
        justify: true,
    });
    // Body Paragraph 2
    const afterPara2Y = drawRichParagraph(ctx, [
        {
            text: 'Their association with us was very fruitful and we wish them all the best in their future endeavors.',
            bold: false,
        },
    ], {
        x: marginX,
        y: afterPara1Y + 28,
        maxWidth: contentWidth,
        lineHeight: 50,
        fontSize: 29,
        fontRegular,
        fontBold,
        firstLineIndent: 0,
        justify: true,
    });
    // Sign-off + Signature Image
    let sigSectionY = afterPara2Y + 64;
    ctx.fillStyle = '#111827';
    ctx.font = `29px "${fontRegular}"`;
    ctx.fillText('Sincerely,', marginX, sigSectionY);
    sigSectionY += 56;
    ctx.font = `bold 29px "${fontBold}"`;
    ctx.fillText(`For ${cleanCompany},`, marginX, sigSectionY);
    const sigAbsPath = branding.signaturePath ? storageService_1.storageService.resolveAbsolutePath(branding.signaturePath) : '';
    if (sigAbsPath && fs_1.default.existsSync(sigAbsPath)) {
        const sigImg = await (0, canvas_1.loadImage)(sigAbsPath);
        const maxW = 340;
        const maxH = 135;
        const scale = Math.min(maxW / sigImg.width, maxH / sigImg.height);
        const drawW = sigImg.width * scale;
        const drawH = sigImg.height * scale;
        ctx.drawImage(sigImg, marginX, sigSectionY + 48, drawW, drawH);
        sigSectionY += 48 + drawH + 16;
    }
    else {
        sigSectionY += 120;
    }
    ctx.fillStyle = '#0f172a';
    ctx.font = `bold 29px "${fontBold}"`;
    ctx.fillText(branding.authorizedSignatory, marginX, sigSectionY);
    ctx.font = `bold 27px "${fontBold}"`;
    ctx.fillText(branding.signatoryTitle, marginX, sigSectionY + 42);
    // Subtle Certificate ID above footer divider
    ctx.fillStyle = '#64748b';
    ctx.font = `22px "${fontRegular}"`;
    const certIdText = `Certificate ID: ${params.certificateCode}`;
    const certIdW = ctx.measureText(certIdText).width;
    ctx.fillText(certIdText, W - marginX - certIdW, H - 255);
    const pngBuffer = canvas.toBuffer('image/png');
    // Wrap the flattened image inside an owner-locked PDF (no selectable/editable text)
    const buffer = await new Promise((resolve, reject) => {
        const ownerPassword = process.env.CERTIFICATE_OWNER_PASSWORD || process.env.JWT_SECRET || 'SenseappCertLock#2026';
        const doc = new pdfkit_1.default({
            size: 'A4',
            margin: 0,
            ownerPassword,
            permissions: {
                printing: 'highResolution',
                modifying: false,
                copying: false,
                annotating: false,
                fillingForms: false,
                contentAccessibility: false,
                documentAssembly: false,
            },
        });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        doc.image(pngBuffer, 0, 0, { width: doc.page.width, height: doc.page.height });
        doc.end();
    });
    const saved = storageService_1.storageService.saveBuffer('pdf:certificates', `${params.certificateCode}.pdf`, buffer);
    return { relativePath: saved.relativePath, buffer };
}
//# sourceMappingURL=pdfService.js.map