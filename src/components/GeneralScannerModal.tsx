"use client";

import React, { useState } from 'react';
import { collection, doc, getDoc, getDocs, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { verifyAndAdmitTicket } from '@/lib/samvitya';
import CameraQrScanner from './CameraQrScanner';

interface CodeHeistMember {
  name: string;
  regNumber: string;
  email: string;
  present?: boolean;
}

interface CodeHeistDoc {
  ticketId: string;
  ticketType: 'SOLO' | 'DUO' | 'SQUAD';
  teamName?: string;
  leaderEmail: string;
  members: CodeHeistMember[];
  vtopTransactionId?: string;
}

interface GeneralScannerModalProps {
  onClose: () => void;
  userEmail?: string;
}

export default function GeneralScannerModal({ onClose, userEmail }: GeneralScannerModalProps) {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Code Heist member attendance state
  const [codeHeistTicket, setCodeHeistTicket] = useState<CodeHeistDoc | null>(null);
  const [savingAttendance, setSavingAttendance] = useState(false);

  const processDecodedText = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;

    setLoading(true);
    setStatusMsg(null);
    setCodeHeistTicket(null);

    try {
      let parsed: Record<string, unknown> | null = null;
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          parsed = null;
        }
      }

      const ticketIdCandidate =
        (parsed?.ticketId as string) ||
        (trimmed.startsWith('CH-2026-') ? trimmed : '');

      // 1. Check if it's a Code Heist ticket (by ticketId, JSON payload, verificationCode, or regNumber)
      let matchedCodeHeist: CodeHeistDoc | null = null;
      if (parsed?.event === 'CODE_HEIST_2026' || ticketIdCandidate.toUpperCase().startsWith('CH-2026-')) {
        const snap = await getDoc(doc(db, 'code_heist_passholders', ticketIdCandidate));
        if (snap.exists()) {
          const data = snap.data() as CodeHeistDoc;
          matchedCodeHeist = { ...data, ticketId: data.ticketId || snap.id };
        }
      } else if (trimmed.toUpperCase().startsWith('CH-') || /^[0-9]{2}[A-Z]{3}[0-9]{5}$/i.test(trimmed)) {
        const allSnap = await getDocs(collection(db, 'code_heist_passholders'));
        const needle = trimmed.toUpperCase();
        for (const d of allSnap.docs) {
          const data = d.data() as CodeHeistDoc & { verificationCode?: string };
          if (
            (data.ticketId || d.id).toUpperCase() === needle ||
            (data.verificationCode || '').toUpperCase() === needle ||
            (data.members || []).some((m) => (m.regNumber || '').toUpperCase() === needle)
          ) {
            matchedCodeHeist = { ...data, ticketId: data.ticketId || d.id };
            break;
          }
        }
      }

      if (matchedCodeHeist) {
        setCodeHeistTicket(matchedCodeHeist);
        setStatusMsg({
          text: `Loaded ${matchedCodeHeist.ticketType} pass (${matchedCodeHeist.ticketId}). Mark present members below.`,
          type: 'info',
        });
        setLoading(false);
        return;
      }

      if (parsed?.event === 'CODE_HEIST_2026' || ticketIdCandidate.toUpperCase().startsWith('CH-2026-')) {
        setStatusMsg({
          text: `Code Heist ticket "${ticketIdCandidate}" not found in code_heist_passholders.`,
          type: 'error',
        });
        setLoading(false);
        return;
      }

      // 2. Check if it's a GTA VI / Samvitya ticket
      const samvityaKey =
        (parsed?.tId as string) ||
        (parsed?.auth as string) ||
        (parsed?.usr as string) ||
        trimmed;

      const res = await verifyAndAdmitTicket(samvityaKey, userEmail || 'crew@vrgc.club');
      if (res.success) {
        setStatusMsg({
          text: `Admitted: ${res.message || samvityaKey}`,
          type: 'success',
        });
      } else {
        setStatusMsg({
          text: res.message || `Decoded QR: ${trimmed}`,
          type: 'info',
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to process QR code.';
      setStatusMsg({ text: msg, type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  const toggleMemberPresent = (idx: number) => {
    if (!codeHeistTicket) return;
    const updated = codeHeistTicket.members.map((m, i) =>
      i === idx ? { ...m, present: !m.present } : m
    );
    setCodeHeistTicket({ ...codeHeistTicket, members: updated });
  };

  const saveCodeHeistAttendance = async () => {
    if (!codeHeistTicket) return;
    setSavingAttendance(true);
    try {
      await updateDoc(doc(db, 'code_heist_passholders', codeHeistTicket.ticketId), {
        members: codeHeistTicket.members,
        checkedInAt: new Date().toISOString(),
        checkedInBy: userEmail || 'crew@vrgc.club',
      });
      const presentCount = codeHeistTicket.members.filter((m) => m.present).length;
      setStatusMsg({
        text: `Saved attendance for ${codeHeistTicket.ticketId}: ${presentCount}/${codeHeistTicket.members.length} present.`,
        type: 'success',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save attendance.';
      setStatusMsg({ text: msg, type: 'error' });
    } finally {
      setSavingAttendance(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/85 backdrop-blur-md p-0 sm:p-4">
      <div className="w-full max-w-xl max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-[#0e041a] border-t sm:border border-purple-500/35 p-5 sm:p-6 shadow-2xl text-white">
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5 mb-4">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-emerald-400">qr_code_scanner</span>
            <h2 className="text-lg font-black tracking-tight">QR Scanner</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10 text-base font-bold"
            aria-label="Close scanner"
          >
            ✕
          </button>
        </div>

        {/* Camera & Manual Input */}
        <div className="flex flex-col gap-3 mb-5">
          <button
            type="button"
            onClick={() => setCameraOpen(true)}
            className="w-full min-h-[52px] py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-[0_0_20px_rgba(16,185,129,0.3)]"
          >
            <span className="material-symbols-outlined text-xl">photo_camera</span>
            <span>Open Camera QR Scanner</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              processDecodedText(manualInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="Ticket ID (CH-ABHI) / Reg No / QR"
              className="flex-1 min-w-0 min-h-[48px] bg-black/50 border border-white/15 rounded-xl px-3.5 py-2.5 text-sm sm:text-xs font-mono text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={loading}
              className="min-h-[48px] px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 active:scale-[0.98] text-xs font-bold uppercase tracking-wider cursor-pointer shrink-0"
            >
              {loading ? '...' : 'Verify'}
            </button>
          </form>
        </div>

        {/* Status Message */}
        {statusMsg && (
          <div
            className={`mb-4 p-3 rounded-xl text-xs font-medium border ${
              statusMsg.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : statusMsg.type === 'error'
                ? 'bg-red-500/15 border-red-500/40 text-red-300'
                : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* Code Heist Member Attendance Popup */}
        {codeHeistTicket && (
          <div className="rounded-xl bg-black/50 border border-emerald-500/35 p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-400">
                  CODE HEIST &bull; {codeHeistTicket.ticketType} PASS
                </span>
                <h3 className="text-base font-bold text-white">
                  {codeHeistTicket.teamName || codeHeistTicket.members[0]?.name}
                </h3>
              </div>
              {codeHeistTicket.members.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setCodeHeistTicket({
                      ...codeHeistTicket,
                      members: codeHeistTicket.members.map((m) => ({ ...m, present: true })),
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-mono font-bold shrink-0 cursor-pointer"
                >
                  Mark All Present
                </button>
              )}
            </div>

            <div className="flex flex-col gap-2 mb-4">
              {codeHeistTicket.members.map((m, idx) => (
                <label
                  key={m.regNumber || idx}
                  className="flex items-center justify-between min-h-[54px] p-3 rounded-xl bg-white/5 border border-white/10 cursor-pointer hover:border-emerald-400/50 active:bg-white/10"
                >
                  <div className="min-w-0 pr-3">
                    <div className="text-sm font-semibold text-white truncate">{m.name}</div>
                    <div className="text-[11px] font-mono text-slate-400 truncate">
                      {m.regNumber} &bull; {m.email}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span
                      className={`text-[11px] font-mono font-bold ${
                        m.present ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {m.present ? 'PRESENT' : 'ABSENT'}
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(m.present)}
                      onChange={() => toggleMemberPresent(idx)}
                      className="w-5 h-5 accent-emerald-500"
                    />
                  </div>
                </label>
              ))}
            </div>

            <button
              type="button"
              onClick={saveCodeHeistAttendance}
              disabled={savingAttendance}
              className="w-full min-h-[48px] py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-bold text-xs uppercase tracking-wider cursor-pointer"
            >
              {savingAttendance ? 'Saving Attendance...' : 'Confirm & Save Attendance'}
            </button>
          </div>
        )}
      </div>

      {cameraOpen && (
        <CameraQrScanner
          onScanSuccess={(decoded) => {
            setCameraOpen(false);
            setManualInput(decoded);
            processDecodedText(decoded);
          }}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}
