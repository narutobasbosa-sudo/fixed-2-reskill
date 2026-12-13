import { CheckCircle2, ShieldAlert, ShieldCheck, UserCheck, UserX } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import type { ModerationReport, VerificationItem } from '../types';

export const ModerationConsole: React.FC = () => {
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [verifications, setVerifications] = useState<VerificationItem[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [activeReport, setActiveReport] = useState<ModerationReport | null>(null);
  const [resolutionStatus, setResolutionStatus] = useState<'IN_REVIEW' | 'RESOLVED' | 'DISMISSED'>('RESOLVED');
  const [resolutionNotes, setResolutionNotes] = useState('');

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<{ reports: ModerationReport[]; verifications: VerificationItem[] }>(
        `/moderation/reports?status=${statusFilter}`,
      );
      setReports(data.reports);
      setVerifications(data.verifications);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load moderation queue');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleResolveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReport) return;
    setError(null);
    try {
      await apiRequest(`/moderation/reports/${activeReport.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: resolutionStatus,
          resolutionNotes: resolutionNotes.trim() || 'Reviewed and actioned by moderation team.',
        }),
      });
      setActiveReport(null);
      setResolutionNotes('');
      setFeedback(`Report #${activeReport.id} updated to ${resolutionStatus}.`);
      await loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update report');
    }
  };

  const handleToggleUserStatus = async (userId: number, currentStatus: string) => {
    const nextStatus = currentStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setError(null);
    try {
      await apiRequest(`/moderation/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setFeedback(`Account #${userId} status changed to ${nextStatus}.`);
      await loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update account status');
    }
  };

  const handleToggleSkillVerify = async (userSkillId: number, currentVerified: boolean) => {
    setError(null);
    try {
      await apiRequest(`/moderation/user-skills/${userSkillId}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ verified: !currentVerified }),
      });
      setFeedback(`Skill verification updated.`);
      await loadQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update skill verification');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Moderation &amp; Verification Queue</h1>
          <p className="text-sm text-slate-600 mt-1">
            Review flagged student reports, enforce account conduct, and verify offered skill proficiency.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(['ALL', 'OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {feedback}
        </div>
      )}

      {/* Reports Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-900">User &amp; Exchange Reports</h2>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{reports.length} ticket(s)</span>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading moderation tickets...</div>
        ) : reports.length === 0 ? (
          <div className="p-8 text-sm text-slate-500 text-center">No moderation reports in this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">ID</th>
                  <th className="py-3 px-4">Reason &amp; Details</th>
                  <th className="py-3 px-4">Reported Student</th>
                  <th className="py-3 px-4">Reporter</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {reports.map((rep) => (
                  <tr key={rep.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">#{rep.id}</td>
                    <td className="py-3 px-4 max-w-xs">
                      <p className="font-semibold text-slate-900">{rep.reason}</p>
                      <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{rep.details}</p>
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-medium text-slate-900">{rep.reportedUserName}</p>
                      <p className="text-xs text-slate-500">Account: {rep.reportedUserStatus}</p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">{rep.reporterName}</td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-semibold ${
                          rep.status === 'OPEN'
                            ? 'text-red-700'
                            : rep.status === 'IN_REVIEW'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {rep.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveReport(rep);
                          setResolutionNotes(rep.resolution_notes || '');
                          setResolutionStatus('RESOLVED');
                        }}
                        className="min-h-[34px] px-3 py-1 text-xs font-semibold text-teal-700 border border-teal-700 rounded-lg hover:bg-teal-50 cursor-pointer"
                      >
                        Review
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleUserStatus(rep.reported_user_id, rep.reportedUserStatus)}
                        className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                      >
                        {rep.reportedUserStatus === 'SUSPENDED' ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Activate</span>
                          </>
                        ) : (
                          <>
                            <UserX className="w-3.5 h-3.5" />
                            <span>Suspend</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Inline Resolution Drawer / Form */}
      {activeReport && (
        <section className="bg-white border border-teal-700 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900">Resolve Report #{activeReport.id}: {activeReport.reason}</h3>
            <button type="button" onClick={() => setActiveReport(null)} className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer">
              Close
            </button>
          </div>
          <form onSubmit={handleResolveReport} className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
            <div className="md:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Decision</label>
              <select
                value={resolutionStatus}
                onChange={(e) => setResolutionStatus(e.target.value as 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED')}
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="IN_REVIEW">In Review</option>
                <option value="RESOLVED">Resolved</option>
                <option value="DISMISSED">Dismissed</option>
              </select>
            </div>
            <div className="md:col-span-7">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Moderator Resolution Notes</label>
              <input
                type="text"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="Document evidence reviewed or action taken..."
                className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                className="w-full min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg cursor-pointer"
              >
                Save Decision
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Skill Verification Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-700" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-900">Student Skill Proof Verification</h2>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{verifications.length} offered skill(s)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Offered Skill</th>
                <th className="py-3 px-4">Level</th>
                <th className="py-3 px-4">Evidence / Notes</th>
                <th className="py-3 px-4">Verification</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {verifications.map((item) => (
                <tr key={item.userSkillId} className="hover:bg-slate-50/70">
                  <td className="py-3 px-4">
                    <p className="font-medium text-slate-900">{item.userName}</p>
                    <p className="text-xs text-slate-500">{item.university}</p>
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-800">{item.skillName}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{item.proficiency}</td>
                  <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">{item.notes || '—'}</td>
                  <td className="py-3 px-4">
                    {item.verified ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verified
                      </span>
                    ) : (
                      <span className="text-xs font-medium text-amber-700">Pending Review</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleToggleSkillVerify(item.userSkillId, item.verified)}
                      className="min-h-[34px] px-3 py-1 text-xs font-semibold border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                    >
                      {item.verified ? 'Revoke' : 'Approve Badge'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
