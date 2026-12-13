import { Calendar, CheckCircle2, Flag, MessageSquare, Send, Star, X } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import { wsClient } from '../lib/wsClient';
import type { ChatMessage, ExchangeItem, PaginationMeta, UserProfile } from '../types';

interface ExchangesWorkspaceProps {
  currentUser: UserProfile;
}

const STATUS_FILTERS = ['ALL', 'PENDING', 'ACCEPTED', 'COMPLETED', 'DECLINED'] as const;

export const ExchangesWorkspace: React.FC<ExchangesWorkspaceProps> = ({ currentUser }) => {
  const [exchanges, setExchanges] = useState<ExchangeItem[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({ page: 1, limit: 10, total: 0, totalPages: 1 });
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('ALL');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Real-time chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messageInput, setMessageInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Modals (Schedule Session, Review, Report)
  const [showSessionForm, setShowSessionForm] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('2026-12-18 16:00');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [meetingNotes, setMeetingNotes] = useState('');

  const [showReviewForm, setShowReviewForm] = useState(false);
  const [rating, setRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  const [showReportForm, setShowReportForm] = useState(false);
  const [reportReason, setReportReason] = useState('Unresponsive Schedule Proposal');
  const [reportDetails, setReportDetails] = useState('');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const loadExchanges = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ items: ExchangeItem[]; pagination: PaginationMeta }>(
        `/exchanges?status=${statusFilter}&limit=10`,
      );
      setExchanges(data.items);
      setPagination(data.pagination);
      setSelectedId((prev) => {
        if (prev && data.items.some((e) => e.id === prev)) return prev;
        return data.items[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load exchanges');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  const loadMessages = useCallback(async (exchangeId: number) => {
    setLoadingMessages(true);
    try {
      const data = await apiRequest<{ messages: ChatMessage[] }>(`/messages/${exchangeId}`);
      setMessages(data.messages);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    loadExchanges();
  }, [loadExchanges]);

  useEffect(() => {
    if (selectedId) {
      loadMessages(selectedId);
    } else {
      setMessages([]);
    }
  }, [selectedId, loadMessages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Subscribe to real-time WebSocket updates
  useEffect(() => {
    const unsubscribe = wsClient.subscribe((event) => {
      if (event.type === 'message:created') {
        if (event.exchangeId === selectedId) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === event.message.id)) return prev;
            return [...prev, event.message];
          });
        }
      } else if (event.type === 'exchange:created' || event.type === 'exchange:updated' || event.type === 'session:scheduled') {
        loadExchanges();
      }
    });
    return unsubscribe;
  }, [selectedId, loadExchanges]);

  const selectedExchange = exchanges.find((e) => e.id === selectedId) || null;

  const handleStatusChange = async (exchangeId: number, status: 'ACCEPTED' | 'DECLINED' | 'COMPLETED' | 'CANCELLED') => {
    setError(null);
    setActionFeedback(null);
    try {
      await apiRequest(`/exchanges/${exchangeId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setActionFeedback(`Exchange updated to ${status.toLowerCase()}.`);
      await loadExchanges();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update exchange status');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExchange || !messageInput.trim()) return;
    setSendingMsg(true);
    try {
      const data = await apiRequest<{ message: ChatMessage }>(`/messages/${selectedExchange.id}`, {
        method: 'POST',
        body: JSON.stringify({ body: messageInput.trim() }),
      });
      setMessageInput('');
      setMessages((prev) => {
        if (prev.some((m) => m.id === data.message.id)) return prev;
        return [...prev, data.message];
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send message');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleScheduleSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExchange) return;
    try {
      await apiRequest(`/exchanges/${selectedExchange.id}/sessions`, {
        method: 'POST',
        body: JSON.stringify({ scheduledAt, durationMinutes, meetingNotes }),
      });
      setShowSessionForm(false);
      setMeetingNotes('');
      setActionFeedback('Learning session scheduled.');
      await loadExchanges();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to schedule session');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExchange) return;
    try {
      await apiRequest(`/exchanges/${selectedExchange.id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({ rating, comment: reviewComment }),
      });
      setShowReviewForm(false);
      setReviewComment('');
      setActionFeedback('Peer review recorded.');
      await loadExchanges();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to submit review');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExchange) return;
    const otherUserId =
      selectedExchange.requester_id === currentUser.id
        ? selectedExchange.recipient_id
        : selectedExchange.requester_id;
    try {
      await apiRequest('/moderation/reports', {
        method: 'POST',
        body: JSON.stringify({
          reportedUserId: otherUserId,
          exchangeId: selectedExchange.id,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      setShowReportForm(false);
      setReportDetails('');
      setActionFeedback('Report submitted to the moderation team.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to submit report');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Exchanges &amp; Live Chat</h1>
          <p className="text-sm text-slate-600 mt-1">
            Manage swap proposals, schedule study sessions, and message peers in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'ALL' ? 'All' : st.charAt(0) + st.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {actionFeedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {actionFeedback}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading your skill exchanges...
        </div>
      ) : exchanges.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-base font-semibold text-slate-900">No exchanges found for this filter</p>
          <p className="text-sm text-slate-600 mt-1">
            Visit Discover Matches to propose a reciprocal skill swap with another student.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left List */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
            {exchanges.map((ex) => {
              const isRequester = ex.requester_id === currentUser.id;
              const partnerName = isRequester ? ex.recipientName : ex.requesterName;
              const partnerUni = isRequester ? ex.recipientUniversity : ex.requesterUniversity;
              const selected = ex.id === selectedId;

              const statusColor =
                ex.status === 'ACCEPTED'
                  ? 'text-teal-700'
                  : ex.status === 'COMPLETED'
                  ? 'text-emerald-700'
                  : ex.status === 'PENDING'
                  ? 'text-amber-700'
                  : 'text-slate-500';

              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => setSelectedId(ex.id)}
                  className={`w-full text-left p-4 transition-colors cursor-pointer ${
                    selected ? 'bg-teal-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 truncate">{partnerName}</span>
                    <span className={`text-xs font-semibold tabular-nums shrink-0 ${statusColor}`}>
                      {ex.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5 truncate">{partnerUni}</p>
                  <p className="text-xs text-slate-700 mt-2">
                    {ex.offeredSkillName} ↔ {ex.requestedSkillName}
                  </p>
                </button>
              );
            })}
            <div className="px-4 py-2.5 text-xs text-slate-500 bg-slate-50 tabular-nums">
              Showing {exchanges.length} of {pagination.total} exchange(s)
            </div>
          </div>

          {/* Right Detail + Real-Time Chat */}
          {selectedExchange && (
            <div className="lg:col-span-7 space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {selectedExchange.offeredSkillName} ↔ {selectedExchange.requestedSkillName}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      Proposed by {selectedExchange.requesterName} · To {selectedExchange.recipientName} · Status:{' '}
                      <strong className="text-slate-800">{selectedExchange.status}</strong>
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowReportForm(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-red-700 cursor-pointer shrink-0"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report Issue</span>
                  </button>
                </div>

                <div className="text-sm text-slate-700 space-y-1">
                  <p>
                    <span className="font-semibold text-slate-900">Proposed Schedule:</span>{' '}
                    {selectedExchange.proposed_schedule}
                  </p>
                  <p className="text-slate-600">{selectedExchange.message}</p>
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {selectedExchange.status === 'PENDING' &&
                    selectedExchange.recipient_id === currentUser.id && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleStatusChange(selectedExchange.id, 'ACCEPTED')}
                          className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                        >
                          Accept Proposal
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStatusChange(selectedExchange.id, 'DECLINED')}
                          className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-red-700 border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          Decline
                        </button>
                      </>
                    )}

                  {selectedExchange.status === 'PENDING' &&
                    selectedExchange.requester_id === currentUser.id && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(selectedExchange.id, 'CANCELLED')}
                        className="min-h-[38px] px-4 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                      >
                        Cancel Proposal
                      </button>
                    )}

                  {selectedExchange.status === 'ACCEPTED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowSessionForm(true)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>Schedule Session</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(selectedExchange.id, 'COMPLETED')}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Mark Completed</span>
                      </button>
                    </>
                  )}

                  {selectedExchange.status === 'COMPLETED' &&
                    !selectedExchange.reviews.some((r) => r.reviewerId === currentUser.id) && (
                      <button
                        type="button"
                        onClick={() => setShowReviewForm(true)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
                      >
                        <Star className="w-3.5 h-3.5" />
                        <span>Submit Peer Review</span>
                      </button>
                    )}
                </div>

                {/* Sessions & Reviews Summary */}
                {selectedExchange.sessions.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">Scheduled Sessions</h3>
                    <ul className="space-y-1.5 text-xs">
                      {selectedExchange.sessions.map((sess) => (
                        <li key={sess.id} className="flex items-center justify-between gap-2 text-slate-700">
                          <span>
                            <strong className="font-mono">{sess.scheduledAt}</strong> ({sess.durationMinutes} min) ·{' '}
                            {sess.meetingNotes || 'Skill session'}
                          </span>
                          <span className="font-medium text-teal-700">{sess.status}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedExchange.reviews.length > 0 && (
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">Peer Reviews</h3>
                    <ul className="space-y-1.5 text-xs">
                      {selectedExchange.reviews.map((rev) => (
                        <li key={rev.id} className="text-slate-700">
                          <span className="font-semibold text-amber-700 tabular-nums">{rev.rating}/5</span> · {rev.comment}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Real-Time WebSocket Messaging Box */}
              <section className="bg-white border border-slate-200 rounded-xl flex flex-col h-[360px]">
                <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-teal-700" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-slate-900">Exchange Chat</h3>
                  </div>
                  <span className="text-xs text-slate-500">Real-Time WebSocket Channel</span>
                </div>

                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {loadingMessages ? (
                    <p className="text-xs text-slate-500">Loading conversation...</p>
                  ) : messages.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      No messages yet. Start coordinating your skill swap schedule below.
                    </p>
                  ) : (
                    messages.map((msg) => {
                      const isMe = msg.senderId === currentUser.id;
                      return (
                        <div key={msg.id} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                          <span className="text-[11px] text-slate-500 mb-0.5">
                            {isMe ? 'You' : msg.senderName} ·{' '}
                            <span className="font-mono">{msg.createdAt.slice(11, 16) || msg.createdAt}</span>
                          </span>
                          <div
                            className={`max-w-[82%] px-3.5 py-2 rounded-xl text-sm ${
                              isMe
                                ? 'bg-teal-700 text-white'
                                : 'bg-slate-100 text-slate-900 border border-slate-200'
                            }`}
                          >
                            {msg.body}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                <form onSubmit={handleSendMessage} className="p-3 border-t border-slate-200 flex items-center gap-2">
                  <input
                    type="text"
                    value={messageInput}
                    onChange={(e) => setMessageInput(e.target.value)}
                    placeholder="Write a message to your exchange partner..."
                    aria-label="Chat message"
                    className="flex-1 min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700"
                  />
                  <button
                    type="submit"
                    disabled={sendingMsg || !messageInput.trim()}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send</span>
                  </button>
                </form>
              </section>
            </div>
          )}
        </div>
      )}

      {/* Schedule Session Modal */}
      {showSessionForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">Schedule Learning Session</h3>
              <button type="button" onClick={() => setShowSessionForm(false)} className="p-1 text-slate-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleScheduleSession} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Date &amp; Time</label>
                <input
                  type="text"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Duration (minutes)</label>
                <input
                  type="number"
                  min={15}
                  max={240}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Session Agenda</label>
                <textarea
                  rows={2}
                  value={meetingNotes}
                  onChange={(e) => setMeetingNotes(e.target.value)}
                  placeholder="Topics or exercises to prepare"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowSessionForm(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg cursor-pointer">
                  Confirm Session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {showReviewForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">Submit Peer Review</h3>
              <button type="button" onClick={() => setShowReviewForm(false)} className="p-1 text-slate-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitReview} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Rating (1–5)</label>
                <select
                  value={rating}
                  onChange={(e) => setRating(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={n}>
                      {n} Stars
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Feedback Comment</label>
                <textarea
                  rows={3}
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Share how well your peer taught and collaborated."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowReviewForm(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 rounded-lg cursor-pointer">
                  Post Review
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {showReportForm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">Report Exchange Issue</h3>
              <button type="button" onClick={() => setShowReportForm(false)} className="p-1 text-slate-500 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitReport} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Reason</label>
                <input
                  type="text"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Details</label>
                <textarea
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Describe the issue for the moderation team."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowReportForm(false)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-red-700 rounded-lg cursor-pointer">
                  Submit Report
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
