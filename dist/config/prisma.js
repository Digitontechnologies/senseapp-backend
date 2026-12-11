"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.prisma = void 0;
const client_1 = require("@prisma/client");
const globalForPrisma = globalThis;
exports.prisma = globalForPrisma.prisma ??
    new client_1.PrismaClient({
        log: [
            { level: 'error', emit: 'event' },
            ...(process.env.NODE_ENV === 'development' ? [{ level: 'warn', emit: 'stdout' }] : []),
        ],
    });
// Log real database errors while ignoring harmless Neon serverless idle-close notices
if (!globalForPrisma.prisma) {
    exports.prisma.$on('error', (e) => {
        if (e?.message && e.message.includes('kind: Closed'))
            return;
        console.error('prisma:error', e);
    });
}
if (process.env.NODE_ENV !== 'test' && !globalForPrisma.prismaKeepAlive) {
    const interval = setInterval(() => {
        exports.prisma.$queryRaw `SELECT 1`.catch(() => { });
    }, 4 * 60 * 1000);
    interval.unref();
    globalForPrisma.prismaKeepAlive = interval;
}
if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = exports.prisma;
}
//# sourceMappingURL=prisma.js.map