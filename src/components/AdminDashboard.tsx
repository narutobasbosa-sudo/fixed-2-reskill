import { Download, Play, RefreshCw, Search } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ApiError, apiRequest } from '../lib/api';
import type { AdminAnalytics, BackgroundJob, PaginationMeta, UserProfile, UserRole } from '../types';

export const AdminDashboard: React.FC = () => {
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userPagination, setUserPagination] = useState<PaginationMeta>({ page: 1, limit: 8, total: 0, totalPages: 1 });
  const [userSearch, setUserSearch] = useState('');
  const [userPage, setUserPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [jobMessage, setJobMessage] = useState<string | null>(null);
  const [triggering, setTriggering] = useState(false);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [analyticsData, jobsData, usersData] = await Promise.all([
        apiRequest<AdminAnalytics>('/admin/analytics'),
        apiRequest<{ jobs: BackgroundJob[] }>('/admin/jobs'),
        apiRequest<{ items: UserProfile[]; pagination: PaginationMeta }>(
          `/admin/users?page=${userPage}&limit=8&search=${encodeURIComponent(userSearch)}`,
        ),
      ]);
      setAnalytics(analyticsData);
      setJobs(jobsData.jobs);
      setUsers(usersData.items);
      setUserPagination(usersData.pagination);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load administrative dashboard');
    } finally {
      setLoading(false);
    }
  }, [userPage, userSearch]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const handleTriggerJob = async (jobType: 'ANALYTICS_EXPORT' | 'MATCH_DIGEST') => {
    setTriggering(true);
    setError(null);
    setJobMessage(null);
    try {
      await apiRequest('/admin/jobs/trigger', {
        method: 'POST',
        body: JSON.stringify({ jobType }),
      });
      setJobMessage(`Background job ${jobType} queued. Refreshing status...`);
      setTimeout(() => {
        loadAdminData();
      }, 250);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not trigger background job');
    } finally {
      setTriggering(false);
    }
  };

  const handleRoleChange = async (userId: number, role: UserRole) => {
    setError(null);
    try {
      await apiRequest(`/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await loadAdminData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update user role');
    }
  };

  const handleDownloadJobJson = (job: BackgroundJob) => {
    const blob = new Blob([job.payload_json || '{}'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reskill-${job.job_type.toLowerCase()}-${job.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Admin Analytics &amp; Governance</h1>
          <p className="text-sm text-slate-600 mt-1">
            Platform skill supply-demand telemetry, role governance, and asynchronous background job execution.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAdminData}
          className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer w-fit"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {jobMessage && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {jobMessage}
        </div>
      )}

      {/* KPI Strip */}
      {analytics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Registered Accounts</p>
            <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {analytics.totals.totalUsers}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {analytics.totals.totalStudents} active students
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Skill Exchanges</p>
            <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {analytics.totals.totalExchanges}
            </p>
            <p className="mt-1 text-xs text-teal-700 font-medium tabular-nums">
              {analytics.totals.completedExchanges} completed · {analytics.totals.activeExchanges} active
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Peer Review Average</p>
            <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {analytics.totals.averageRating.toFixed(1)} / 5.0
            </p>
            <p className="mt-1 text-xs text-slate-500">Verified completed swaps</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">Open Moderation Tickets</p>
            <p className="mt-1.5 text-2xl font-bold text-slate-900 font-mono tabular-nums">
              {analytics.totals.openReports}
            </p>
            <p className="mt-1 text-xs text-slate-500">Awaiting moderator triage</p>
          </div>
        </div>
      )}

      {/* Charts Grid */}
      {analytics && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-1">Skill Supply vs. Demand by Category</h2>
            <p className="text-xs text-slate-500 mb-4">
              Comparison of skills offered to teach versus skills requested by students.
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.skillsByCategory}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar dataKey="offered" name="Offered (Teachers)" fill="#0f766e" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="wanted" name="Wanted (Learners)" fill="#0284c7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-1">Exchange Lifecycle Distribution</h2>
            <p className="text-xs text-slate-500 mb-4">
              Breakdown of swap proposals by current workflow state.
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.exchangesByStatus}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="status" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip />
                  <Bar dataKey="count" name="Exchanges" fill="#0f172a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {/* Background Job Queue */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">Background Job Queue</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Execute asynchronous analytics exports or dispatch weekly match digest notifications.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={triggering}
              onClick={() => handleTriggerJob('ANALYTICS_EXPORT')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run Analytics Export</span>
            </button>
            <button
              type="button"
              disabled={triggering}
              onClick={() => handleTriggerJob('MATCH_DIGEST')}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Dispatch Match Digest</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-3">Job ID</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Summary</th>
                <th className="py-2.5 px-3">Triggered By</th>
                <th className="py-2.5 px-3 text-right">Output</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td className="py-2.5 px-3 font-mono text-xs text-slate-500 tabular-nums">#{job.id}</td>
                  <td className="py-2.5 px-3 font-mono text-xs font-medium text-slate-900">{job.job_type}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`text-xs font-semibold ${
                        job.status === 'COMPLETED'
                          ? 'text-emerald-700'
                          : job.status === 'FAILED'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {job.status}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-xs text-slate-700">{job.result_summary}</td>
                  <td className="py-2.5 px-3 text-xs text-slate-600">{job.triggeredByName}</td>
                  <td className="py-2.5 px-3 text-right">
                    {job.status === 'COMPLETED' && (
                      <button
                        type="button"
                        onClick={() => handleDownloadJobJson(job)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>JSON</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* User Directory & RBAC Role Assignment */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">User Directory &amp; Role Assignment</h2>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={userSearch}
              onChange={(e) => {
                setUserSearch(e.target.value);
                setUserPage(1);
              }}
              placeholder="Filter users..."
              aria-label="Filter users"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Loading directory...</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Email</th>
                  <th className="py-2.5 px-3">University</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Assigned Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{u.name}</td>
                    <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{u.email}</td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">{u.university || '—'}</td>
                    <td className="py-2.5 px-3 text-xs font-semibold text-slate-700">{u.status}</td>
                    <td className="py-2.5 px-3">
                      <select
                        value={u.role}
                        aria-label={`Role for ${u.name}`}
                        onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                        className="min-h-[34px] px-2.5 py-1 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="STUDENT">STUDENT</option>
                        <option value="MODERATOR">MODERATOR</option>
                        <option value="ADMIN">ADMIN</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {userPagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-slate-500 tabular-nums">
            <span>
              Page {userPagination.page} of {userPagination.totalPages} ({userPagination.total} users)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={userPagination.page <= 1}
                onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={userPagination.page >= userPagination.totalPages}
                onClick={() => setUserPage((p) => Math.min(userPagination.totalPages, p + 1))}
                className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
