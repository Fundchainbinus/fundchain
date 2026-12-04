import {
  Banknote,
  Blocks,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  HeartHandshake,
  Rocket,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Role } from '@fundchain/shared';
import { useFocusTrap } from './ConfirmDialog';

const STORAGE_PREFIX = 'fundchain-onboarding-seen:';

export function hasSeenOnboarding(userId: string): boolean {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(userId: string): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${userId}`, '1');
  } catch {
    // Abaikan jika storage diblokir (mis. private mode ketat).
  }
}

interface GuideStep {
  title: string;
  subtitle: string;
  description: string;
  tips: string[];
  icon: typeof Blocks;
}

const STUDENT_STEPS: GuideStep[] = [
  {
    title: 'Selamat Datang di FundChain',
    subtitle: 'Crowdfunding kampus yang transparan',
    description:
      'FundChain menghubungkan mahasiswa, donatur, dan mitra CSR untuk mendukung kegiatan sosial berbasis SDG dengan pencatatan yang dapat diverifikasi.',
    tips: [
      'Jelajahi kampanye aktif langsung dari halaman beranda.',
      'Gunakan filter SDG atau pencarian untuk menemukan program yang relevan.',
    ],
    icon: Blocks,
  },
  {
    title: 'Donasi & Bukti On-Chain',
    subtitle: 'Setiap donasi tercatat dan terverifikasi',
    description:
      'Setelah donasi dibayar, sistem membuat hash kriptografi dan menotarisasikannya ke blockchain sehingga keaslian data dapat dicek siapa saja.',
    tips: [
      'Buka halaman Bukti Donasi untuk memverifikasi hash on-chain secara mandiri.',
      'Setiap donasi berstatus Paid otomatis menambah Poin Comserve Anda.',
    ],
    icon: HeartHandshake,
  },
  {
    title: 'Buat & Kelola Kampanye',
    subtitle: 'Ajukan program sosial Anda lewat Ruang Mahasiswa',
    description:
      'Di menu Ruang Mahasiswa, Anda dapat menyusun draf kampanye, mengunggah proposal PDF, dan mengirimkannya untuk ditinjau admin.',
    tips: [
      'Pastikan deskripsi kegiatan jelas dan proposal PDF lengkap sebelum dikirim.',
      'Jika perlu revisi, catatan admin akan tampil langsung di detail kampanye.',
    ],
    icon: Rocket,
  },
  {
    title: 'Pencairan Bertahap & Integritas',
    subtitle: '5 tahap milestone (20% – 100%)',
    description:
      'Dana kampanye aktif dicairkan bertahap dengan melampirkan bukti milestone di setiap tahap. Sistem integritas otomatis memantau seluruh catatan donasi.',
    tips: [
      'Tahap berikutnya dapat diajukan setelah tahap sebelumnya dibayar, ditolak, atau dibatalkan.',
      'Anda dapat membuka ulang panduan ini kapan saja lewat tombol Panduan di bagian atas.',
    ],
    icon: ShieldCheck,
  },
];

const ADMIN_STEPS: GuideStep[] = [
  {
    title: 'Selamat Datang, Admin FundChain',
    subtitle: 'Pusat kendali review, integritas, dan pencairan',
    description:
      'Panel Admin dirancang untuk memastikan setiap kampanye valid, data donasi terjaga keasliannya, dan pencairan dana berjalan akuntabel.',
    tips: [
      'Gunakan tombol Change pada kartu Role untuk berpindah antara area Admin dan Mahasiswa.',
      'Ringkasan metrik dan status cron tick tersedia di Dashboard Admin.',
    ],
    icon: Blocks,
  },
  {
    title: 'Review Kampanye Mahasiswa',
    subtitle: 'Verifikasi proposal sebelum tayang ke publik',
    description:
      'Buka menu Review Campaign untuk memeriksa detail kampanye serta dokumen proposal PDF yang diajukan mahasiswa.',
    tips: [
      'Setujui kampanye agar berstatus ACTIVE dan mulai menerima donasi.',
      'Tolak dengan alasan minimal 10 karakter agar pembuat tahu apa yang perlu diperbaiki.',
    ],
    icon: ClipboardCheck,
  },
  {
    title: 'Pemantauan Integritas & Freeze',
    subtitle: 'Deteksi anomali data secara cepat',
    description:
      'Menu Integritas membandingkan data database dengan hash di blockchain. Kampanye yang terindikasi tamper otomatis dibekukan (FROZEN).',
    tips: [
      'Saat kampanye FROZEN, donasi baru dan pembayaran pencairan dikunci.',
      'Admin dapat memulihkan (unfreeze) setelah investigasi selesai atau memproses refund.',
    ],
    icon: ShieldCheck,
  },
  {
    title: 'Pencairan Dana & Audit Log',
    subtitle: 'Kontrol penuh atas milestone dan jejak audit',
    description:
      'Tinjau bukti milestone di menu Pencairan untuk menyetujui, menandai transfer dibayar, atau membatalkan pencairan APPROVED pada kampanye FROZEN.',
    tips: [
      'Pembatalan pencairan APPROVED di kampanye Frozen wajib menyertakan alasan dan tidak dihitung sebagai tahap.',
      'Seluruh keputusan admin tercatat otomatis di Audit Log.',
    ],
    icon: Banknote,
  },
];

export function OnboardingGuide({
  open,
  role,
  userName,
  onClose,
}: {
  open: boolean;
  role: Role;
  userName: string;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const steps = role === 'ADMIN' ? ADMIN_STEPS : STUDENT_STEPS;
  const current = steps[step] ?? steps[0];
  const isFirst = step === 0;
  const isLast = step === steps.length - 1;
  const Icon = current.icon;

  // Reset ke langkah pertama setiap kali modal dibuka ulang.
  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  useFocusTrap(dialogRef, open, onClose);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        data-testid="onboarding-modal"
        className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header biru BINUSMAYA */}
        <div className="bg-navy px-6 pb-5 pt-5 text-white">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-medium">
              <BookOpen size={13} aria-hidden />
              Panduan Pengguna · Langkah {step + 1} dari {steps.length}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup panduan"
              data-testid="onboarding-close"
              className="rounded-full p-1 text-white/80 transition hover:bg-white/15 hover:text-white"
            >
              <X size={18} aria-hidden />
            </button>
          </div>
          <div className="mt-4 flex items-center gap-3.5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
              <Icon size={24} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 id="onboarding-title" className="text-lg font-bold leading-snug text-white">
                {current.title}
              </h2>
              <p className="text-xs text-white/80">
                {isFirst ? `Halo, ${userName} — ${current.subtitle}` : current.subtitle}
              </p>
            </div>
          </div>
        </div>

        {/* Konten langkah */}
        <div className="px-6 py-5">
          <p className="text-sm leading-relaxed text-slate-700">{current.description}</p>
          <ul className="mt-4 space-y-2.5 rounded-xl bg-slate-50 p-4 text-xs text-slate-600">
            {current.tips.map((tip) => (
              <li key={tip} className="flex items-start gap-2">
                <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                <span>{tip}</span>
              </li>
            ))}
          </ul>

          {/* Indikator progress */}
          <div className="mt-5 flex items-center justify-center gap-2" aria-label="Progres panduan">
            {steps.map((s, idx) => (
              <button
                key={s.title}
                type="button"
                onClick={() => setStep(idx)}
                aria-label={`Langkah ${idx + 1}: ${s.title}`}
                aria-current={idx === step ? 'step' : undefined}
                className={`h-2 rounded-full transition-all ${
                  idx === step ? 'w-6 bg-accent' : 'w-2 bg-slate-200 hover:bg-slate-300'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Footer navigasi */}
        <div className="flex items-center justify-between gap-3 border-t border-line bg-slate-50/70 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            data-testid="onboarding-skip"
            className="text-xs font-medium text-slate-500 transition hover:text-ink"
          >
            Lewati panduan
          </button>
          <div className="flex items-center gap-2">
            {!isFirst && (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
                data-testid="onboarding-prev"
                className="btn-secondary btn-sm"
              >
                <ChevronLeft size={14} aria-hidden /> Sebelumnya
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={onClose}
                data-testid="onboarding-finish"
                className="btn-primary btn-sm"
              >
                Selesai
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
                data-testid="onboarding-next"
                className="btn-primary btn-sm"
              >
                Berikutnya <ChevronRight size={14} aria-hidden />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
