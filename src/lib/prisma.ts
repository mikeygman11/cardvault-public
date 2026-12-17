import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Never fall back to the live connection in a Vercel preview.
function previewOptions(): { datasourceUrl?: string } {
  if (process.env.VERCEL_ENV !== 'preview') return {};
  const datasourceUrl = process.env.CARDVAULT_DEV_DATABASE_URL;
  if (!datasourceUrl || process.env.DATABASE_URL || process.env.DIRECT_DATABASE_URL) {
    throw new Error('Preview needs the isolated development database only.');
  }
  return { datasourceUrl };
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    ...previewOptions(),
    log: ['query'],
  });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
