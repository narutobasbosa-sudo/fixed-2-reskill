import { ArrowRight, BookOpen, CheckCircle2, Lock, Mail, MessageSquare, ShieldCheck, User as UserIcon } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { ApiError, apiRequest, setSessionTokens } from '../lib/api';
import type { UserProfile } from '../types';

interface LandingAuthProps {
  onAuthenticated: (user: UserProfile) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Student',
    name: 'Maya El-Sherif',
    email: 'student@reskill.edu',
    summary: 'Offers Photoshop · Wants Python',
  },
  {
    label: 'Moderator',
    name: 'Karim Adel',
    email: 'moderator@reskill.edu',
    summary: 'Reviews reports & verifies skills',
  },
  {
    label: 'Admin',
    name: 'Dr. Nadia Farid',
    email: 'admin@reskill.edu',
    summary: 'Analytics, RBAC & job runner',
  },
];

export const LandingAuth: React.FC<LandingAuthProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('student@reskill.edu');
  const [password, setPassword] = useState('ReskillDemo2026!');
  const [university, setUniversity] = useState('Cairo University');
  const [major, setMajor] = useState('Computer Science');
  const [bio, setBio] = useState('');
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const validation = useMemo(() => {
    const errors: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      errors.email = 'Enter a valid university or personal email address.';
    }
    if (password.length < 8) {
      errors.password = 'Password must be at least 8 characters.';
    }
    if (mode === 'register') {
      if (name.trim().length < 2) errors.name = 'Full name must be at least 2 characters.';
      if (university.trim().length < 2) errors.university = 'Enter your university or institution.';
      if (major.trim().length < 2) errors.major = 'Enter your field of study.';
    }
    return errors;
  }, [email, password, mode, name, university, major]);

  const handleDemoFill = (demoEmail: string) => {
    setMode('login');
    setEmail(demoEmail);
    setPassword('ReskillDemo2026!');
    setServerError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched({ name: true, email: true, password: true, university: true, major: true });
    if (Object.keys(validation).length > 0) return;

    setSubmitting(true);
    setServerError(null);
    try {
      const endpoint = mode === 'login' ? '/auth/login' : '/auth/register';
      const payload =
        mode === 'login'
          ? { email: email.trim(), password }
          : { name: name.trim(), email: email.trim(), password, university: university.trim(), major: major.trim(), bio: bio.trim() };

      const data = await apiRequest<{ accessToken: string; refreshToken: string; user: UserProfile }>(endpoint, {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify(payload),
      });

      setSessionTokens(data.accessToken, data.refreshToken);
      onAuthenticated(data.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
      } else {
        setServerError('Unable to reach the server. Please verify the connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated cleanly */}
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            ReSkill
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600" aria-label="Primary">
            <a href="#how-it-works" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#exchange-tracks" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Skill Tracks
            </a>
            <a href="#trust-safety" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Trust &amp; Safety
            </a>
            <a href="#auth-panel" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0">
              Demo Access
            </a>
          </nav>

          <div className="shrink-0">
            <a
              href="#auth-panel"
              className="inline-flex items-center justify-center min-h-[40px] px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              Sign In
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero & Interactive Auth Split */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            {/* Left Column: Editorial Headline + Photo */}
            <div className="lg:col-span-7 flex flex-col justify-between gap-6">
              <div>
                <p className="text-sm font-medium text-teal-700 mb-3">
                  Peer-to-Peer University Skill Exchange · Zero Tuition
                </p>
                <h1
                  className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12] max-w-2xl"
                  style={{ textWrap: 'balance' }}
                >
                  Trade the skills you mastered for the ones you want to learn next.
                </h1>
                <p className="mt-4 text-base sm:text-lg text-slate-600 max-w-2xl leading-relaxed">
                  A student who knows Adobe Photoshop pairs directly with a classmate who teaches Python. Match reciprocally, schedule focused sessions, verify portfolios, and collaborate in real time.
                </p>
              </div>

              <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-200 aspect-[16/9]">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_skill_exchange_1797171330463.jpg"
                    alt="Two university students collaborating over design software and Python notes in a sunlit campus library"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-slate-100 to-teal-50 flex flex-col items-center justify-center p-8 text-center">
                    <BookOpen className="w-10 h-10 text-teal-700 mb-3" />
                    <p className="text-base font-semibold text-slate-900">Campus Collaborative Learning</p>
                    <p className="text-sm text-slate-600 mt-1">Reciprocal 1-to-1 skill mentoring across disciplines</p>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Sign In / Create Account Panel */}
            <div id="auth-panel" className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4 mb-6">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">
                      {mode === 'login' ? 'Sign in to ReSkill' : 'Create Student Account'}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {mode === 'login'
                        ? 'Access matchmaking, live chat, and role consoles'
                        : 'Register as a student to offer and request skills'}
                    </p>
                  </div>
                  <div className="flex items-center p-1 bg-slate-100 rounded-lg shrink-0" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'login'}
                      onClick={() => {
                        setMode('login');
                        setServerError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        mode === 'login' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mode === 'register'}
                      onClick={() => {
                        setMode('register');
                        setServerError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        mode === 'register' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Register
                    </button>
                  </div>
                </div>

                {serverError && (
                  <div
                    role="alert"
                    className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                  >
                    {serverError}
                  </div>
                )}

                <form onSubmit={handleSubmit} noValidate className="space-y-4">
                  {mode === 'register' && (
                    <div>
                      <label htmlFor="auth-name" className="block text-sm font-medium text-slate-700 mb-1">
                        Full Name
                      </label>
                      <div className="relative">
                        <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                        <input
                          id="auth-name"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                          placeholder="e.g. Nadia Mansour"
                          className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                        />
                      </div>
                      {touched.name && validation.name && (
                        <p className="mt-1 text-xs text-red-700">{validation.name}</p>
                      )}
                    </div>
                  )}

                  <div>
                    <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700 mb-1">
                      Academic or Personal Email
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="auth-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                        placeholder="student@reskill.edu"
                        className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                      />
                    </div>
                    {touched.email && validation.email && (
                      <p className="mt-1 text-xs text-red-700">{validation.email}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        id="auth-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onBlur={() => setTouched((t) => ({ ...t, password: true }))}
                        placeholder="Minimum 8 characters"
                        className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                      />
                    </div>
                    {touched.password && validation.password && (
                      <p className="mt-1 text-xs text-red-700">{validation.password}</p>
                    )}
                  </div>

                  {mode === 'register' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="auth-university" className="block text-sm font-medium text-slate-700 mb-1">
                          University
                        </label>
                        <input
                          id="auth-university"
                          type="text"
                          value={university}
                          onChange={(e) => setUniversity(e.target.value)}
                          onBlur={() => setTouched((t) => ({ ...t, university: true }))}
                          className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                        />
                        {touched.university && validation.university && (
                          <p className="mt-1 text-xs text-red-700">{validation.university}</p>
                        )}
                      </div>
                      <div>
                        <label htmlFor="auth-major" className="block text-sm font-medium text-slate-700 mb-1">
                          Major
                        </label>
                        <input
                          id="auth-major"
                          type="text"
                          value={major}
                          onChange={(e) => setMajor(e.target.value)}
                          onBlur={() => setTouched((t) => ({ ...t, major: true }))}
                          className="w-full min-h-[42px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                        />
                        {touched.major && validation.major && (
                          <p className="mt-1 text-xs text-red-700">{validation.major}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {mode === 'register' && (
                    <div>
                      <label htmlFor="auth-bio" className="block text-sm font-medium text-slate-700 mb-1">
                        Short Bio (Optional)
                      </label>
                      <textarea
                        id="auth-bio"
                        rows={2}
                        value={bio}
                        onChange={(e) => setBio(e.target.value)}
                        placeholder="Share what projects you enjoy building or teaching."
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-700 focus:border-teal-700"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <span>
                      {submitting
                        ? 'Authenticating...'
                        : mode === 'login'
                        ? 'Enter ReSkill Workspace'
                        : 'Create Account & Start Matching'}
                    </span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </form>
              </div>

              {/* Quick Demo Role Switcher */}
              <div className="mt-6 pt-5 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Evaluator Demo Credentials (Password: <span className="font-mono">ReskillDemo2026!</span>)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {DEMO_ACCOUNTS.map((acc) => {
                    const isSelected = email === acc.email && mode === 'login';
                    return (
                      <button
                        key={acc.email}
                        type="button"
                        onClick={() => handleDemoFill(acc.email)}
                        className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-teal-700 bg-teal-50/70'
                            : 'border-slate-200 hover:border-slate-300 bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900">{acc.label}</div>
                        <div className="text-[11px] text-slate-600 truncate">{acc.name}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Platform Proof Strip */}
          <div id="how-it-works" className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 bg-white border border-slate-200 rounded-xl p-6">
            <div>
              <p className="text-xs font-medium text-slate-500">01. Reciprocal Matchmaking</p>
              <p className="mt-1 text-base font-semibold text-slate-900">Bilateral Skill Pairing</p>
              <p className="mt-1 text-sm text-slate-600">
                Pairs students whose offered skills match another peer&apos;s wanted skills in both directions.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">02. Live Collaboration</p>
              <p className="mt-1 text-base font-semibold text-slate-900">WebSocket Messaging</p>
              <p className="mt-1 text-sm text-slate-600">
                Real-time exchange chat rooms and instant schedule updates without refreshing pages.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">03. Portfolio Trust</p>
              <p className="mt-1 text-base font-semibold text-slate-900">Moderator Verification</p>
              <p className="mt-1 text-sm text-slate-600">
                Students upload sample coursework files while moderators verify skill proficiency and resolve reports.
              </p>
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">04. Campus Governance</p>
              <p className="mt-1 text-base font-semibold text-slate-900">Analytics &amp; Background Jobs</p>
              <p className="mt-1 text-sm text-slate-600">
                Administrators track swap completion charts and trigger asynchronous analytics &amp; digest workers.
              </p>
            </div>
          </div>
        </section>

        {/* Skill Tracks & Trust Section */}
        <section id="exchange-tracks" className="border-t border-slate-200 bg-white py-12">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 md:grid-cols-2 gap-10">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">Active Campus Skill Tracks</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Students exchange practical competencies across software engineering, visual design, data modeling, architectural CAD, and technical writing without monetary barriers.
              </p>
              <dl className="mt-6 divide-y divide-slate-200 border-t border-b border-slate-200">
                <div className="py-3 flex items-center justify-between gap-4 text-sm">
                  <dt className="font-medium text-slate-900">Software &amp; AI</dt>
                  <dd className="text-slate-600">Python Programming · React &amp; TypeScript</dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4 text-sm">
                  <dt className="font-medium text-slate-900">Design &amp; Media</dt>
                  <dd className="text-slate-600">Adobe Photoshop · Figma UI/UX · Premiere Pro</dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4 text-sm">
                  <dt className="font-medium text-slate-900">Data &amp; Analytics</dt>
                  <dd className="text-slate-600">SQL &amp; Database Modeling · Data Visualization</dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4 text-sm">
                  <dt className="font-medium text-slate-900">Engineering &amp; Writing</dt>
                  <dd className="text-slate-600">AutoCAD Drafting · Technical Pitching</dd>
                </div>
              </dl>
            </div>

            <div id="trust-safety">
              <h2 className="text-2xl font-bold text-slate-900">Built-In Role Separation &amp; Safety</h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Every workflow enforces strict server-side role permissions across Student, Moderator, and Administrator accounts.
              </p>
              <div className="mt-6 space-y-4">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Student Workspace</p>
                    <p className="text-sm text-slate-600">Manage offered/wanted skills, discover bilateral swaps, chat live, and rate completed sessions.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Moderator Triage Queue</p>
                    <p className="text-sm text-slate-600">Review dispute tickets, verify student skill proof badges, and suspend non-compliant accounts.</p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <MessageSquare className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Administrator Analytics &amp; Jobs</p>
                    <p className="text-sm text-slate-600">Inspect supply-demand charts, manage roles, and dispatch asynchronous export or digest jobs.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50 py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span>ReSkill Student Skill Exchange Platform</span>
          <span>Peer-to-Peer Academic Learning · Non-Monetary Barter System</span>
        </div>
      </footer>
    </div>
  );
};
