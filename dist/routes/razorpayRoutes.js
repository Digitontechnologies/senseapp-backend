"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const crypto_1 = __importDefault(require("crypto"));
const razorpay_1 = __importDefault(require("razorpay"));
const zod_1 = require("zod");
const client_1 = require("@prisma/client");
const env_1 = require("../config/env");
const prisma_1 = require("../config/prisma");
const enrollmentService_1 = require("../services/enrollmentService");
const router = (0, express_1.Router)();
function getRazorpayClient() {
    if (!env_1.env.razorpayKeyId || !env_1.env.razorpayKeySecret) {
        return null;
    }
    return new razorpay_1.default({
        key_id: env_1.env.razorpayKeyId,
        key_secret: env_1.env.razorpayKeySecret,
    });
}
const createOrderSchema = zod_1.z.object({
    amount: zod_1.z.number().int().min(100, 'Minimum amount is 100 paise'),
    currency: zod_1.z.string().trim().min(3).max(10).default('INR'),
    receipt: zod_1.z.string().trim().min(1).max(40).optional(),
    paymentToken: zod_1.z.string().optional(),
    paymentId: zod_1.z.string().optional(),
});
// POST /api/create-order
router.post('/create-order', async (req, res) => {
    try {
        const parsed = createOrderSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({
                success: false,
                message: parsed.error.issues[0]?.message || 'Invalid order request (minimum amount is 100 paise)',
            });
            return;
        }
        const client = getRazorpayClient();
        if (!client) {
            res.status(401).json({
                success: false,
                message: 'Razorpay credentials are not configured on the server',
            });
            return;
        }
        const { amount, currency, receipt } = parsed.data;
        const order = await client.orders.create({
            amount,
            currency: currency.toUpperCase(),
            receipt: receipt || `rcpt_${Date.now()}`,
        });
        res.json({
            success: true,
            order_id: order.id,
            amount: order.amount,
            currency: order.currency,
        });
    }
    catch (err) {
        const rzpErr = err;
        if (rzpErr?.statusCode === 401) {
            res.status(401).json({
                success: false,
                message: rzpErr.error?.description || 'Razorpay authentication failed',
            });
            return;
        }
        res.status(500).json({
            success: false,
            message: rzpErr?.error?.description || rzpErr?.message || 'Failed to create Razorpay order',
        });
    }
});
const verifyPaymentSchema = zod_1.z.object({
    razorpay_order_id: zod_1.z.string().min(1),
    razorpay_payment_id: zod_1.z.string().min(1),
    razorpay_signature: zod_1.z.string().min(1),
    paymentToken: zod_1.z.string().optional(),
    paymentId: zod_1.z.string().optional(),
});
// POST /api/verify-payment
router.post('/verify-payment', async (req, res, next) => {
    try {
        const parsed = verifyPaymentSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({
                success: false,
                message: 'Missing required payment verification fields',
            });
            return;
        }
        if (!env_1.env.razorpayKeySecret) {
            res.status(401).json({
                success: false,
                message: 'Razorpay secret is not configured on the server',
            });
            return;
        }
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature, paymentToken, paymentId } = parsed.data;
        const generatedSignature = crypto_1.default
            .createHmac('sha256', env_1.env.razorpayKeySecret)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest('hex');
        const sigBuf = Buffer.from(razorpay_signature, 'utf8');
        const expectedBuf = Buffer.from(generatedSignature, 'utf8');
        const isValid = sigBuf.length === expectedBuf.length && crypto_1.default.timingSafeEqual(sigBuf, expectedBuf);
        if (!isValid) {
            res.status(400).json({
                success: false,
                message: 'Invalid payment signature',
            });
            return;
        }
        // If linked to an existing Senseapp Payment record, mark it PAID in the database
        if (paymentToken || paymentId) {
            const existing = await prisma_1.prisma.payment.findFirst({
                where: paymentToken ? { paymentProofToken: paymentToken } : { id: paymentId },
            });
            if (existing && existing.status !== client_1.PaymentStatus.PAID) {
                await prisma_1.prisma.$transaction(async (tx) => {
                    await tx.payment.update({
                        where: { id: existing.id },
                        data: {
                            status: client_1.PaymentStatus.PAID,
                            transactionRef: razorpay_payment_id,
                            paymentDate: new Date(),
                            verificationDate: new Date(),
                            rejectionReason: null,
                        },
                    });
                    await tx.paymentHistory.create({
                        data: {
                            paymentId: existing.id,
                            previousStatus: existing.status,
                            newStatus: client_1.PaymentStatus.PAID,
                            note: `Verified via Razorpay Checkout (Order: ${razorpay_order_id}, Payment: ${razorpay_payment_id})`,
                        },
                    });
                });
                // Automatically confirm seat, generate Offer Letter PDF & email student
                await (0, enrollmentService_1.confirmSeatAndSendOfferLetter)(existing.registrationId);
            }
        }
        res.json({
            success: true,
            message: 'Payment verified successfully',
            order_id: razorpay_order_id,
            payment_id: razorpay_payment_id,
        });
    }
    catch (err) {
        next(err);
    }
});
exports.default = router;
//# sourceMappingURL=razorpayRoutes.js.map