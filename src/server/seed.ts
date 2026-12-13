import bcrypt from 'bcryptjs';
import type { DbInstance } from './db.js';
import { query, queryOne } from './db.js';
import { config } from './config.js';

export const DEMO_PASSWORD = 'ReskillDemo2026!';

/**
 * Idempotent seed for realistic demo data.
 * Creates 3 roles + reciprocal skill matches, exchanges, messages, reviews, reports, jobs.
 */
export async function seedDatabase(db: DbInstance): Promise<void> {
  const existing = await queryOne<{ cnt: string }>(db, 'SELECT COUNT(*)::text AS cnt FROM users');
  if (existing && Number(existing.cnt) > 0) {
    return;
  }

  const passwordHash = bcrypt.hashSync(DEMO_PASSWORD, config.bcryptRounds);

  // ── Users (3 roles) ──────────────────────────────────────────────────────
  const users = await query<{ id: number }>(
    db,
    `INSERT INTO users (name, email, password_hash, role, university, major, bio, avatar_url, status)
     VALUES
       ($1,$2,$3,'STUDENT',$4,$5,$6,$7,'ACTIVE'),
       ($8,$9,$10,'STUDENT',$11,$12,$13,$14,'ACTIVE'),
       ($15,$16,$17,'STUDENT',$18,$19,$20,$21,'ACTIVE'),
       ($22,$23,$24,'STUDENT',$25,$26,$27,$28,'ACTIVE'),
       ($29,$30,$31,'STUDENT',$32,$33,$34,$35,'ACTIVE'),
       ($36,$37,$38,'MODERATOR',$39,$40,$41,$42,'ACTIVE'),
       ($43,$44,$45,'ADMIN',$46,$47,$48,$49,'ACTIVE')
     RETURNING id`,
    [
      'Maya El-Sherif', 'student@reskill.edu', passwordHash,
      'Cairo University', 'Graphic Design & Digital Media',
      'Junior design student specializing in Adobe Photoshop retouching and brand systems. Looking to build Python automation and data scripting skills.',
      '/src/assets/images/avatar_student_maya_1797171331933.jpg',

      'Omar Hassan', 'omar.hassan@reskill.edu', passwordHash,
      'Alexandria University', 'Computer Science',
      'CS undergraduate focused on Python, FastAPI, and machine learning fundamentals. Excited to trade coding mentorship for Photoshop and UI visual polish.',
      '/src/assets/images/avatar_student_omar_1797171331885.jpg',

      'Lina Mansour', 'lina.mansour@reskill.edu', passwordHash,
      'Ain Shams University', 'Information Systems',
      'Product designer experienced in Figma component libraries and interactive prototyping. Seeking SQL query optimization and React state management practice.',
      '/src/assets/images/avatar_student_lina_1797171331737.jpg',

      'Tariq Nabil', 'tariq.nabil@reskill.edu', passwordHash,
      'Helwan University', 'Architectural Engineering',
      'Engineering junior proficient in AutoCAD 2D/3D drafting and Premiere Pro video editing. Wanting to learn TypeScript, React, and Technical English.',
      '/src/assets/images/avatar_student_tariq_1797171332288.jpg',

      'Salma Youssef', 'salma.youssef@reskill.edu', passwordHash,
      'Mansoura University', 'Data Science',
      'Teaching SQL, Pandas data analysis, and Tableau dashboards. Looking to improve Figma visual design and Adobe Illustrator.',
      '',

      'Karim Adel', 'moderator@reskill.edu', passwordHash,
      'ReSkill Trust & Safety', 'Academic Integrity & Moderation',
      'Campus skill-exchange moderator verifying student portfolios, resolving scheduling disputes, and keeping exchanges constructive.',
      '',

      'Dr. Nadia Farid', 'admin@reskill.edu', passwordHash,
      'ReSkill Platform Governance', 'Systems Administration',
      'Platform administrator overseeing skill taxonomy, university verification, analytics reporting, and automated digest workflows.',
      '',
    ],
  );

  const [mayaId, omarId, linaId, tariqId, salmaId, moderatorId, adminId] = users.map((u) => u.id);

  // ── Categories ───────────────────────────────────────────────────────────
  const cats = await query<{ id: number }>(
    db,
    `INSERT INTO skill_categories (name, slug, description) VALUES
       ('Software & AI', 'software-ai', 'Programming, web frameworks, and applied machine learning'),
       ('Design & Media', 'design-media', 'Visual design, UI/UX prototyping, photo editing, and video production'),
       ('Data & Analytics', 'data-analytics', 'SQL databases, statistical analysis, and visualization tools'),
       ('Engineering & CAD', 'engineering-cad', 'CAD drafting, circuit simulation, and hardware modeling'),
       ('Languages & Writing', 'languages-writing', 'Technical writing, academic presentation, and bilingual communication')
     RETURNING id`,
  );
  const [catSoftware, catDesign, catData, catEng, catLang] = cats.map((c) => c.id);

  // ── Skills ───────────────────────────────────────────────────────────────
  const skills = await query<{ id: number }>(
    db,
    `INSERT INTO skills (category_id, name, description) VALUES
       ($1, 'Adobe Photoshop', 'Photo compositing, retouching, color grading, and digital poster layout'),
       ($2, 'Python Programming', 'Core syntax, automation scripts, data structures, and Flask/FastAPI APIs'),
       ($3, 'Figma UI/UX', 'Design systems, auto-layout components, wireframes, and clickable prototypes'),
       ($4, 'React & TypeScript', 'Modern component architecture, hooks, routing, and type-safe API integration'),
       ($5, 'SQL & Database Modeling', 'Relational normalization, complex joins, indexing, and query optimization'),
       ($6, 'Premiere Pro Video Editing', 'Timeline cutting, audio leveling, motion titles, and export compression'),
       ($7, 'AutoCAD Drafting', 'Architectural floor plans, isometric projections, and layer standards'),
       ($8, 'Technical Writing & Pitching', 'Capstone documentation, API specs, and clear project presentations'),
       ($9, 'Data Visualization', 'Interactive charts, KPI storytelling, and exploratory data dashboards'),
       ($10, 'Adobe Illustrator', 'Vector branding, SVG iconography, and print typography')
     RETURNING id`,
    [
      catDesign, catSoftware, catDesign, catSoftware, catData,
      catDesign, catEng, catLang, catData, catDesign,
    ],
  );
  const [
    skPhotoshop, skPython, skFigma, skReact, skSql,
    skPremiere, skAutoCad, skTechWriting, skTableau, skIllustrator,
  ] = skills.map((s) => s.id);

  // ── User Skills (OFFER / WANT) ────────────────────────────────────────────
  await db.query(
    `INSERT INTO user_skills (user_id, skill_id, type, proficiency, notes, verified) VALUES
      ($1, $2, 'OFFER', 'EXPERT', '3+ years creating student club branding and photo composites', TRUE),
      ($1, $3, 'OFFER', 'ADVANCED', 'Logo systems and vector illustration workflows', TRUE),
      ($1, $4, 'WANT', 'BEGINNER', 'Want to automate design asset renaming and learn basic scripting', FALSE),
      ($1, $5, 'WANT', 'BEGINNER', 'Building an interactive portfolio site for my capstone', FALSE),
      ($6, $4, 'OFFER', 'EXPERT', 'Algorithms TA and backend developer with FastAPI & pytest', TRUE),
      ($6, $5, 'OFFER', 'ADVANCED', 'Built 4 full-stack TypeScript web apps', TRUE),
      ($6, $2, 'WANT', 'BEGINNER', 'Need to edit UI assets and mockups for my engineering demo', FALSE),
      ($6, $7, 'WANT', 'INTERMEDIATE', 'Polishing capstone SRS and oral defense slides', FALSE),
      ($8, $9, 'OFFER', 'EXPERT', 'Design lead for university hackathon; auto-layout & tokens', TRUE),
      ($8, $7, 'OFFER', 'ADVANCED', 'Research paper editing and presentation coaching', FALSE),
      ($8, $10, 'WANT', 'BEGINNER', 'Understanding normalized schemas for my graduation project', FALSE),
      ($8, $5, 'WANT', 'INTERMEDIATE', 'Turning Figma specs into clean Tailwind + React components', FALSE),
      ($11, $12, 'OFFER', 'EXPERT', '2D/3D structural plans and BIM exports', TRUE),
      ($11, $13, 'OFFER', 'ADVANCED', 'Campus documentary & demo reel editing', FALSE),
      ($11, $5, 'WANT', 'BEGINNER', 'Looking to build web dashboards for civil sensor data', FALSE),
      ($11, $9, 'WANT', 'BEGINNER', 'Learning UI wireframing before coding', FALSE),
      ($14, $10, 'OFFER', 'EXPERT', 'PostgreSQL/SQLite modeling, CTEs, and query tuning', TRUE),
      ($14, $15, 'OFFER', 'ADVANCED', 'Designing executive metric dashboards', TRUE),
      ($14, $9, 'WANT', 'BEGINNER', 'Improving visual hierarchy of my analytics reports', FALSE),
      ($14, $3, 'WANT', 'BEGINNER', 'Custom vector diagrams for research papers', FALSE)`,
    [
      mayaId, skPhotoshop, skIllustrator, skPython, skReact,
      omarId, skTechWriting,
      linaId, skFigma, skSql,
      tariqId, skAutoCad, skPremiere,
      salmaId, skTableau,
    ],
  );

  // ── Exchange Requests ────────────────────────────────────────────────────
  const exchanges = await query<{ id: number }>(
    db,
    `INSERT INTO exchange_requests
       (requester_id, recipient_id, offered_skill_id, requested_skill_id, status, proposed_schedule, message, created_at, updated_at)
     VALUES
       ($1, $2, $3, $4, 'ACCEPTED', 'Tuesdays & Thursdays, 16:00–17:00',
        'Hi Omar! Saw you teach Python and want Photoshop. I can walk you through masking, smart objects, and UI asset exports in return for Python basics.',
        '2026-12-08 10:15:00+00', '2026-12-09 14:20:00+00'),
       ($5, $6, $7, $8, 'COMPLETED', 'Sundays, 18:00–19:30',
        'Would love to trade Figma component architecture sessions for SQL normalization and join drills.',
        '2026-11-28 09:00:00+00', '2026-12-05 19:45:00+00'),
       ($9, $1, $10, $11, 'PENDING', 'Wednesdays, 15:00–16:00',
        'Hey Maya, I can help you edit your capstone demo video in Premiere Pro if you can show me Illustrator vector pen workflows!',
        '2026-12-11 11:30:00+00', '2026-12-11 11:30:00+00'),
       ($2, $5, $12, $13, 'COMPLETED', 'Mondays, 17:00–18:00',
        'Happy to pair-program React hooks if you can review my capstone SRS document structure.',
        '2026-11-20 12:00:00+00', '2026-11-27 18:10:00+00')
     RETURNING id`,
    [
      mayaId, omarId, skPhotoshop, skPython,
      linaId, salmaId, skFigma, skSql,
      tariqId, skPremiere, skIllustrator,
      skReact, skTechWriting,
    ],
  );
  const [ex1, ex2, , ex4] = exchanges.map((e) => e.id);

  // ── Sessions ─────────────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO sessions (exchange_id, scheduled_at, duration_minutes, meeting_notes, status) VALUES
      ($1, '2026-12-15 16:00:00+00', 60, 'Session 1: Photoshop layers & masking + Python loops setup', 'SCHEDULED'),
      ($2, '2026-12-05 18:00:00+00', 90, 'Completed 3NF ERD design and Figma auto-layout workshop', 'COMPLETED'),
      ($3, '2026-11-27 17:00:00+00', 60, 'Completed React state flow + SRS rubric review', 'COMPLETED')`,
    [ex1, ex2, ex4],
  );

  // ── Messages ─────────────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO messages (exchange_id, sender_id, body, created_at) VALUES
      ($1, $2, 'Hey Omar! Excited to start our Photoshop for Python swap on Tuesday.', '2026-12-09 14:25:00+00'),
      ($1, $3, 'Sounds great Maya. I prepared a short FastAPI intro notebook for you.', '2026-12-09 15:10:00+00'),
      ($1, $2, 'Perfect — I will bring a sample PSD with complex layer masks.', '2026-12-09 15:22:00+00'),
      ($4, $5, 'Thanks for the SQL drills, Salma! The join patterns finally clicked.', '2026-12-05 19:50:00+00'),
      ($4, $6, 'Glad it helped. Your Figma auto-layout tips saved me hours.', '2026-12-05 20:05:00+00')`,
    [ex1, mayaId, omarId, ex2, linaId, salmaId],
  );

  // ── Reviews ──────────────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO reviews (exchange_id, reviewer_id, reviewee_id, rating, comment) VALUES
      ($1, $2, $3, 5, 'Salma explained CTEs and indexing with crystal-clear examples. Highly recommend!'),
      ($1, $3, $2, 5, 'Lina''s Figma component system workshop was production-ready quality.'),
      ($4, $5, $6, 4, 'Omar is an excellent React mentor — clear, patient, and practical.'),
      ($4, $6, $5, 5, 'Lina gave outstanding feedback on my SRS structure and oral defense flow.')`,
    [ex2, linaId, salmaId, ex4, omarId, linaId],
  );

  // ── Moderation Report ────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO moderation_reports
       (reporter_id, reported_user_id, exchange_id, reason, details, status, moderator_id, resolution_notes)
     VALUES
       ($1, $2, NULL, 'Spam / Off-topic messaging',
        'Repeated unsolicited promotional messages about paid tutoring outside the platform.',
        'RESOLVED', $3, 'Account warned; no further violations observed.')`,
    [mayaId, tariqId, moderatorId],
  );

  // ── Notifications ────────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO notifications (user_id, title, body, type, is_read) VALUES
      ($1, 'New Match Suggestion', 'Omar Hassan offers Python and wants Photoshop — high compatibility!', 'MATCH', FALSE),
      ($1, 'Exchange Accepted', 'Omar accepted your Photoshop ↔ Python exchange request.', 'EXCHANGE', TRUE),
      ($2, 'New Message', 'Maya sent you a message in your active exchange.', 'MESSAGE', FALSE),
      ($3, 'Skill Verified', 'Your Figma UI/UX skill has been verified by a moderator.', 'INFO', TRUE),
      ($4, 'Moderation Update', 'A report you filed has been resolved.', 'MODERATION', FALSE)`,
    [mayaId, omarId, linaId, mayaId],
  );

  // ── Background Jobs ──────────────────────────────────────────────────────
  await db.query(
    `INSERT INTO background_jobs (job_type, status, triggered_by, result_summary, payload_json, created_at, completed_at)
     VALUES
       ('ANALYTICS_EXPORT', 'COMPLETED', $1,
        'Exported role and exchange distribution metrics',
        '{"usersByRole":{"STUDENT":5,"MODERATOR":1,"ADMIN":1},"exchangesByStatus":{"PENDING":1,"ACCEPTED":1,"COMPLETED":2}}',
        '2026-12-10 08:00:00+00', '2026-12-10 08:00:12+00'),
       ('MATCH_DIGEST', 'COMPLETED', $1,
        'Generated weekly match digests for 5 active students',
        '{"digestsSent":5}',
        '2026-12-11 07:00:00+00', '2026-12-11 07:00:08+00')`,
    [adminId],
  );

  console.log('[seed] Demo data seeded successfully (PostgreSQL).');
}
