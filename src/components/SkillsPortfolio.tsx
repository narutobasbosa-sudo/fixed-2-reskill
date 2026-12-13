import { Download, FileText, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, apiRequest, fetchProtectedBlob } from '../lib/api';
import type { CatalogSkill, PortfolioUpload, UserSkillEntry } from '../types';

export const SkillsPortfolio: React.FC = () => {
  const [catalog, setCatalog] = useState<CatalogSkill[]>([]);
  const [mySkills, setMySkills] = useState<UserSkillEntry[]>([]);
  const [uploads, setUploads] = useState<PortfolioUpload[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add skill form state
  const [skillId, setSkillId] = useState<number>(0);
  const [type, setType] = useState<'OFFER' | 'WANT'>('OFFER');
  const [proficiency, setProficiency] = useState<'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED' | 'EXPERT'>('INTERMEDIATE');
  const [notes, setNotes] = useState('');
  const [addingSkill, setAddingSkill] = useState(false);

  // Upload portfolio state
  const [uploadSkillId, setUploadSkillId] = useState<number>(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catData, myData, uploadData] = await Promise.all([
        apiRequest<{ skills: CatalogSkill[] }>('/skills'),
        apiRequest<{ skills: UserSkillEntry[] }>('/skills/my'),
        apiRequest<{ uploads: PortfolioUpload[] }>('/uploads/my'),
      ]);
      setCatalog(catData.skills);
      setMySkills(myData.skills);
      setUploads(uploadData.uploads);
      if (catData.skills.length > 0) {
        setSkillId((prev) => prev || catData.skills[0].id);
        setUploadSkillId((prev) => prev || catData.skills[0].id);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load skill profile');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAddSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillId) return;
    setAddingSkill(true);
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/skills/my', {
        method: 'POST',
        body: JSON.stringify({ skillId, type, proficiency, notes }),
      });
      setNotes('');
      setFeedback('Skill added to your exchange profile.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not add skill');
    } finally {
      setAddingSkill(false);
    }
  };

  const handleDeleteSkill = async (userSkillId: number) => {
    setError(null);
    try {
      await apiRequest(`/skills/my/${userSkillId}`, { method: 'DELETE' });
      setMySkills((prev) => prev.filter((s) => s.userSkillId !== userSkillId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not remove skill');
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !uploadSkillId) {
      setError('Choose a skill and a file (PDF, PNG, JPG, WEBP, or TXT) to upload.');
      return;
    }

    setUploading(true);
    setError(null);
    setFeedback(null);
    try {
      const formData = new FormData();
      formData.append('skillId', String(uploadSkillId));
      formData.append('file', selectedFile);
      await apiRequest('/uploads/portfolio', {
        method: 'POST',
        isFormData: true,
        body: formData,
      });
      setSelectedFile(null);
      setFeedback('Portfolio proof uploaded and queued for moderator review.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Portfolio upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadFile = async (upload: PortfolioUpload) => {
    try {
      const blob = await fetchProtectedBlob(`/uploads/portfolio/${upload.id}/file`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = upload.originalName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not download file');
    }
  };

  const offers = mySkills.filter((s) => s.type === 'OFFER');
  const wants = mySkills.filter((s) => s.type === 'WANT');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">My Skills &amp; Portfolio</h1>
        <p className="text-sm text-slate-600 mt-1">
          Define what you can teach and what you want to learn, and attach proof samples for moderator verification.
        </p>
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

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Add Skill & Upload Portfolio Forms */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Add Offered or Wanted Skill</h2>
            <form onSubmit={handleAddSkill} className="space-y-3.5">
              <div>
                <label htmlFor="add-skill-select" className="block text-xs font-semibold text-slate-700 mb-1">
                  Catalog Skill
                </label>
                <select
                  id="add-skill-select"
                  value={skillId}
                  onChange={(e) => setSkillId(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {catalog.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.categoryName})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="add-skill-type" className="block text-xs font-semibold text-slate-700 mb-1">
                    Direction
                  </label>
                  <select
                    id="add-skill-type"
                    value={type}
                    onChange={(e) => setType(e.target.value as 'OFFER' | 'WANT')}
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="OFFER">I Can Teach (Offer)</option>
                    <option value="WANT">I Want to Learn</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="add-skill-level" className="block text-xs font-semibold text-slate-700 mb-1">
                    Proficiency
                  </label>
                  <select
                    id="add-skill-level"
                    value={proficiency}
                    onChange={(e) =>
                      setProficiency(e.target.value as 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED' | 'EXPERT')
                    }
                    className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="BEGINNER">Beginner</option>
                    <option value="INTERMEDIATE">Intermediate</option>
                    <option value="ADVANCED">Advanced</option>
                    <option value="EXPERT">Expert</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="add-skill-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                  Syllabus or Learning Goal
                </label>
                <textarea
                  id="add-skill-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Describe topics you can cover or your target learning milestone."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={addingSkill}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{addingSkill ? 'Saving...' : 'Add to Profile'}</span>
              </button>
            </form>
          </section>

          {/* Portfolio File Upload */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Upload Skill Proof</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Max 5 MB · Supported formats: PDF, PNG, JPEG, WEBP, TXT
              </p>
            </div>
            <form onSubmit={handleUpload} className="space-y-3.5">
              <div>
                <label htmlFor="upload-skill-select" className="block text-xs font-semibold text-slate-700 mb-1">
                  Associated Skill
                </label>
                <select
                  id="upload-skill-select"
                  value={uploadSkillId}
                  onChange={(e) => setUploadSkillId(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {catalog.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="portfolio-file-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  Portfolio File
                </label>
                <input
                  id="portfolio-file-input"
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  className="block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50 file:text-slate-700 hover:file:bg-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={uploading}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>{uploading ? 'Uploading...' : 'Upload Proof Document'}</span>
              </button>
            </form>
          </section>
        </div>

        {/* Right: Current Offered/Wanted Skills + Uploaded Documents */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-4">Skills I Teach ({offers.length})</h2>
            {loading ? (
              <p className="text-sm text-slate-500">Loading skills...</p>
            ) : offers.length === 0 ? (
              <p className="text-sm text-slate-500">No teaching skills listed yet. Add one on the left to appear in reciprocal matches.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {offers.map((item) => (
                  <li key={item.userSkillId} className="py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{item.skillName}</span>
                        {item.verified && (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-teal-700">
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {item.categoryName} · {item.proficiency}
                      </p>
                      {item.notes && <p className="text-sm text-slate-600 mt-1">{item.notes}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteSkill(item.userSkillId)}
                      aria-label={`Remove ${item.skillName}`}
                      className="p-2 text-slate-400 hover:text-red-700 rounded-lg cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-4">Skills I Want to Learn ({wants.length})</h2>
            {loading ? (
              <p className="text-sm text-slate-500">Loading skills...</p>
            ) : wants.length === 0 ? (
              <p className="text-sm text-slate-500">No learning goals listed yet.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {wants.map((item) => (
                  <li key={item.userSkillId} className="py-3 flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <span className="text-sm font-semibold text-slate-900">{item.skillName}</span>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {item.categoryName} · Target starting from {item.proficiency}
                      </p>
                      {item.notes && <p className="text-sm text-slate-600 mt-1">{item.notes}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteSkill(item.userSkillId)}
                      aria-label={`Remove ${item.skillName}`}
                      className="p-2 text-slate-400 hover:text-red-700 rounded-lg cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900 mb-4">Uploaded Portfolio Documents ({uploads.length})</h2>
            {uploads.length === 0 ? (
              <p className="text-sm text-slate-500">No portfolio files uploaded yet.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {uploads.map((up) => (
                  <li key={up.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">{up.originalName}</p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {up.skillName} · {Math.max(1, Math.round(up.sizeBytes / 1024))} KB
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(up)}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
