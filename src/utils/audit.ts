import { prisma } from '../config/prisma';

export async function recordAuditLog(params: {
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        userId: params.userId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId ?? null,
        details: params.details ? (params.details as object) : undefined,
        ipAddress: params.ipAddress ?? null,
      },
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}
