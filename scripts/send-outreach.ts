#!/usr/bin/env tsx
/**
 * Outbound @xyzicon.com outreach mailer via Resend API.
 * Strictly sends from `Michael John Peña <michael@xyzicon.com>` (never @gmail.com)
 * and logs every sent email to a local JSONL ledger to prevent duplicate outreach.
 *
 * Usage:
 *   RESEND_API_KEY=re_... tsx scripts/send-outreach.ts --to "recipient@example.com" --subject "Subject" --body-file ./pitch.txt [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';

const FROM_ADDRESS = process.env.OUTREACH_FROM || 'Michael John Peña <michael@xyzicon.com>';
const REPLY_TO = process.env.OUTREACH_REPLY_TO || 'michael@xyzicon.com';
const LEDGER_PATH = path.resolve(process.cwd(), '.outreach-sent.jsonl');

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : undefined;
}

function hasAlreadySent(to: string, subject: string): boolean {
  if (!fs.existsSync(LEDGER_PATH)) return false;
  const lines = fs.readFileSync(LEDGER_PATH, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    try {
      const rec = JSON.parse(line);
      if (rec.to?.toLowerCase() === to.toLowerCase() && rec.subject === subject) {
        return true;
      }
    } catch {
      // ignore malformed lines
    }
  }
  return false;
}

async function main() {
  const to = getArg('--to')?.trim();
  const subject = getArg('--subject')?.trim();
  const bodyFile = getArg('--body-file');
  const dryRun = process.argv.includes('--dry-run');

  if (!to || !subject || !bodyFile) {
    console.error('Usage: tsx scripts/send-outreach.ts --to <email> --subject <subject> --body-file <file> [--dry-run]');
    process.exit(1);
  }

  if (!FROM_ADDRESS.toLowerCase().includes('@xyzicon.com')) {
    console.error(`Refusing to send: FROM address must use @xyzicon.com (got "${FROM_ADDRESS}")`);
    process.exit(1);
  }

  if (hasAlreadySent(to, subject)) {
    console.log(`Skipping duplicate outreach to ${to} ("${subject}") — already recorded in ${LEDGER_PATH}`);
    return;
  }

  const textBody = fs.readFileSync(path.resolve(bodyFile), 'utf8').trim();
  const payload = {
    from: FROM_ADDRESS,
    reply_to: REPLY_TO,
    to: [to],
    subject,
    text: textBody,
  };

  if (dryRun) {
    console.log('[DRY RUN] Would send via Resend:', JSON.stringify(payload, null, 2));
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('RESEND_API_KEY environment variable is required.');
    process.exit(1);
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Resend API error (${res.status}):`, data);
    process.exit(1);
  }

  fs.appendFileSync(
    LEDGER_PATH,
    JSON.stringify({ timestamp: new Date().toISOString(), id: (data as any).id, to, from: FROM_ADDRESS, subject }) + '\n',
    'utf8'
  );
  console.log(`Sent @xyzicon.com outreach email to ${to} (Resend ID: ${(data as any).id})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
