"use client";

import React, { useState, useEffect } from 'react';
import { collection, getDocs, doc, setDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';

interface CodeHeistMember {
  name: string;
  regNumber: string;
  email: string;
  present?: boolean;
}

interface CodeHeistDoc {
  ticketId: string;
  ticketType: 'SOLO' | 'DUO' | 'SQUAD';
  members: CodeHeistMember[];
}

interface AllottedMember {
  name: string;
  regNumber: string;
  email: string;
  originType: 'SOLO' | 'DUO';
}

interface AllottedSquad {
  squadId: string;
  squadName: string;
  tableNumber: string;
  slotTime: string;
  members: AllottedMember[];
}

interface SquadAllotmentModalProps {
  onClose: () => void;
}

export default function SquadAllotmentModal({ onClose }: SquadAllotmentModalProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [squads, setSquads] = useState<AllottedSquad[]>([]);
  const [presentCount, setPresentCount] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const generateAllotments = async () => {
    setLoading(true);
    setStatusMsg(null);
    try {
      const snap = await getDocs(collection(db, 'code_heist_passholders'));
      const duos: AllottedMember[][] = [];
      const solos: AllottedMember[] = [];

      snap.forEach((d) => {
        const data = d.data() as CodeHeistDoc;
        if (data.ticketType === 'SQUAD') return;

        const presentMembers = (data.members || []).filter((m) => m.present);
        if (presentMembers.length === 0) return;

        if (data.ticketType === 'DUO' && presentMembers.length === 2) {
          duos.push(
            presentMembers.map((m) => ({
              name: m.name,
              regNumber: m.regNumber,
              email: m.email,
              originType: 'DUO',
            }))
          );
        } else {
          presentMembers.forEach((m) => {
            solos.push({
              name: m.name,
              regNumber: m.regNumber,
              email: m.email,
              originType: data.ticketType === 'DUO' ? 'DUO' : 'SOLO',
            });
          });
        }
      });

      const totalPresent = duos.reduce((acc, g) => acc + g.length, 0) + solos.length;
      setPresentCount(totalPresent);

      // Build 5-player squads: place Duos first, then fill with Solos
      const built: AllottedSquad[] = [];
      let current: AllottedMember[] = [];

      const flushSquad = () => {
        if (current.length === 0) return;
        const num = String(built.length + 1).padStart(2, '0');
        built.push({
          squadId: `CH-SQUAD-${num}`,
          squadName: `Vault Breakers #${num}`,
          tableNumber: `TABLE A-${num}`,
          slotTime: '15:45 IST',
          members: current,
        });
        current = [];
      };

      for (const duo of duos) {
        if (current.length + duo.length > 5) {
          while (current.length < 5 && solos.length > 0) {
            current.push(solos.shift()!);
          }
          flushSquad();
        }
        current.push(...duo);
        if (current.length === 5) flushSquad();
      }

      while (solos.length > 0) {
        current.push(solos.shift()!);
        if (current.length === 5) flushSquad();
      }
      flushSquad();

      setSquads(built);
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to load passholders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    generateAllotments();
  }, []);

  const handleSaveToFirestore = async () => {
    if (squads.length === 0) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      for (const sq of squads) {
        await setDoc(doc(db, 'code_heist_squads', sq.squadId), sq, { merge: true });
      }
      setStatusMsg(`Saved ${squads.length} squad(s) to Firestore (code_heist_squads).`);
    } catch (err: unknown) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save squads.');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadCsv = () => {
    const rows = [
      ['Squad ID', 'Squad Name', 'Table', 'Slot', 'Member Name', 'Reg Number', 'Email', 'Origin'],
    ];
    for (const sq of squads) {
      for (const m of sq.members) {
        rows.push([
          sq.squadId,
          sq.squadName,
          sq.tableNumber,
          sq.slotTime,
          m.name,
          m.regNumber,
          m.email,
          m.originType,
        ]);
      }
    }
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'code_heist_squad_allotment.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-[#0e041a] border border-amber-500/35 p-6 shadow-2xl text-white">
        <div className="flex items-center justify-between border-b border-white/10 pb-4 mb-5">
          <div>
            <h2 className="text-lg font-black tracking-tight">Code Heist Squad Allotment</h2>
            <p className="text-xs text-slate-400">
              Auto-groups present Solo &amp; Duo attendees into 5-player squads.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-sm font-bold px-2 py-1"
          >
            ✕
          </button>
        </div>

        {statusMsg && (
          <div className="mb-4 p-3 rounded-xl text-xs font-medium bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">
            {statusMsg}
          </div>
        )}

        {loading ? (
          <p className="text-sm text-slate-400 py-8 text-center">Loading present Solo &amp; Duo attendees...</p>
        ) : squads.length === 0 ? (
          <p className="text-sm text-amber-300 py-6 text-center">
            No present Solo or Duo attendees found yet. Mark attendance via QR Scanner first.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between mb-4 text-xs font-mono text-slate-300">
              <span>PRESENT SOLO/DUO PLAYERS: {presentCount}</span>
              <span>GENERATED SQUADS: {squads.length}</span>
            </div>

            <div className="space-y-3 mb-6">
              {squads.map((sq) => (
                <div key={sq.squadId} className="p-3.5 rounded-xl bg-black/45 border border-white/10">
                  <div className="flex items-center justify-between mb-2">
                    <strong className="text-sm text-emerald-400">{sq.squadName}</strong>
                    <span className="text-xs font-mono text-amber-300">{sq.tableNumber}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {sq.members.map((m) => (
                      <div
                        key={m.regNumber}
                        className="text-xs font-mono text-slate-200 bg-white/5 px-2.5 py-1.5 rounded flex justify-between"
                      >
                        <span>{m.name} ({m.regNumber})</span>
                        <span className="text-slate-400">{m.originType}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleSaveToFirestore}
                disabled={saving}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Allotments to Firestore'}
              </button>
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs uppercase tracking-wider cursor-pointer"
              >
                Download CSV
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
