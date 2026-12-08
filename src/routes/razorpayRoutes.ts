import { Router } from 'express';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import { z } from 'zod';
import { PaymentStatus } from '@prisma/client';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { confirmSeatAndSendOfferLetter } from '../services/enrollmentService';

const router = Router();

function getRazorpayClient() {
  if (!env.razorpayKeyId || !env.razorpayKeySecret) {
    return null;
  }
  return new Razorpay({
    key_id: env.razorpayKeyId,
    key_secret: env.razorpayKeySecret,
  });
}

const createOrderSchema = z.object({
  amount: z.number().int().min(100, 'Minimum amount is 100 paise'),
  currency: z.string().trim().min(3).max(10).default('INR'),
  receipt: z.string().trim().min(1).max(40).optional(),
  paymentToken: z.string().optional(),
  paymentId: z.string().optional(),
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
  } catch (err: unknown) {
    const rzpErr = err as { statusCode?: number; error?: { description?: string }; message?: string };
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

const verifyPaymentSchema = z.object({
  razorpay_order_id: z.string().min(1),
  razorpay_payment_id: z.string().min(1),
  razorpay_signature: z.string().min(1),
  paymentToken: z.string().optional(),
  paymentId: z.string().optional(),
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

    if (!env.razorpayKeySecret) {
      res.status(401).json({
        success: false,
        message: 'Razorpay secret is not configured on the server',
      });
      return;
    }

    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, paymentToken, paymentId } = parsed.data;

    const generatedSignature = crypto
      .createHmac('sha256', env.razorpayKeySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest('hex');

    const sigBuf = Buffer.from(razorpay_signature, 'utf8');
    const expectedBuf = Buffer.from(generatedSignature, 'utf8');
    const isValid = sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf);

    if (!isValid) {
      res.status(400).json({
        success: false,
        message: 'Invalid payment signature',
      });
      return;
    }

    // If linked to an existing Senseapp Payment record, mark it PAID in the database
    if (paymentToken || paymentId) {
      const existing = await prisma.payment.findFirst({
        where: paymentToken ? { paymentProofToken: paymentToken } : { id: paymentId },
      });

      if (existing && existing.status !== PaymentStatus.PAID) {
        await prisma.$transaction(async (tx) => {
          await tx.payment.update({
            where: { id: existing.id },
            data: {
              status: PaymentStatus.PAID,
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
              newStatus: PaymentStatus.PAID,
              note: `Verified via Razorpay Checkout (Order: ${razorpay_order_id}, Payment: ${razorpay_payment_id})`,
            },
          });
        });

        // Automatically confirm seat, generate Offer Letter PDF & email student
        await confirmSeatAndSendOfferLetter(existing.registrationId);
      }
    }

    res.json({
      success: true,
      message: 'Payment verified successfully',
      order_id: razorpay_order_id,
      payment_id: razorpay_payment_id,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
