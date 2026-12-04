import { expect, test } from '@playwright/test';
import { StepLog, shot } from '../helpers/evidence';

/**
 * BFD-139: E2E panduan pengguna baru (onboarding guide).
 * Menguji: muncul otomatis saat login pertama, bisa dilewati, tidak muncul lagi setelah reload,
 * dan bisa dibuka ulang kapan saja dengan navigasi langkah penuh.
 */
const XFF = '10.0.7.10';

const log = new StepLog('bfd139-onboarding-guide', [
  { id: 'G-01', name: 'Panduan muncul otomatis saat login pertama (Mahasiswa)', expected: 'Dialog panduan tampil di langkah 1 dari 4' },
  { id: 'G-02', name: 'Panduan bisa dilewati & tidak muncul lagi setelah reload', expected: 'Dialog tertutup dan tetap tersembunyi setelah refresh' },
  { id: 'G-03', name: 'Panduan bisa dibuka ulang dan dilalui sampai selesai', expected: 'Tombol Panduan membuka dialog dari langkah 1, navigasi Berikutnya/Sebelumnya/Selesai berfungsi' },
  { id: 'G-04', name: 'Login pertama Admin menampilkan panduan khusus Admin', expected: 'Dialog panduan admin tampil, bisa dilewati dan dibuka ulang' },
]);

test.describe.configure({ mode: 'serial' });
test.afterAll(() => log.flush());

test('BFD-139: panduan pengguna baru — login pertama, lewati, buka ulang', async ({ browser }) => {
  const studentCtx = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': XFF } });
  const page = await studentCtx.newPage();

  try {
    await log.run('G-01', async () => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Login' }).click();
      await page.getByRole('button', { name: 'Demo Mahasiswa' }).click();

      const modal = page.getByTestId('onboarding-modal');
      await expect(modal).toBeVisible();
      await expect(modal).toContainText('Langkah 1 dari 4');
      await expect(modal).toContainText('Selamat Datang di FundChain');
      await shot(page, 'bfd139-01-login-pertama-mahasiswa');
      return 'Modal panduan muncul otomatis pada login pertama mahasiswa';
    });

    await log.run('G-02', async () => {
      await page.getByTestId('onboarding-skip').click();
      await expect(page.getByTestId('onboarding-modal')).toBeHidden();

      await page.reload();
      await expect(page.getByTestId('onboarding-reopen')).toBeVisible();
      await expect(page.getByTestId('onboarding-modal')).toBeHidden();
      return 'Panduan berhasil dilewati dan tidak muncul otomatis setelah reload';
    });

    await log.run('G-03', async () => {
      await page.getByTestId('onboarding-reopen').click();
      const modal = page.getByTestId('onboarding-modal');
      await expect(modal).toBeVisible();
      await expect(modal).toContainText('Langkah 1 dari 4');

      await page.getByTestId('onboarding-next').click();
      await expect(modal).toContainText('Langkah 2 dari 4');

      await page.getByTestId('onboarding-prev').click();
      await expect(modal).toContainText('Langkah 1 dari 4');

      await page.getByTestId('onboarding-next').click();
      await page.getByTestId('onboarding-next').click();
      await page.getByTestId('onboarding-next').click();
      await expect(modal).toContainText('Langkah 4 dari 4');
      await shot(page, 'bfd139-02-langkah-terakhir-mahasiswa');

      await page.getByTestId('onboarding-finish').click();
      await expect(modal).toBeHidden();
      return 'Panduan dibuka ulang, navigasi semua langkah berjalan, dan ditutup lewat Selesai';
    });
  } finally {
    await studentCtx.close();
  }

  const adminCtx = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': XFF } });
  const adminPage = await adminCtx.newPage();

  try {
    await log.run('G-04', async () => {
      await adminPage.goto('/');
      await adminPage.getByRole('button', { name: 'Login' }).click();
      await adminPage.getByRole('button', { name: 'Demo Admin' }).click();

      const modal = adminPage.getByTestId('onboarding-modal');
      await expect(modal).toBeVisible();
      await expect(modal).toContainText('Selamat Datang, Admin FundChain');
      await shot(adminPage, 'bfd139-03-login-pertama-admin');

      await adminPage.getByTestId('onboarding-skip').click();
      await expect(modal).toBeHidden();

      await adminPage.getByTestId('onboarding-reopen').click();
      await expect(modal).toBeVisible();
      await adminPage.getByTestId('onboarding-close').click();
      await expect(modal).toBeHidden();
      return 'Panduan khusus admin muncul saat login pertama, bisa dilewati, dan dibuka ulang';
    });
  } finally {
    await adminCtx.close();
  }
});
