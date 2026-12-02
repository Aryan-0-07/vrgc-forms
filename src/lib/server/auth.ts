import { NextResponse } from 'next/server';
import { adminAuth, adminDb, hasAdminCredentials } from '@/lib/firebase-admin';
import { SERVER_CONFIG } from '@/lib/server/config';
import type { DecodedIdToken } from 'firebase-admin/auth';

if (typeof window !== 'undefined') {
  throw new Error('Server auth utilities must only be executed in server-side environments.');
}

export interface AuthenticatedUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  token: DecodedIdToken;
}

/**
 * Extracts the Bearer token from a Request or Headers instance.
 * Rejects any format other than "Bearer <token>".
 */
export function extractBearerToken(requestOrHeaders: Request | Headers): string | null {
  const headers = requestOrHeaders instanceof Request ? requestOrHeaders.headers : requestOrHeaders;
  const authHeader = headers.get('authorization') || headers.get('Authorization');

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.substring(7).trim();
  return token || null;
}

/**
 * Cryptographically verifies a Firebase ID token using the Firebase Admin SDK.
 * Rejects expired, invalid, or forged tokens.
 */
export async function verifyIdToken(token: string): Promise<AuthenticatedUser> {
  const decoded = await adminAuth.verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email ? decoded.email.toLowerCase().trim() : null,
    emailVerified: Boolean(decoded.email_verified),
    token: decoded,
  };
}

/**
 * Authenticates an incoming Next.js API request by validating the Firebase ID token
 * in the Authorization header. Returns the trusted AuthenticatedUser or a 401 NextResponse.
 */
export async function authenticateRequest(
  request: Request
): Promise<{ user: AuthenticatedUser; errorResponse: null } | { user: null; errorResponse: NextResponse }> {
  const token = extractBearerToken(request);

  if (!token) {
    return {
      user: null,
      errorResponse: NextResponse.json(
        { success: false, error: 'Unauthorized: Missing or invalid Authorization Bearer header' },
        { status: 401 }
      ),
    };
  }

  try {
    const user = await verifyIdToken(token);
    return { user, errorResponse: null };
  } catch (err: any) {
    const code = err?.code || '';
    let errorMessage = 'Unauthorized: Invalid authentication credentials';

    if (code === 'auth/id-token-expired') {
      errorMessage = 'Unauthorized: Authentication token has expired';
    } else if (code === 'auth/argument-error') {
      errorMessage = 'Unauthorized: Invalid token format';
    }

    return {
      user: null,
      errorResponse: NextResponse.json(
        { success: false, error: errorMessage },
        { status: 401 }
      ),
    };
  }
}

/**
 * Checks whether an authenticated user email holds Admin / Technical permissions
 * required for Member Roster management operations.
 */
export async function isAuthorizedMemberAdmin(email: string | null): Promise<boolean> {
  if (!email) return false;
  const normalized = email.toLowerCase().trim();

  if (SERVER_CONFIG.SUPER_ADMIN_EMAILS.some((e) => e.toLowerCase().trim() === normalized)) {
    return true;
  }

  if (!hasAdminCredentials()) {
    return false;
  }

  try {
    const superDoc = await adminDb.collection('super_admins').doc(normalized).get();
    if (superDoc.exists) return true;

    const adminDoc = await adminDb.collection('admins').doc(normalized).get();
    if (adminDoc.exists) return true;

    const roleDoc = await adminDb.collection('roles').doc(normalized).get();
    if (roleDoc.exists) {
      const userRole = roleDoc.data()?.role;
      if (userRole && ['admin', 'super admin', 'super administrator', 'technical'].includes(userRole.toLowerCase())) {
        return true;
      }
    }
  } catch (err) {
    console.warn('[Member Admin Auth] Verification warning:', err);
  }

  return false;
}
