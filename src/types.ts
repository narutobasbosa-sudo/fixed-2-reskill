export type UserRole = 'STUDENT' | 'MODERATOR' | 'ADMIN';

export interface UserProfile {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  university: string;
  major: string;
  bio: string;
  avatar_url?: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  created_at?: string;
}

export interface SkillCategory {
  id: number;
  name: string;
  slug: string;
  description: string;
}

export interface CatalogSkill {
  id: number;
  name: string;
  description: string;
  categoryId: number;
  categoryName: string;
  categorySlug: string;
}

export interface UserSkillEntry {
  userSkillId: number;
  skillId: number;
  skillName: string;
  categoryName: string;
  categorySlug: string;
  type: 'OFFER' | 'WANT';
  proficiency: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED' | 'EXPERT';
  notes: string;
  verified: boolean;
}

export interface StudentMatchCard {
  id: number;
  name: string;
  university: string;
  major: string;
  bio: string;
  avatarUrl: string;
  averageRating: number;
  reviewCount: number;
  completedExchanges: number;
  offers: UserSkillEntry[];
  wants: UserSkillEntry[];
  reciprocalPairs: Array<{
    theyTeach: string;
    youTeach: string;
    theyTeachId: number;
    youTeachId: number;
  }>;
  matchCategory: 'RECIPROCAL' | 'THEY_TEACH_YOU' | 'YOU_TEACH_THEM' | 'DISCOVERY';
  matchScore: number;
}

export interface ExchangeSession {
  id: number;
  exchangeId: number;
  scheduledAt: string;
  durationMinutes: number;
  meetingNotes: string;
  status: 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
}

export interface ExchangeReview {
  id: number;
  exchangeId: number;
  reviewerId: number;
  revieweeId: number;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface ExchangeItem {
  id: number;
  requester_id: number;
  recipient_id: number;
  offered_skill_id: number;
  requested_skill_id: number;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'COMPLETED' | 'CANCELLED';
  proposed_schedule: string;
  message: string;
  created_at: string;
  updated_at: string;
  requesterName: string;
  requesterUniversity: string;
  requesterAvatar: string;
  recipientName: string;
  recipientUniversity: string;
  recipientAvatar: string;
  offeredSkillName: string;
  requestedSkillName: string;
  sessions: ExchangeSession[];
  reviews: ExchangeReview[];
}

export interface ChatMessage {
  id: number;
  exchangeId: number;
  senderId: number;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface PortfolioUpload {
  id: number;
  skillId: number;
  skillName: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface ModerationReport {
  id: number;
  reporter_id: number;
  reported_user_id: number;
  exchange_id: number | null;
  reason: string;
  details: string;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';
  moderator_id: number | null;
  resolution_notes: string;
  created_at: string;
  resolved_at: string | null;
  reporterName: string;
  reporterEmail: string;
  reportedUserName: string;
  reportedUserEmail: string;
  reportedUserStatus: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  moderatorName: string | null;
}

export interface VerificationItem {
  userSkillId: number;
  proficiency: string;
  notes: string;
  verified: boolean;
  createdAt: string;
  userId: number;
  userName: string;
  university: string;
  skillName: string;
}

export interface AdminAnalytics {
  totals: {
    totalUsers: number;
    totalStudents: number;
    totalExchanges: number;
    completedExchanges: number;
    activeExchanges: number;
    openReports: number;
    averageRating: number;
  };
  exchangesByStatus: Array<{ status: string; count: number }>;
  skillsByCategory: Array<{ category: string; offered: number; wanted: number }>;
  roleBreakdown: Array<{ role: string; count: number }>;
  weeklyActivity: Array<{ date: string; exchanges: number }>;
}

export interface BackgroundJob {
  id: number;
  job_type: 'ANALYTICS_EXPORT' | 'MATCH_DIGEST';
  status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED';
  triggered_by: number;
  triggeredByName: string;
  result_summary: string;
  payload_json: string;
  created_at: string;
  completed_at: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  body: string;
  type: 'INFO' | 'MATCH' | 'EXCHANGE' | 'MESSAGE' | 'MODERATION';
  isRead: boolean;
  createdAt: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
