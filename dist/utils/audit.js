"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordAuditLog = recordAuditLog;
const prisma_1 = require("../config/prisma");
async function recordAuditLog(params) {
    try {
        await prisma_1.prisma.auditLog.create({
            data: {
                userId: params.userId ?? null,
                action: params.action,
                entityType: params.entityType,
                entityId: params.entityId ?? null,
                details: params.details ? params.details : undefined,
                ipAddress: params.ipAddress ?? null,
            },
        });
    }
    catch (err) {
        console.error('Failed to write audit log:', err);
    }
}
//# sourceMappingURL=audit.js.map