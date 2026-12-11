import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  prismaKeepAlive?: NodeJS.Timeout;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: [
      { level: 'error', emit: 'event' },
      ...(process.env.NODE_ENV === 'development' ? [{ level: 'warn' as const, emit: 'stdout' as const }] : []),
    ],
  });

// Log real database errors while ignoring harmless Neon serverless idle-close notices
if (!globalForPrisma.prisma) {
  (prisma as unknown as { $on: (event: string, cb: (e: { message?: string }) => void) => void }).$on(
    'error',
    (e) => {
      if (e?.message && e.message.includes('kind: Closed')) return;
      console.error('prisma:error', e);
    }
  );
}

if (process.env.NODE_ENV !== 'test' && !globalForPrisma.prismaKeepAlive) {
  const interval = setInterval(() => {
    prisma.$queryRaw`SELECT 1`.catch(() => {});
  }, 4 * 60 * 1000);
  interval.unref();
  globalForPrisma.prismaKeepAlive = interval;
}

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}
