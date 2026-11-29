"use client";

import React, { useEffect, useState, useMemo } from 'react';
import { collection, getDocs, doc, updateDoc } from 'firebase/firestore';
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
  teamName?: string;
  leaderEmail: string;
  members: CodeHeistMember[];
  vtopTransactionId?: string;
  verificationCode?: string;
}

export default function CodeHeistEntriesManager() {
  const [entries, setEntries] = useState<CodeHeistDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<'ALL' | 'SOLO' | 'DUO' | 'SQUAD'>('ALL');

  const loadEntries = async () => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'code_heist_passholders'));
      const list: CodeHeistDoc[] = [];
      snap.forEach((d) => {
        const data = d.data() as CodeHeistDoc;
        list.push({ ...data, ticketId: data.ticketId || d.id });
      });
      setEntries(list);
    } catch (err) {
      console.error('Failed to load Code Heist entries:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEntries();
  }, []);

  const toggleMemberPresent = async (ticket: CodeHeistDoc, memberIdx: number) => {
    const updatedMembers = ticket.members.map((m, i) =>
      i === memberIdx ? { ...m, present: !m.present } : m
    );
    setEntries((prev) =>
      prev.map((e) => (e.ticketId === ticket.ticketId ? { ...e, members: updatedMembers } : e))
    );
    try {
      await updateDoc(doc(db, 'code_heist_passholders', ticket.ticketId), {
        members: updatedMembers,
      });
    } catch (err) {
      console.error('Failed to update attendance:', err);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (tierFilter !== 'ALL' && e.ticketType !== tierFilter) return false;
      if (!q) return true;
      return (
        e.ticketId.toLowerCase().includes(q) ||
        e.leaderEmail.toLowerCase().includes(q) ||
        (e.teamName || '').toLowerCase().includes(q) ||
        e.members.some(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.regNumber.toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q)
        )
      );
    });
  }, [entries, search, tierFilter]);

  return (
    <div className="space-y-6">
      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-[#130822]/90 border border-emerald-500/25 rounded-2xl p-4">
        <div className="flex items-center gap-2 flex-wrap">
          {(['ALL', 'SOLO', 'DUO', 'SQUAD'] as const).map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setTierFilter(tier)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-mono font-bold transition-all cursor-pointer ${
                tierFilter === tier
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white/5 text-slate-400 hover:text-white'
              }`}
            >
              {tier}
            </button>
          ))}
          <span className="text-xs font-mono text-slate-400 ml-2">
            Showing {filtered.length} / {entries.length}
          </span>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, reg no, email, ticket ID..."
            className="bg-black/50 border border-white/15 rounded-xl px-3.5 py-2 text-xs font-mono text-white w-full sm:w-64 focus:outline-none focus:border-emerald-400"
          />
          <button
            type="button"
            onClick={loadEntries}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-slate-400 py-8 text-center">Loading Code Heist registrations...</p>
      ) : filtered.length === 0 ? (
        <p className="text-sm text-slate-400 py-8 text-center">No matching Code Heist entries found.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((entry) => {
            const presentCount = entry.members.filter((m) => m.present).length;
            return (
              <div
                key={entry.ticketId}
                className="bg-[#130822]/90 border border-white/10 hover:border-emerald-500/40 rounded-2xl p-5 space-y-3 transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                          entry.ticketType === 'SQUAD'
                            ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                            : entry.ticketType === 'DUO'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {entry.ticketType}
                      </span>
                      <span className="text-xs font-mono text-slate-400">{entry.ticketId}</span>
                    </div>
                    <h3 className="text-base font-bold text-white mt-1">
                      {entry.teamName || entry.members[0]?.name}
                    </h3>
                  </div>

                  <span className="text-xs font-mono text-emerald-400 font-bold">
                    {presentCount}/{entry.members.length} PRESENT
                  </span>
                </div>

                <div className="space-y-1.5">
                  {entry.members.map((m, idx) => (
                    <div
                      key={m.regNumber || idx}
                      className="flex items-center justify-between bg-black/40 px-3 py-2 rounded-lg border border-white/5 text-xs"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-semibold text-slate-200 truncate">
                          {m.name} <span className="text-slate-400 font-mono">({m.regNumber})</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">{m.email}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleMemberPresent(entry, idx)}
                        className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold shrink-0 cursor-pointer ${
                          m.present
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : 'bg-white/5 text-slate-400 border border-white/10 hover:text-white'
                        }`}
                      >
                        {m.present ? 'PRESENT' : 'ABSENT'}
                      </button>
                    </div>
                  ))}
                </div>

                <div className="text-[11px] font-mono text-slate-500 pt-1 border-t border-white/5 flex justify-between">
                  <span>TXN: {entry.vtopTransactionId || 'N/A'}</span>
                  <span>CODE: {entry.verificationCode || 'N/A'}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
