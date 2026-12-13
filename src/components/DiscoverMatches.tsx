import { ArrowLeftRight, ChevronLeft, ChevronRight, Search, Send, ShieldCheck, Star, X } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import type { CatalogSkill, PaginationMeta, SkillCategory, StudentMatchCard, UserSkillEntry } from '../types';

interface DiscoverMatchesProps {
  onExchangeCreated: () => void;
}

export const DiscoverMatches: React.FC<DiscoverMatchesProps> = ({ onExchangeCreated }) => {
  const [matches, setMatches] = useState<StudentMatchCard[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({ page: 1, limit: 6, total: 0, totalPages: 1 });
  const [categories, setCategories] = useState<SkillCategory[]>([]);
  const [myOffers, setMyOffers] = useState<UserSkillEntry[]>([]);
  const [allSkills, setAllSkills] = useState<CatalogSkill[]>([]);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [proficiency, setProficiency] = useState('all');
  const [matchType, setMatchType] = useState<'all' | 'reciprocal' | 'teaching' | 'learning'>('all');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failedAvatars, setFailedAvatars] = useState<Record<number, boolean>>({});

  // Propose Exchange Modal State
  const [selectedPeer, setSelectedPeer] = useState<StudentMatchCard | null>(null);
  const [offeredSkillId, setOfferedSkillId] = useState<number>(0);
  const [requestedSkillId, setRequestedSkillId] = useState<number>(0);
  const [proposedSchedule, setProposedSchedule] = useState('Tuesdays & Thursdays, 16:00–17:00');
  const [proposalMessage, setProposalMessage] = useState('');
  const [proposalError, setProposalError] = useState<string | null>(null);
  const [submittingProposal, setSubmittingProposal] = useState(false);
  const [proposalSuccess, setProposalSuccess] = useState<string | null>(null);

  const loadMetadata = useCallback(async () => {
    try {
      const [catalogData, mySkillsData] = await Promise.all([
        apiRequest<{ categories: SkillCategory[]; skills: CatalogSkill[] }>('/skills'),
        apiRequest<{ skills: UserSkillEntry[] }>('/skills/my'),
      ]);
      setCategories(catalogData.categories);
      setAllSkills(catalogData.skills);
      setMyOffers(mySkillsData.skills.filter((s) => s.type === 'OFFER'));
    } catch {
      // Handled gracefully
    }
  }, []);

  const loadMatches = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '6',
        search,
        category,
        proficiency,
        matchType,
      });
      const data = await apiRequest<{ items: StudentMatchCard[]; pagination: PaginationMeta }>(
        `/matches?${params.toString()}`,
      );
      setMatches(data.items);
      setPagination(data.pagination);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load student matches');
    } finally {
      setLoading(false);
    }
  }, [page, search, category, proficiency, matchType]);

  useEffect(() => {
    loadMetadata();
  }, [loadMetadata]);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  const openProposalModal = (peer: StudentMatchCard) => {
    setSelectedPeer(peer);
    setProposalError(null);
    const defaultOffered =
      peer.reciprocalPairs[0]?.youTeachId ||
      myOffers[0]?.skillId ||
      allSkills[0]?.id ||
      0;
    const defaultRequested =
      peer.reciprocalPairs[0]?.theyTeachId ||
      peer.offers[0]?.skillId ||
      allSkills[0]?.id ||
      0;
    setOfferedSkillId(defaultOffered);
    setRequestedSkillId(defaultRequested);
    setProposalMessage(
      `Hi ${peer.name.split(' ')[0]}, I would love to trade sessions with you on ReSkill!`,
    );
  };

  const handleProposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPeer) return;
    if (!offeredSkillId || !requestedSkillId) {
      setProposalError('Select both the skill you will teach and the skill you want to learn.');
      return;
    }
    if (proposedSchedule.trim().length < 3) {
      setProposalError('Provide a proposed schedule slot (at least 3 characters).');
      return;
    }
    if (proposalMessage.trim().length < 5) {
      setProposalError('Write a brief introduction message (at least 5 characters).');
      return;
    }

    setSubmittingProposal(true);
    setProposalError(null);
    try {
      await apiRequest('/exchanges', {
        method: 'POST',
        body: JSON.stringify({
          recipientId: selectedPeer.id,
          offeredSkillId,
          requestedSkillId,
          proposedSchedule: proposedSchedule.trim(),
          message: proposalMessage.trim(),
        }),
      });
      setSelectedPeer(null);
      setProposalSuccess(`Exchange proposal sent to ${selectedPeer.name}.`);
      onExchangeCreated();
    } catch (err) {
      setProposalError(err instanceof ApiError ? err.message : 'Could not submit exchange proposal');
    } finally {
      setSubmittingProposal(false);
    }
  };

  const offerOptions = myOffers.length > 0
    ? myOffers.map((o) => ({ id: o.skillId, name: o.skillName }))
    : allSkills.map((s) => ({ id: s.id, name: s.name }));

  const peerOfferOptions = selectedPeer && selectedPeer.offers.length > 0
    ? selectedPeer.offers.map((o) => ({ id: o.skillId, name: o.skillName }))
    : allSkills.map((s) => ({ id: s.id, name: s.name }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Discover Skill Matches</h1>
          <p className="text-sm text-slate-600 mt-1">
            Ranked by reciprocal skill overlap, verified competencies, and peer review ratings.
          </p>
        </div>
        <div className="text-sm text-slate-500 tabular-nums">
          {pagination.total} matching student{pagination.total === 1 ? '' : 's'}
        </div>
      </div>

      {proposalSuccess && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-4 text-sm text-emerald-900">
          <span>{proposalSuccess}</span>
          <button
            type="button"
            onClick={() => setProposalSuccess(null)}
            className="text-emerald-800 hover:text-emerald-950 p-1 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Multi-Criteria Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search skills, names, or universities (e.g. Python, Photoshop)..."
              aria-label="Search matches"
              className="w-full min-h-[40px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700"
            />
          </div>

          <div className="md:col-span-4">
            <select
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by skill category"
              className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-700"
            >
              <option value="all">All Skill Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.slug}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={proficiency}
              onChange={(e) => {
                setProficiency(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by teacher proficiency"
              className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-teal-700"
            >
              <option value="all">Any Proficiency</option>
              <option value="EXPERT">Expert</option>
              <option value="ADVANCED">Advanced</option>
              <option value="INTERMEDIATE">Intermediate</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              { id: 'all', label: 'All Peers' },
              { id: 'reciprocal', label: 'Reciprocal Swaps' },
              { id: 'learning', label: 'Can Teach Me' },
              { id: 'teaching', label: 'Needs My Skills' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setMatchType(tab.id);
                setPage(1);
              }}
              className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                matchType === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Populated / Loading / Empty States */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 animate-pulse">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-slate-200" />
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-slate-200 rounded w-1/2" />
                  <div className="h-3 bg-slate-100 rounded w-3/4" />
                </div>
              </div>
              <div className="h-12 bg-slate-100 rounded" />
              <div className="h-10 bg-slate-200 rounded" />
            </div>
          ))}
        </div>
      ) : matches.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-base font-semibold text-slate-900">No peers match your current filters</p>
          <p className="text-sm text-slate-600 mt-1">
            Try clearing your search query or switching to All Peers to browse the full campus directory.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCategory('all');
              setProficiency('all');
              setMatchType('all');
              setPage(1);
            }}
            className="mt-4 min-h-[40px] px-4 py-2 text-sm font-semibold text-teal-700 border border-teal-700 rounded-lg hover:bg-teal-50 cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {matches.map((peer) => {
            const initials = peer.name
              .split(' ')
              .map((n) => n[0])
              .slice(0, 2)
              .join('')
              .toUpperCase();
            const showAvatar = Boolean(peer.avatarUrl) && !failedAvatars[peer.id];

            return (
              <article
                key={peer.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-4">
                  {/* Card Header: Clean Avatar + Name + Unboxed Metadata */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {showAvatar ? (
                        <img
                          src={peer.avatarUrl}
                          alt={peer.name}
                          referrerPolicy="no-referrer"
                          onError={() => setFailedAvatars((prev) => ({ ...prev, [peer.id]: true }))}
                          className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-sm font-bold text-slate-700 shrink-0">
                          {initials}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h2 className="text-base font-bold text-slate-900 truncate">{peer.name}</h2>
                        <p className="text-xs text-slate-500 truncate">
                          {peer.university} · {peer.major}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-semibold text-teal-700 tabular-nums">
                        {peer.matchScore}% match
                      </div>
                      <div className="flex items-center justify-end gap-1 text-xs text-slate-500 tabular-nums mt-0.5">
                        <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" aria-hidden="true" />
                        <span>{peer.averageRating > 0 ? peer.averageRating.toFixed(1) : 'New'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{peer.completedExchanges} swaps</span>
                      </div>
                    </div>
                  </div>

                  {/* Reciprocal Highlight Strip (Hairline surface, no nested thick card) */}
                  {peer.reciprocalPairs.length > 0 && (
                    <div className="py-2.5 px-3 bg-teal-50/70 border border-teal-200/80 rounded-lg text-xs text-teal-950 flex items-center gap-2">
                      <ArrowLeftRight className="w-4 h-4 text-teal-700 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        Mutual Swap: <strong className="font-semibold">{peer.reciprocalPairs[0].youTeach}</strong> ↔{' '}
                        <strong className="font-semibold">{peer.reciprocalPairs[0].theyTeach}</strong>
                      </span>
                    </div>
                  )}

                  <p className="text-sm text-slate-600 line-clamp-2 leading-relaxed">{peer.bio}</p>

                  {/* Zero-Pill Metadata Lists for Offered & Wanted Skills */}
                  <div className="pt-3 border-t border-slate-100 space-y-2.5 text-xs">
                    <div>
                      <span className="font-semibold text-slate-500 block mb-1">Can Teach</span>
                      <div className="space-y-1">
                        {peer.offers.map((skill) => (
                          <div key={skill.userSkillId} className="flex items-center justify-between gap-2 text-slate-800">
                            <span className="font-medium truncate flex items-center gap-1.5">
                              {skill.skillName}
                              {skill.verified && (
                                <ShieldCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" aria-label="Moderator Verified" />
                              )}
                            </span>
                            <span className="text-slate-500 shrink-0 capitalize">
                              {skill.proficiency.toLowerCase()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100">
                      <span className="font-semibold text-slate-500 block mb-1">Wants to Learn</span>
                      <p className="text-slate-700 leading-relaxed">
                        {peer.wants.length > 0
                          ? peer.wants.map((w) => w.skillName).join(' · ')
                          : 'Open to interdisciplinary skill discovery'}
                      </p>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => openProposalModal(peer)}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  <span>Propose Skill Exchange</span>
                </button>
              </article>
            );
          })}
        </div>
      )}

      {/* Server-Side Pagination */}
      {pagination.totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-200 pt-4 text-sm">
          <span className="text-slate-600 tabular-nums">
            Page {pagination.page} of {pagination.totalPages} · {pagination.total} total peers
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
              className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Propose Exchange Modal */}
      {selectedPeer && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="propose-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 id="propose-modal-title" className="text-lg font-bold text-slate-900">
                  Propose Exchange with {selectedPeer.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedPeer.university} · {selectedPeer.major}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPeer(null)}
                aria-label="Close modal"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {proposalError && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
                {proposalError}
              </div>
            )}

            <form onSubmit={handleProposeSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="offer-skill-select" className="block text-xs font-semibold text-slate-700 mb-1">
                    Skill You Will Teach
                  </label>
                  <select
                    id="offer-skill-select"
                    value={offeredSkillId}
                    onChange={(e) => setOfferedSkillId(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {offerOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="request-skill-select" className="block text-xs font-semibold text-slate-700 mb-1">
                    Skill You Want to Learn
                  </label>
                  <select
                    id="request-skill-select"
                    value={requestedSkillId}
                    onChange={(e) => setRequestedSkillId(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {peerOfferOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="proposed-schedule-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Proposed Schedule Window
                </label>
                <input
                  id="proposed-schedule-input"
                  type="text"
                  value={proposedSchedule}
                  onChange={(e) => setProposedSchedule(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="proposal-message-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Introductory Note
                </label>
                <textarea
                  id="proposal-message-input"
                  rows={3}
                  value={proposalMessage}
                  onChange={(e) => setProposalMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedPeer(null)}
                  className="min-h-[40px] px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingProposal}
                  className="min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {submittingProposal ? 'Sending...' : 'Send Proposal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
