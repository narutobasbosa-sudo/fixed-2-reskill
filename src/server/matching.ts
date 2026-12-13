import type { DbInstance } from './db.js';
import { query } from './db.js';

export interface SkillEntry {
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
  offers: SkillEntry[];
  wants: SkillEntry[];
  reciprocalPairs: Array<{
    theyTeach: string;
    youTeach: string;
    theyTeachId: number;
    youTeachId: number;
  }>;
  matchCategory: 'RECIPROCAL' | 'THEY_TEACH_YOU' | 'YOU_TEACH_THEM' | 'DISCOVERY';
  matchScore: number;
}

export interface MatchQueryOptions {
  currentUserId: number;
  search?: string;
  category?: string;
  matchType?: 'all' | 'reciprocal' | 'teaching' | 'learning';
  proficiency?: string;
  page: number;
  limit: number;
}

export async function findStudentMatches(
  db: DbInstance,
  opts: MatchQueryOptions,
): Promise<{
  items: StudentMatchCard[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const mySkills = await query<{ skill_id: number; type: 'OFFER' | 'WANT'; skill_name: string }>(
    db,
    `SELECT us.skill_id, us.type, s.name AS skill_name
     FROM user_skills us
     JOIN skills s ON s.id = us.skill_id
     WHERE us.user_id = $1`,
    [opts.currentUserId],
  );

  const myOfferIds = new Set(mySkills.filter((s) => s.type === 'OFFER').map((s) => s.skill_id));
  const myWantIds = new Set(mySkills.filter((s) => s.type === 'WANT').map((s) => s.skill_id));

  const peers = await query<{
    id: number;
    name: string;
    university: string;
    major: string;
    bio: string;
    avatar_url: string;
    avg_rating: string;
    review_count: string;
    completed_exchanges: string;
  }>(
    db,
    `SELECT u.id, u.name, u.university, u.major, u.bio, u.avatar_url,
            COALESCE(AVG(r.rating), 0)::text AS avg_rating,
            COUNT(DISTINCT r.id)::text AS review_count,
            (SELECT COUNT(*) FROM exchange_requests er
             WHERE (er.requester_id = u.id OR er.recipient_id = u.id) AND er.status = 'COMPLETED')::text AS completed_exchanges
     FROM users u
     LEFT JOIN reviews r ON r.reviewee_id = u.id
     WHERE u.role = 'STUDENT' AND u.status = 'ACTIVE' AND u.id != $1
     GROUP BY u.id
     ORDER BY u.id ASC`,
    [opts.currentUserId],
  );

  const peerIds = peers.map((p) => p.id);
  let allSkills: Array<{
    user_id: number;
    id: number;
    skill_id: number;
    skill_name: string;
    category_name: string;
    category_slug: string;
    type: 'OFFER' | 'WANT';
    proficiency: SkillEntry['proficiency'];
    notes: string;
    verified: boolean;
  }> = [];

  if (peerIds.length > 0) {
    allSkills = await query(
      db,
      `SELECT us.user_id, us.id, us.skill_id, s.name AS skill_name,
              c.name AS category_name, c.slug AS category_slug,
              us.type, us.proficiency, us.notes, us.verified
       FROM user_skills us
       JOIN skills s ON s.id = us.skill_id
       JOIN skill_categories c ON c.id = s.category_id
       WHERE us.user_id = ANY($1::int[])`,
      [peerIds],
    );
  }

  const skillsByUser = new Map<number, typeof allSkills>();
  for (const sk of allSkills) {
    const list = skillsByUser.get(sk.user_id) ?? [];
    list.push(sk);
    skillsByUser.set(sk.user_id, list);
  }

  let cards: StudentMatchCard[] = peers.map((peer) => {
    const skills = skillsByUser.get(peer.id) ?? [];
    const offers = skills
      .filter((s) => s.type === 'OFFER')
      .map((s) => ({
        userSkillId: s.id,
        skillId: s.skill_id,
        skillName: s.skill_name,
        categoryName: s.category_name,
        categorySlug: s.category_slug,
        type: 'OFFER' as const,
        proficiency: s.proficiency,
        notes: s.notes,
        verified: Boolean(s.verified),
      }));
    const wants = skills
      .filter((s) => s.type === 'WANT')
      .map((s) => ({
        userSkillId: s.id,
        skillId: s.skill_id,
        skillName: s.skill_name,
        categoryName: s.category_name,
        categorySlug: s.category_slug,
        type: 'WANT' as const,
        proficiency: s.proficiency,
        notes: s.notes,
        verified: Boolean(s.verified),
      }));

    const reciprocalPairs: StudentMatchCard['reciprocalPairs'] = [];
    for (const theirOffer of offers) {
      if (myWantIds.has(theirOffer.skillId)) {
        for (const theirWant of wants) {
          if (myOfferIds.has(theirWant.skillId)) {
            reciprocalPairs.push({
              theyTeach: theirOffer.skillName,
              youTeach: theirWant.skillName,
              theyTeachId: theirOffer.skillId,
              youTeachId: theirWant.skillId,
            });
          }
        }
      }
    }

    const theyTeachYou = offers.some((o) => myWantIds.has(o.skillId));
    const youTeachThem = wants.some((w) => myOfferIds.has(w.skillId));

    let matchCategory: StudentMatchCard['matchCategory'] = 'DISCOVERY';
    let matchScore = 10;
    if (reciprocalPairs.length > 0) {
      matchCategory = 'RECIPROCAL';
      matchScore = 100 + reciprocalPairs.length * 15;
    } else if (theyTeachYou && youTeachThem) {
      matchCategory = 'RECIPROCAL';
      matchScore = 80;
    } else if (theyTeachYou) {
      matchCategory = 'THEY_TEACH_YOU';
      matchScore = 50;
    } else if (youTeachThem) {
      matchCategory = 'YOU_TEACH_THEM';
      matchScore = 40;
    }

    matchScore += Math.min(Number(peer.avg_rating) * 5, 25);
    matchScore += Math.min(Number(peer.completed_exchanges) * 2, 20);

    return {
      id: peer.id,
      name: peer.name,
      university: peer.university,
      major: peer.major,
      bio: peer.bio,
      avatarUrl: peer.avatar_url,
      averageRating: Number(Number(peer.avg_rating).toFixed(2)),
      reviewCount: Number(peer.review_count),
      completedExchanges: Number(peer.completed_exchanges),
      offers,
      wants,
      reciprocalPairs,
      matchCategory,
      matchScore: Math.min(100, Math.round(matchScore)),
    };
  });

  // Filters
  if (opts.search) {
    const q = opts.search.toLowerCase();
    cards = cards.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.university.toLowerCase().includes(q) ||
        c.major.toLowerCase().includes(q) ||
        c.offers.some((o) => o.skillName.toLowerCase().includes(q)) ||
        c.wants.some((w) => w.skillName.toLowerCase().includes(q)),
    );
  }

  if (opts.category && opts.category !== 'all') {
    const cat = opts.category.toLowerCase();
    cards = cards.filter(
      (c) =>
        c.offers.some((o) => o.categorySlug === cat || o.categoryName.toLowerCase().includes(cat)) ||
        c.wants.some((w) => w.categorySlug === cat || w.categoryName.toLowerCase().includes(cat)),
    );
  }

  if (opts.matchType && opts.matchType !== 'all') {
    if (opts.matchType === 'reciprocal') cards = cards.filter((c) => c.matchCategory === 'RECIPROCAL');
    if (opts.matchType === 'teaching') cards = cards.filter((c) => c.matchCategory === 'YOU_TEACH_THEM' || c.matchCategory === 'RECIPROCAL');
    if (opts.matchType === 'learning') cards = cards.filter((c) => c.matchCategory === 'THEY_TEACH_YOU' || c.matchCategory === 'RECIPROCAL');
  }

  if (opts.proficiency && opts.proficiency !== 'all') {
    const p = opts.proficiency.toUpperCase();
    cards = cards.filter(
      (c) => c.offers.some((o) => o.proficiency === p) || c.wants.some((w) => w.proficiency === p),
    );
  }

  cards.sort((a, b) => b.matchScore - a.matchScore);

  const total = cards.length;
  const totalPages = Math.max(1, Math.ceil(total / opts.limit));
  const page = Math.min(Math.max(1, opts.page), totalPages);
  const start = (page - 1) * opts.limit;
  const items = cards.slice(start, start + opts.limit);

  return {
    items,
    pagination: { page, limit: opts.limit, total, totalPages },
  };
}
