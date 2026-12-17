import { prisma } from '@/lib/prisma';
import { ledgerRoute } from '@/lib/ledger/api';
import { GRADERS, sameCert, verifyUrl, type Grader, type SlabInfo } from '@/lib/ledger/slab';
import { LedgerError } from '@/services/ledgerService';
import { lookupPSACert } from '@/services/psa';

/**
 * GET ?company=PSA&cert=84512345 — a scanned slab: the cards in your
 * inventory with that cert (any status), and for PSA the official cert record.
 */
export const GET = ledgerRoute(async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const company = (sp.get('company') ?? 'PSA').toUpperCase() as Grader;
  const cert = (sp.get('cert') ?? '').replace(/\D/g, '');
  if (!GRADERS.includes(company)) throw new LedgerError('company must be PSA, BGS, SGC or CGC');
  if (cert.length < 5) throw new LedgerError('Enter the cert number (at least 5 digits)');

  const core = cert.replace(/^0+/, '');
  const candidates = await prisma.inventoryCard.findMany({
    where: { userId: ctx.userId, gradedCert: { contains: core } },
    include: { disposal: true, show: { select: { id: true, name: true } } },
    orderBy: { id: 'desc' },
    take: 50,
  });
  const matches = candidates.filter((c) => sameCert(c.gradedCert, cert));

  let official: { ok: true; info: SlabInfo } | { ok: false; reason: string; message: string } | null = null;
  if (company === 'PSA') {
    const r = await lookupPSACert(cert);
    official = r.ok
      ? {
          ok: true,
          info: {
            company: 'PSA', cert: r.cert.certNumber, year: r.cert.year || null, set: r.cert.brand || null, subject: r.cert.subject || null,
            cardNumber: r.cert.cardNumber || null, variety: r.cert.variety || null, grade: r.cert.gradeNum || null,
            gradeLabel: r.cert.gradeLabel || null, population: r.cert.popTotal,
          },
        }
      : { ok: false, reason: r.reason, message: r.message };
  }

  return { company, cert, verifyUrl: verifyUrl(company, cert), matches, official };
});
