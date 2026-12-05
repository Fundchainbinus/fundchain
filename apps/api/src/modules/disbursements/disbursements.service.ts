import { Injectable } from '@nestjs/common';
import {
  DISBURSEMENT_TRANCHE_PERCENTS,
  LIMITS,
  nextTranche,
  type CampaignStatus,
  type DisbursementStatus,
  type NextTranche,
} from '@fundchain/shared';
import { AppError } from '../../common/app-error';
import type { CurrentUserPayload } from '../../common/auth';
import { Db, PrismaService } from '../../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DISBURSABLE_STATUSES } from '../campaigns/campaign-status';
import { createSignedQuery } from '../../common/signed-link';
import { StorageService } from '../storage/storage.service';

/** Dana yang sudah dikunci oleh pengajuan aktif/selesai. */
export const COMMITTED: DisbursementStatus[] = ['REQUESTED', 'APPROVED', 'PAID'];

/**
 * Kunci baris campaign sampai transaksi selesai. Dipakai oleh semua operasi yang membaca saldo
 * lalu mengubahnya (pengajuan pencairan, refund) supaya tidak saling balapan di READ COMMITTED.
 */
export async function lockCampaign(tx: Db, campaignId: string) {
  await tx.$queryRaw`SELECT id FROM campaigns WHERE id = ${campaignId} FOR UPDATE`;
}

/** Milestone yang masih berjalan: diajukan atau disetujui tapi belum dibayar. */
export const OPEN: DisbursementStatus[] = ['REQUESTED', 'APPROVED'];

/**
 * Pencairan bertahap (BFD-97): milestone berikutnya baru boleh diajukan setelah
 * milestone sebelumnya selesai (PAID) atau ditolak.
 */
export function assertNoOpenMilestone(openCount: number) {
  if (openCount > 0) {
    throw new AppError(
      'DISBURSEMENT_IN_PROGRESS',
      'Masih ada pencairan yang diproses. Ajukan milestone berikutnya setelah pencairan sebelumnya dibayar atau ditolak.',
    );
  }
}

/** BUG-012 / #30: batas baris pencairan per campaign (maks. 5 tahap aktif + riwayat penolakan). */
export const DISBURSEMENT_LIST_MAX = 100;

type MilestoneRow = {
  id: string;
  description: string;
  amount: number;
  status: string;
  requestedAt: Date;
  approvedAt: Date | null;
  paidAt: Date | null;
};

/** Ringkasan milestone pencairan: urut waktu pengajuan, pengajuan yang ditolak/dibatalkan tidak dihitung sebagai tahap. */
export function buildMilestones(rows: MilestoneRow[]) {
  const steps = rows
    .filter((d) => d.status !== 'REJECTED' && d.status !== 'CANCELLED')
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime())
    .map((d, i) => ({ step: i + 1, percent: DISBURSEMENT_TRANCHE_PERCENTS[i] ?? 100, ...d }));
  const completed = steps.filter((s) => s.status === 'PAID').length;
  const current = steps.find((s) => (OPEN as string[]).includes(s.status)) ?? null;
  return {
    steps,
    completed,
    total: steps.length,
    maxSteps: DISBURSEMENT_TRANCHE_PERCENTS.length,
    current,
    canRequestNext: current === null && steps.length < DISBURSEMENT_TRANCHE_PERCENTS.length,
  };
}

/**
 * Pencairan 20/40/60/80/100%: nominal tiap tahap dihitung backend dari dana terkumpul,
 * bukan dari input pembuat campaign.
 */
export function assertTranche(t: NextTranche | null): NextTranche {
  if (!t) {
    throw new AppError(
      'DISBURSEMENT_TRANCHES_EXHAUSTED',
      `Kelima tahap pencairan (${DISBURSEMENT_TRANCHE_PERCENTS.join('/')}%) sudah diajukan.`,
    );
  }
  if (t.amount <= 0) {
    throw new AppError(
      'DISBURSEMENT_TRANCHE_EMPTY',
      `Belum ada dana untuk tahap ${t.step} (${t.percent}% dana terkumpul sudah dicairkan atau diajukan).`,
    );
  }
  return t;
}

export function assertDisbursable(status: string) {
  if (status === 'FROZEN') {
    throw new AppError('CAMPAIGN_FROZEN', 'Campaign dibekukan karena masalah integritas — pencairan terkunci.');
  }
  if (!DISBURSABLE_STATUSES.includes(status as CampaignStatus)) {
    throw new AppError('DISBURSEMENT_NOT_ELIGIBLE', 'Campaign belum memenuhi syarat pencairan.');
  }
}

@Injectable()
export class DisbursementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async available(db: Db, campaignId: string, currentAmount: number) {
    const agg = await db.disbursement.aggregate({
      where: { campaignId, status: { in: COMMITTED } },
      _sum: { amount: true },
    });
    return currentAmount - (agg._sum.amount ?? 0);
  }

  /** Tahap berikutnya dari pengajuan yang tidak ditolak (REQUESTED/APPROVED/PAID). */
  async tranche(db: Db, campaignId: string, raised: number) {
    const agg = await db.disbursement.aggregate({
      where: { campaignId, status: { in: COMMITTED } },
      _sum: { amount: true },
      _count: true,
    });
    return nextTranche(raised, agg._count ?? 0, agg._sum.amount ?? 0);
  }

  openCount(db: Db, campaignId: string) {
    return db.disbursement.count({ where: { campaignId, status: { in: OPEN } } });
  }

  /** Ringkasan milestone publik untuk satu campaign (BFD-97). */
  async milestones(campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true } });
    if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.');
    // BUG-012 / #30 & BFD-125: pengajuan ditolak/dibatalkan tidak dihitung sebagai tahap → tidak perlu dimuat; tetap dibatasi.
    const rows = await this.prisma.disbursement.findMany({
      where: { campaignId, status: { notIn: ['REJECTED', 'CANCELLED'] } },
      select: { id: true, description: true, amount: true, status: true, requestedAt: true, approvedAt: true, paidAt: true },
      orderBy: { requestedAt: 'asc' },
      take: DISBURSEMENT_LIST_MAX,
    });
    return buildMilestones(rows);
  }

  async create(
    campaignId: string,
    input: { amount?: number; description: string; fileId?: string },
    file: Express.Multer.File | undefined,
    user: CurrentUserPayload,
    ip: string | null,
  ) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.');
    if (campaign.creatorId !== user.id) {
      throw new AppError('CAMPAIGN_NOT_OWNED', 'Hanya pembuat campaign yang dapat mengajukan pencairan.');
    }
    assertDisbursable(campaign.status);
    if (!file && !input.fileId) throw new AppError('DISBURSEMENT_PROOF_REQUIRED', 'Bukti milestone / rencana penggunaan dana wajib diunggah.');
    if (!input.description || input.description.trim().length < LIMITS.REASON_MIN) {
      throw new AppError('VALIDATION_ERROR', `Deskripsi minimal ${LIMITS.REASON_MIN} karakter.`);
    }
    assertNoOpenMilestone(await this.openCount(this.prisma, campaignId));
    assertTranche(await this.tranche(this.prisma, campaignId, campaign.currentAmount));

    const proof = input.fileId
      ? await this.storage.confirmDirect(input.fileId, user.id, 'disbursement-proof')
      : await this.storage.save(file, `disbursements/${campaignId}`, ['pdf', 'png', 'jpg']);
    return this.prisma.$transaction(async (tx) => {
      // Cek ulang di dalam transaksi supaya dua pengajuan bersamaan tidak melebihi saldo.
      await lockCampaign(tx, campaignId);
      const fresh = await tx.campaign.findUniqueOrThrow({ where: { id: campaignId } });
      assertDisbursable(fresh.status);
      assertNoOpenMilestone(await this.openCount(tx, campaignId));
      const t = assertTranche(await this.tranche(tx, campaignId, fresh.currentAmount));
      // Pengaman: tahap tidak pernah melebihi saldo yang belum dikunci.
      if (t.amount > (await this.available(tx, campaignId, fresh.currentAmount))) {
        throw new AppError('DISBURSEMENT_AMOUNT_EXCEEDS', 'Nominal melebihi sisa dana yang dapat dicairkan.');
      }
      const created = await tx.disbursement.create({
        data: {
          campaignId,
          requesterId: user.id,
          amount: t.amount,
          description: input.description.trim(),
          proofKey: proof.key,
          proofName: proof.originalName,
          proofType: proof.fileType,
        },
      });
      await this.audit.log(
        {
          actorId: user.id,
          action: 'DISBURSEMENT_REQUESTED',
          entityType: 'Campaign',
          entityId: campaignId,
          metadata: { disbursementId: created.id, amount: created.amount, step: t.step, percent: t.percent },
          ipAddress: ip,
        },
        tx,
      );
      return created;
    });
  }

  async listForCampaign(campaignId: string, viewer?: CurrentUserPayload) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND', 'Campaign tidak ditemukan.');
    const privileged = viewer?.role === 'ADMIN' || viewer?.id === campaign.creatorId;
    const rows = await this.prisma.disbursement.findMany({
      where: { campaignId },
      select: {
        id: true,
        amount: true,
        description: true,
        status: true,
        rejectionReason: true,
        requestedAt: true,
        approvedAt: true,
        paidAt: true,
        proofName: true,
        proofType: true,
        admin: { select: { name: true } },
      },
      orderBy: { requestedAt: 'desc' },
      take: DISBURSEMENT_LIST_MAX, // BUG-012 / #30
    });
    // Publik melihat ringkasan (transparansi); bukti hanya untuk pemilik/admin.
    return rows.map((d) => ({
      id: d.id,
      amount: d.amount,
      description: d.description,
      status: d.status,
      rejectionReason: d.rejectionReason,
      requestedAt: d.requestedAt,
      approvedAt: d.approvedAt,
      paidAt: d.paidAt,
      reviewedBy: d.admin?.name ?? null,
      ...(privileged ? { proofName: d.proofName, proofType: d.proofType } : {}),
    }));
  }

  async listAdmin(status?: string) {
    return this.prisma.disbursement.findMany({
      where: { status: status || undefined },
      include: {
        campaign: { select: { id: true, title: true, status: true, currentAmount: true } },
        requester: { select: { id: true, name: true } },
        admin: { select: { name: true } },
      },
      orderBy: { requestedAt: 'desc' },
      take: 200,
    });
  }

  private async proofFor(id: string, viewer: CurrentUserPayload) {
    const d = await this.prisma.disbursement.findUnique({ where: { id } });
    if (!d) throw new AppError('DISBURSEMENT_NOT_FOUND', 'Pengajuan tidak ditemukan.');
    if (viewer.role !== 'ADMIN' && viewer.id !== d.requesterId) {
      throw new AppError('AUTH_FORBIDDEN', 'Anda tidak memiliki akses ke bukti ini.');
    }
    return d;
  }

  async openProof(id: string, viewer: CurrentUserPayload) {
    const d = await this.proofFor(id, viewer);
    return { d, stream: await this.storage.open(d.proofKey) };
  }

  /** Link bukti (BFD-42): Supabase → signed URL langsung; Postgres → /files/:fileId bertanda tangan. */
  async proofLink(id: string, viewer: CurrentUserPayload) {
    const d = await this.proofFor(id, viewer);
    const row = await this.storage.findByKey(d.proofKey);
    const direct = await this.storage.signedDownloadUrl(row);
    return { url: direct ?? `/api/v1/files/${row.id}?${createSignedQuery(`file:${row.id}`)}` };
  }

  async decide(
    id: string,
    action: 'APPROVE' | 'REJECT' | 'MARK_PAID' | 'CANCEL',
    admin: CurrentUserPayload,
    reason: string | null,
    ip: string | null,
  ) {
    const from: DisbursementStatus = action === 'MARK_PAID' || action === 'CANCEL' ? 'APPROVED' : 'REQUESTED';
    const to: DisbursementStatus =
      action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : action === 'CANCEL' ? 'CANCELLED' : 'PAID';
    const trimmedReason = reason?.trim() ?? null;
    if ((action === 'REJECT' || action === 'CANCEL') && (!trimmedReason || trimmedReason.length < LIMITS.REASON_MIN)) {
      throw new AppError('VALIDATION_ERROR', `Alasan minimal ${LIMITS.REASON_MIN} karakter.`);
    }

    return this.prisma.$transaction(async (tx) => {
      const d = await tx.disbursement.findUnique({ where: { id }, include: { campaign: true } });
      if (!d) throw new AppError('DISBURSEMENT_NOT_FOUND', 'Pengajuan tidak ditemukan.');
      if (d.status !== from) {
        throw new AppError('DISBURSEMENT_INVALID_STATUS', `Pengajuan berstatus ${d.status}, tidak bisa ${action}.`);
      }
      if (action === 'CANCEL') {
        // BFD-125: pembatalan pencairan APPROVED hanya boleh dilakukan saat kampanye FROZEN.
        if (d.campaign.status !== 'FROZEN') {
          throw new AppError(
            'DISBURSEMENT_CAMPAIGN_NOT_FROZEN',
            'Pembatalan pencairan APPROVED hanya diperbolehkan saat kampanye berstatus FROZEN.',
          );
        }
      } else if (action !== 'REJECT') {
        // FROZEN mengunci approve & pembayaran (BR-DIS-004). Reject tetap boleh.
        assertDisbursable(d.campaign.status);
      }

      const now = new Date();
      const { count } = await tx.disbursement.updateMany({
        where: { id, status: from },
        data: {
          status: to,
          adminId: admin.id,
          rejectionReason: action === 'REJECT' || action === 'CANCEL' ? trimmedReason : undefined,
          approvedAt: action === 'APPROVE' ? now : undefined,
          paidAt: action === 'MARK_PAID' ? now : undefined,
        },
      });
      if (count === 0) throw new AppError('DISBURSEMENT_INVALID_STATUS', 'Status pengajuan sudah berubah.');
      await this.audit.log(
        {
          actorId: admin.id,
          action: `DISBURSEMENT_${to}`,
          entityType: 'Campaign',
          entityId: d.campaignId,
          metadata: { disbursementId: id, amount: d.amount, ...(trimmedReason ? { reason: trimmedReason } : {}) },
          ipAddress: ip,
        },
        tx,
      );
      return tx.disbursement.findUniqueOrThrow({ where: { id } });
    });
  }
}
