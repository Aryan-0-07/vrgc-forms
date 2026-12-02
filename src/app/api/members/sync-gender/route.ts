import { NextResponse } from 'next/server';
import { adminDb, hasAdminCredentials } from '@/lib/firebase-admin';
import { authenticateRequest, isAuthorizedMemberAdmin } from '@/lib/server/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { normalizeMemberGender, type MemberGender } from '@/lib/userUtils';

interface GenderSyncUpdateItem {
  registrationNumber: string;
  gender: string;
}

/**
 * Safely updates ONLY the `gender` field on existing documents in the `members`
 * collection matched by registration number. Never creates new docs and never
 * mutates any other field.
 */
export async function POST(req: Request) {
  try {
    const authResult = await authenticateRequest(req);
    if (authResult.errorResponse) {
      return authResult.errorResponse;
    }

    const callerEmail = authResult.user.email;
    const authorized = await isAuthorizedMemberAdmin(callerEmail);
    if (!authorized) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Only Administrators can update member roster fields.' },
        { status: 403 }
      );
    }

    if (!hasAdminCredentials()) {
      return NextResponse.json(
        { success: false, error: 'Firebase Admin credentials are not configured in this environment.' },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const rawUpdates: GenderSyncUpdateItem[] = Array.isArray(body?.updates) ? body.updates : [];

    if (rawUpdates.length === 0) {
      return NextResponse.json(
        { success: false, error: 'No gender updates provided.' },
        { status: 400 }
      );
    }

    if (rawUpdates.length > 2500) {
      return NextResponse.json(
        { success: false, error: 'Exceeded maximum batch limit of 2,500 updates per request.' },
        { status: 400 }
      );
    }

    const targetGenderByReg = new Map<string, MemberGender>();
    for (const item of rawUpdates) {
      const reg = String(item?.registrationNumber || '').toUpperCase().trim();
      const gender = normalizeMemberGender(item?.gender);
      if (!reg) continue;
      if (!gender) {
        return NextResponse.json(
          { success: false, error: `Invalid gender value for registration ${reg}. Expected Male or Female.` },
          { status: 400 }
        );
      }
      targetGenderByReg.set(reg, gender);
    }

    if (targetGenderByReg.size === 0) {
      return NextResponse.json(
        { success: false, error: 'No valid registration number / gender pairs found.' },
        { status: 400 }
      );
    }

    const membersSnap = await adminDb.collection('members').get();
    const docsToUpdate: Array<{ ref: FirebaseFirestore.DocumentReference; gender: MemberGender; reg: string }> = [];
    const matchedRegs = new Set<string>();

    membersSnap.forEach((docSnap) => {
      const data = docSnap.data() || {};
      const reg = String(
        data.registrationNumber || data['Registration Number'] || data.regNo || docSnap.id || ''
      )
        .toUpperCase()
        .trim();
      if (!reg) return;

      const desiredGender = targetGenderByReg.get(reg);
      if (!desiredGender) return;

      matchedRegs.add(reg);
      if (data.gender !== desiredGender) {
        docsToUpdate.push({ ref: docSnap.ref, gender: desiredGender, reg });
      }
    });

    const CHUNK_SIZE = 400;
    let updatedDocs = 0;

    for (let i = 0; i < docsToUpdate.length; i += CHUNK_SIZE) {
      const chunk = docsToUpdate.slice(i, i + CHUNK_SIZE);
      const batch = adminDb.batch();
      for (const entry of chunk) {
        batch.update(entry.ref, { gender: entry.gender });
      }
      await batch.commit();
      updatedDocs += chunk.length;
    }

    const unmatchedRegistrations = Array.from(targetGenderByReg.keys()).filter((reg) => !matchedRegs.has(reg));

    try {
      await adminDb.collection('admin_logs').add({
        action: 'SYNC_MEMBER_GENDER_CSV',
        actorEmail: callerEmail,
        timestamp: FieldValue.serverTimestamp(),
        createdAt: new Date().toISOString(),
        details: {
          submittedCount: targetGenderByReg.size,
          matchedRegistrations: matchedRegs.size,
          updatedDocs,
          unmatchedCount: unmatchedRegistrations.length,
        },
      });
    } catch (logErr) {
      console.warn('[Members Sync Gender API] Audit log insertion notice:', logErr);
    }

    return NextResponse.json({
      success: true,
      updatedDocs,
      matchedRegistrations: matchedRegs.size,
      unmatchedRegistrations,
      message: `Safely synced gender on ${updatedDocs} existing Firestore member document(s) without modifying any other fields.`,
    });
  } catch (err: any) {
    console.error('[Members Sync Gender API] Unhandled server error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to sync gender updates to database.' },
      { status: 500 }
    );
  }
}

