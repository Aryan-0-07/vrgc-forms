/**
 * Safe, field-scoped Admin script to sync ONLY the `gender` field from a CSV file
 * into existing Firestore `members` documents without modifying any other fields.
 *
 * Usage:
 *   Dry-run (read-only verification):
 *     node --env-file=.env.local scripts/sync-gender-csv.mjs
 *
 *   Apply updates (requires Firebase Admin SDK credentials in .env.local or GOOGLE_APPLICATION_CREDENTIALS):
 *     node --env-file=.env.local scripts/sync-gender-csv.mjs --apply
 */

import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const shouldApply = args.includes('--apply');
const fileArg = args.find((a) => a.startsWith('--file='));
const csvPath = path.resolve(process.cwd(), fileArg ? fileArg.slice('--file='.length) : 'members_roster.csv');

function normalizeGender(raw) {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'male' || clean === 'm') return 'Male';
  if (clean === 'female' || clean === 'f') return 'Female';
  return '';
}

function parseCsvLine(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function loadCsvTargets(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`CSV file not found: ${filePath}`);
  }
  const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error('CSV file must include a header row and at least one member row.');
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const regIdx = headers.findIndex((h) => ['registration', 'registration number', 'reg', 'regno', 'reg_no'].includes(h));
  const genderIdx = headers.findIndex((h) => ['gender', 'sex'].includes(h));
  const nameIdx = headers.findIndex((h) => ['name', 'full name'].includes(h));

  if (regIdx === -1 || genderIdx === -1) {
    throw new Error('CSV header must contain both `registration` and `gender` columns.');
  }

  const targets = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const reg = (cols[regIdx] || '').toUpperCase().trim();
    const gender = normalizeGender(cols[genderIdx]);
    const name = nameIdx !== -1 ? (cols[nameIdx] || '').trim() : '';

    if (!reg) {
      throw new Error(`Missing registration number on CSV line ${i + 1}.`);
    }
    if (!gender) {
      throw new Error(`Invalid or empty gender "${cols[genderIdx] || ''}" for ${reg} on CSV line ${i + 1}.`);
    }
    if (targets.has(reg)) {
      throw new Error(`Duplicate registration number "${reg}" on CSV line ${i + 1}.`);
    }
    targets.set(reg, { reg, name, gender });
  }

  return targets;
}

function initAdminFirestore() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;
  const hasServiceAccount = Boolean((clientEmail && rawPrivateKey) || process.env.GOOGLE_APPLICATION_CREDENTIALS);

  if (!hasServiceAccount) {
    throw new Error(
      'Missing Firebase Admin credentials (FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY or GOOGLE_APPLICATION_CREDENTIALS). ' +
      'Aborted to guarantee authenticated, security-compliant writes.'
    );
  }

  const app =
    getApps().length > 0
      ? getApp()
      : clientEmail && rawPrivateKey
      ? initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey: rawPrivateKey.replace(/\\n/g, '\n'),
          }),
        })
      : initializeApp({ projectId });

  return getFirestore(app);
}

async function main() {
  const targets = loadCsvTargets(csvPath);
  const db = initAdminFirestore();

  const membersSnap = await db.collection('members').get();
  const pendingUpdates = [];
  const matchedRegs = new Set();

  membersSnap.forEach((docSnap) => {
    const data = docSnap.data() || {};
    const reg = String(
      data.registrationNumber || data['Registration Number'] || data.regNo || docSnap.id || ''
    )
      .toUpperCase()
      .trim();

    const target = targets.get(reg);
    if (!target) return;

    matchedRegs.add(reg);
    const currentGender = normalizeGender(data.gender || data.Gender);
    if (currentGender !== target.gender) {
      pendingUpdates.push({
        ref: docSnap.ref,
        docId: docSnap.id,
        reg,
        name: data.name || target.name,
        from: currentGender || '(none)',
        to: target.gender,
      });
    }
  });

  const unmatchedCsv = Array.from(targets.keys()).filter((r) => !matchedRegs.has(r));

  console.log(`CSV file: ${csvPath}`);
  console.log(`CSV rows validated: ${targets.size}`);
  console.log(`Total Firestore member docs: ${membersSnap.size}`);
  console.log(`Matched registrations: ${matchedRegs.size}`);
  console.log(`Pending doc updates (gender field only): ${pendingUpdates.length}`);
  if (unmatchedCsv.length > 0) {
    console.log(`Unmatched CSV registrations (${unmatchedCsv.length}):`, unmatchedCsv);
  }

  if (!shouldApply) {
    console.log('\n[DRY RUN] No database writes performed. Re-run with --apply to write ONLY the gender field.');
    return;
  }

  const CHUNK_SIZE = 400;
  let updatedCount = 0;
  for (let i = 0; i < pendingUpdates.length; i += CHUNK_SIZE) {
    const chunk = pendingUpdates.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    for (const item of chunk) {
      batch.update(item.ref, { gender: item.to });
    }
    await batch.commit();
    updatedCount += chunk.length;
  }

  console.log(`\n[APPLIED] Updated strictly the \`gender\` field on ${updatedCount} Firestore member doc(s).`);
}

main().catch((err) => {
  console.error('\n[ERROR]', err.message || err);
  process.exit(1);
});

