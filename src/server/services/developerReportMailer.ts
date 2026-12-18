import nodemailer from 'nodemailer';
import type { DeveloperMailer, DeveloperReportEmailPayload } from './contracts.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FALLBACK_DEVELOPER_EMAIL = 'irwanwah7@gmail.com';

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stripHeaderNewlines(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Concrete SMTP mailer implementing the DeveloperMailer abstraction (DIP).
 */
export class SmtpDeveloperMailer implements DeveloperMailer {
  getTargetEmail(): string {
    const configured = process.env.DEVELOPER_REPORT_EMAIL?.trim() || '';
    return configured && EMAIL_REGEX.test(configured) ? configured : FALLBACK_DEVELOPER_EMAIL;
  }

  async sendReport(report: DeveloperReportEmailPayload): Promise<boolean> {
    const smtpUser = process.env.SMTP_USER?.trim() || '';
    const smtpPass = process.env.SMTP_PASS?.trim() || '';
    if (!smtpUser || !smtpPass) {
      return false;
    }

    const smtpHost = process.env.SMTP_HOST?.trim() || 'smtp.gmail.com';
    const smtpPort = Number(process.env.SMTP_PORT || 465) || 465;
    const targetEmail = this.getTargetEmail();

    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      const safeSubject = stripHeaderNewlines(
        `[Malahotspot - ${report.kategori}] ${report.subjek}`
      ).slice(0, 200);
      const safeReplyTo = EMAIL_REGEX.test(report.pengirim_email)
        ? stripHeaderNewlines(report.pengirim_email)
        : undefined;

      const textLines = [
        'Laporan / Saran Baru dari Pengguna Malahotspot',
        `ID Laporan : ${report.id}`,
        `Waktu WITA : ${report.waktuWita}`,
        `Kategori   : ${report.kategori}`,
        `Halaman    : ${report.halaman_terkait || '-'}`,
        `Pengirim   : ${report.pengirim_nama} (${report.pengirim_role}) <${report.pengirim_email}>`,
        `Subjek     : ${report.subjek}`,
        '',
        'Pesan:',
        report.pesan,
        report.lampiran_url ? `\nLampiran Foto: ${report.lampiran_url}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const safeAttachmentHtml =
        report.lampiran_url &&
        (report.lampiran_url.startsWith('https://') || report.lampiran_url.startsWith('/api/media/'))
          ? `<p><strong>Lampiran Foto:</strong> <a href="${escapeHtml(report.lampiran_url)}">${escapeHtml(report.lampiran_url)}</a></p>`
          : '';

      const htmlBody = `
      <div style="font-family: Arial, sans-serif; color: #0f172a; line-height: 1.5; max-width: 640px;">
        <h2 style="margin-bottom: 8px;">Laporan / Saran Pengguna Malahotspot</h2>
        <table style="border-collapse: collapse; width: 100%; font-size: 13px; margin-bottom: 16px;">
          <tr><td style="padding: 4px 8px; color: #475569;"><strong>Kategori</strong></td><td style="padding: 4px 8px;">${escapeHtml(report.kategori)}</td></tr>
          <tr><td style="padding: 4px 8px; color: #475569;"><strong>Subjek</strong></td><td style="padding: 4px 8px;">${escapeHtml(report.subjek)}</td></tr>
          <tr><td style="padding: 4px 8px; color: #475569;"><strong>Pengirim</strong></td><td style="padding: 4px 8px;">${escapeHtml(report.pengirim_nama)} (${escapeHtml(report.pengirim_role)}) &lt;${escapeHtml(report.pengirim_email)}&gt;</td></tr>
          <tr><td style="padding: 4px 8px; color: #475569;"><strong>Halaman Terkait</strong></td><td style="padding: 4px 8px;">${escapeHtml(report.halaman_terkait || '-')}</td></tr>
          <tr><td style="padding: 4px 8px; color: #475569;"><strong>Waktu (WITA)</strong></td><td style="padding: 4px 8px;">${escapeHtml(report.waktuWita)}</td></tr>
        </table>
        <div style="padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; white-space: pre-wrap; font-size: 14px;">${escapeHtml(report.pesan)}</div>
        ${safeAttachmentHtml}
      </div>
    `;

      await transporter.sendMail({
        from: `"Malahotspot Laporan" <${smtpUser}>`,
        to: targetEmail,
        replyTo: safeReplyTo,
        subject: safeSubject,
        text: textLines,
        html: htmlBody,
      });

      return true;
    } catch (err) {
      console.error('Failed sending developer report email via SMTP:', err);
      return false;
    }
  }
}

export const developerMailer: DeveloperMailer = new SmtpDeveloperMailer();
