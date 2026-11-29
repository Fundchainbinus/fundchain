import { FileButton } from '../components/FileButton';
import { gibberishProblem, LIMITS, SDG_CATEGORIES, SDG_CODES } from '@fundchain/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileUp, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { z } from 'zod';
import { ErrorBox, InfoNote, PageHeader, Spinner, SuccessBox } from '../components/ui';
import { get, patch, post } from '../lib/api';
import { dateTime, fileSize } from '../lib/format';
import type { CampaignDetail } from '../lib/types';
import { attachFile, maxSizeLabel, useFilesConfig } from '../lib/upload';

const schema = z.object({
  title: z.string().trim().min(LIMITS.TITLE_MIN, `Judul minimal ${LIMITS.TITLE_MIN} karakter`).max(LIMITS.TITLE_MAX),
  description: z
    .string()
    .trim()
    .min(LIMITS.DESCRIPTION_MIN, `Deskripsi minimal ${LIMITS.DESCRIPTION_MIN} karakter`)
    .superRefine((v, ctx) => {
      const problem = gibberishProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
  sdgCategory: z.enum(SDG_CODES as [string, ...string[]], { message: 'Pilih kategori SDG' }),
  targetAmount: z
    .number({ message: 'Target wajib diisi' })
    .int('Target harus bilangan bulat')
    .min(LIMITS.DONATION_MIN, 'Target minimal Rp10.000')
    .max(LIMITS.TARGET_MAX, 'Target maksimal Rp1.000.000.000'),
  deadline: z.string().min(1, 'Deadline wajib diisi'),
});
type Form = z.infer<typeof schema>;

const DESCRIPTION_PLACEHOLDER =
  'Contoh: Sebanyak 120 siswa SD di Desa Cikeusik belum punya akses buku bacaan selain buku paket. Kami akan membangun pojok baca berisi 1.000 buku, ' +
  'melatih 10 relawan pendamping membaca, dan mengadakan kelas membaca mingguan selama 3 bulan. Dana dipakai untuk pembelian buku (60%), rak dan ' +
  'perlengkapan (20%), transportasi relawan (15%), serta dokumentasi dan laporan (5%).';

const toDateInput = (iso: string) => iso.slice(0, 10);
/** Tanggal lokal (YYYY-MM-DD) paling awal yang boleh dipilih sebagai deadline. */
const minDeadline = () => {
  const d = new Date();
  d.setDate(d.getDate() + LIMITS.DEADLINE_MIN_DAYS);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Validasi ringan di klien sebelum draft baru dibuat, agar draft tidak tersimpan tanpa proposal. */
const proposalProblem = (f: File, maxBytes: number) => {
  if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) return 'Proposal harus berupa file PDF.';
  if (f.size > maxBytes) return `Ukuran file maksimal ${maxSizeLabel(maxBytes)}.`;
  return null;
};
const defaultDeadline =() => toDateInput(new Date(Date.now() + 30 * 86_400_000).toISOString());

export function CampaignFormPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <p className="text-sm text-slate-500">
        <Link to="/my/campaigns" className="text-navy hover:underline">Ruang Mahasiswa</Link> / Buat / Edit Kampanye
      </p>
      <PageHeader title={id ? 'Edit Kampanye' : 'Buat Kampanye'} />
      <CampaignFormCard
        key={id ?? 'new'}
        id={id}
        onCreated={(newId) => navigate(`/campaigns/${newId}/edit`, { replace: true })}
        onSubmitted={(campaignId) => navigate(`/campaigns/${campaignId}`)}
      />
    </div>
  );
}

/** Form "Buat / Edit Kampanye" (dipakai halaman form dan Ruang Mahasiswa). */
export function CampaignFormCard({ id, onCreated, onSubmitted }: { id?: string; onCreated?: (id: string) => void; onSubmitted?: (id: string) => void }) {
  const qc = useQueryClient();
  const existing = useQuery({ queryKey: ['campaign', id], queryFn: () => get<CampaignDetail>(`/campaigns/${id}`), enabled: !!id });
  const [form, setForm] = useState<Form>({ title: '', description: '', sdgCategory: '', targetAmount: 5_000_000, deadline: defaultDeadline() });
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const filesConfig = useFilesConfig();
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    const c = existing.data;
    if (c) setForm({ title: c.title, description: c.description, sdgCategory: c.sdgCategory, targetAmount: c.targetAmount, deadline: toDateInput(c.deadline) });
  }, [existing.data]);

  // Id draft yang baru dibuat di form ini (sebelum parent sempat berpindah ke mode edit), agar
  // percobaan ulang setelah upload/submit gagal memperbarui draft yang sama, bukan membuat duplikat.
  const [createdId, setCreatedId] = useState<string>();

  /**
   * Simpan draft (buat/perbarui) lalu unggah PDF yang sudah dipilih. `strictUpload`: gagal unggah
   * dianggap error (dipakai saat kirim review); tanpa itu draft tetap tersimpan walau unggah gagal.
   */
  const persistDraft = async (data: Form, strictUpload: boolean) => {
    // Deadline = akhir hari yang dipilih (WIB tidak relevan untuk demo, simpan sebagai ISO).
    const body = { ...data, deadline: new Date(`${data.deadline}T23:59:59`).toISOString() };
    const targetId = id ?? createdId;
    const campaign = targetId ? await patch<CampaignDetail>(`/campaigns/${targetId}`, body) : await post<CampaignDetail>('/campaigns', body);
    if (!targetId) setCreatedId(campaign.id);
    if (file && (!id || strictUpload)) {
      try {
        await uploadProposal(campaign.id, file);
        setFile(null);
      } catch (e) {
        if (strictUpload) throw e;
        // Draft tetap tersimpan; form edit menampilkan proposal belum ada sehingga bisa diunggah ulang.
      }
    }
    return campaign;
  };

  const save = useMutation({
    mutationFn: (data: Form) => persistDraft(data, false),
    onSettled: () => setProgress(null),
    onSuccess: (c) => {
      void qc.invalidateQueries();
      setSaved(true);
      if (!id) onCreated?.(c.id);
    },
  });
  const uploadProposal = (campaignId: string, f: File) =>
    attachFile({
      url: `/campaigns/${campaignId}/documents`,
      file: f,
      purpose: 'campaign-document',
      fileField: 'file',
      config: filesConfig,
      onProgress: setProgress,
    });
  const upload = useMutation({
    mutationFn: () => uploadProposal(id!, file!),
    onSettled: () => setProgress(null),
    onSuccess: () => {
      setFile(null);
      void qc.invalidateQueries({ queryKey: ['campaign', id] });
    },
  });
  // Kirim review = simpan perubahan + unggah PDF terpilih + submit, dalam satu klik.
  const submit = useMutation({
    mutationFn: async (data: Form) => {
      const campaign = await persistDraft(data, true);
      await post(`/campaigns/${campaign.id}/submit`);
      return campaign;
    },
    onSettled: () => setProgress(null),
    onSuccess: (c) => {
      void qc.invalidateQueries();
      if (!id) onCreated?.(c.id);
      onSubmitted?.(c.id);
    },
  });

  if (id && existing.isLoading) return <Spinner />;
  if (existing.error) return <ErrorBox error={existing.error} />;
  const c = existing.data;
  const locked = c && !['DRAFT', 'REJECTED'].includes(c.status);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  const doc = c?.documents[0];

  /** Validasi form (+ file terpilih). `needProposal`: proposal wajib ada (sudah terunggah atau dipilih). */
  const validate = (needProposal: boolean): Form | null => {
    const parsed = schema.safeParse(form);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path[0], i.message])));
      return null;
    }
    // Deadline yang tidak diubah saat edit tetap boleh disimpan walau sudah < H+2.
    const unchanged = c && form.deadline === toDateInput(c.deadline);
    if (!unchanged && form.deadline < minDeadline()) {
      setErrors({ deadline: `Deadline minimal ${LIMITS.DEADLINE_MIN_DAYS} hari dari hari ini` });
      return null;
    }
    setErrors({});
    const problem = file ? proposalProblem(file, filesConfig.maxBytes) : needProposal && !doc ? 'Pilih proposal PDF sebelum mengirim untuk review.' : null;
    setFileError(problem);
    return problem ? null : parsed.data;
  };

  const onSave = (e: React.FormEvent) => {
    e.preventDefault();
    const data = validate(false);
    if (data) save.mutate(data);
  };
  const onSubmitReview = () => {
    const data = validate(true);
    if (data) submit.mutate(data);
  };
  const busy = save.isPending || submit.isPending || upload.isPending;
  return (
    <div className="space-y-3">
      {c?.status === 'REJECTED' && <InfoNote tone="amber">Ditolak: {c.rejectionReason}</InfoNote>}
      {locked && <InfoNote tone="red">Kampanye sudah diajukan/aktif sehingga tidak bisa diedit.</InfoNote>}

      <form className="card space-y-4 p-4" onSubmit={onSave}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[13px] text-ink">{c ? `${c.title} · ${c.status === 'DRAFT' ? 'belum dipublikasikan' : 'revisi'}` : 'Kampanye baru · belum dipublikasikan'}</p>
          <span className="badge bg-[#F1F3F4] text-slate-600">{c ? (c.status === 'PENDING_REVIEW' ? 'Pending' : c.status) : 'Draft'}</span>
        </div>
        <fieldset disabled={!!locked} className="space-y-4">
          <div>
            <label className="label" htmlFor="title">Judul kampanye *</label>
            <input id="title" className="input" value={form.title} onChange={(e) => set('title', e.target.value)} />
            {errors.title && <p className="mt-1 text-xs text-red-600">{errors.title}</p>}
          </div>
          <div>
            <label className="label" htmlFor="description">Deskripsi & rencana penggunaan dana *</label>
            <textarea
              id="description"
              className="input min-h-[160px]"
              value={form.description}
              onChange={(e) => set('description', e.target.value)}
              placeholder={DESCRIPTION_PLACEHOLDER}
              aria-describedby="description-hint"
            />
            <p id="description-hint" className="mt-1 text-xs text-slate-500">
              Tulis dalam kalimat: masalah yang diatasi, siapa penerima manfaat, kegiatan, dan rincian penggunaan dana. Detail lengkap ada di proposal PDF.
            </p>
            {errors.description && <p className="mt-1 text-xs text-red-600">{errors.description}</p>}
          </div>
          <div>
            <label className="label" htmlFor="sdg">Kategori SDG *</label>
            <select id="sdg" className="input" value={form.sdgCategory} onChange={(e) => set('sdgCategory', e.target.value)}>
              <option value="">Pilih…</option>
              {SDG_CATEGORIES.map((s) => <option key={s.code} value={s.code}>SDG {s.number} · {s.label}</option>)}
            </select>
            {errors.sdgCategory && <p className="mt-1 text-xs text-red-600">{errors.sdgCategory}</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="target">Target dana (IDR) *</label>
              <input id="target" type="number" className="input" min={LIMITS.DONATION_MIN} step={10000} value={form.targetAmount || ''} onChange={(e) => set('targetAmount', Number(e.target.value))} />
              {errors.targetAmount && <p className="mt-1 text-xs text-red-600">{errors.targetAmount}</p>}
            </div>
            <div>
              <label className="label" htmlFor="deadline">Batas waktu *</label>
              <input id="deadline" type="date" className="input" min={minDeadline()} value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
              {errors.deadline ? <p className="mt-1 text-xs text-red-600">{errors.deadline}</p> : <p className="mt-1 text-xs text-slate-500">Harus tanggal di masa depan.</p>}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="proposal">Upload proposal PDF *</label>
            {doc && (
              <p className="mb-2 flex flex-wrap items-center gap-1 text-[13px] text-ink">
                <FileButton linkPath={`/documents/${doc.id}/link`} className="hover:underline">{doc.originalName}</FileButton>
                · {fileSize(doc.size)} <CheckCircle2 size={14} className="text-emerald-600" /> <span className="text-xs text-slate-500">({dateTime(doc.createdAt)})</span>
              </p>
            )}
            <div className="flex gap-2">
              <input
                id="proposal"
                type="file"
                accept="application/pdf,.pdf"
                className="input"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  setFileError(null);
                }}
              />
              {id && (
                <button type="button" className="btn-secondary" disabled={!file || upload.isPending} onClick={() => upload.mutate()} aria-label="Unggah proposal">
                  <FileUp size={15} /> {upload.isPending ? `Mengunggah…${progress !== null ? ` ${progress}%` : ''}` : doc ? 'Ganti' : 'Unggah'}
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {id ? `Wajib PDF · maksimum ${maxSizeLabel(filesConfig.maxBytes)}.` : `Wajib PDF · maksimum ${maxSizeLabel(filesConfig.maxBytes)}. File diunggah otomatis saat draft disimpan.`}
            </p>
            {fileError && <p className="mt-1 text-xs text-red-600">{fileError}</p>}
          </div>
        </fieldset>
        <ErrorBox error={save.error ?? upload.error ?? submit.error} />
        {saved && !save.isPending && <SuccessBox>Tersimpan sebagai draft.</SuccessBox>}
        {!locked && (
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary font-normal" disabled={busy}>{save.isPending ? (progress !== null ? `Mengunggah… ${progress}%` : 'Menyimpan…') : 'Simpan draft'}</button>
            <button type="button" className="btn-primary font-normal" disabled={busy} onClick={onSubmitReview}>
              <Send size={14} />{' '}
              {submit.isPending
                ? progress !== null ? `Mengunggah… ${progress}%` : 'Mengirim…'
                : c?.status === 'REJECTED' ? 'Ajukan ulang' : 'Kirim untuk review admin'}
            </button>
          </div>
        )}
        <p className="text-xs text-slate-500">Kampanye baru menerima donasi setelah disetujui dan berstatus ACTIVE.</p>
      </form>
    </div>
  );
}
