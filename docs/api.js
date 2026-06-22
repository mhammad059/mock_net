// Data-access layer for the MET (Mock Entry Test) app — Supabase backend.
//
// The rest of the app only ever calls DB.* (never the Supabase client or fetch
// directly), so screens/engine stay backend-agnostic. Return shapes match what
// the UI expects:
//   getQuestions() -> Array<question>
//   listRuns()     -> Array<{ id, when, score, limitMode, timeLimitMin }>
//   getRun(id)     -> { score, answers, snapshot, timeLimitMin, limitMode, overtimeSec } | { error }
//   saveRun(run)   -> { ok, id } | null   (null when not signed in / failed)
//   saveReview(r)  -> { ok } | null       (best-effort)
//   auth: getUser(), onAuthChange(cb), signUp(), signIn(), signOut()
'use strict';

(function () {
  const cfg = window.APP_CONFIG || {};
  const client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);

  const scoreFromRow = (r) => ({
    englishCorrect: r.eng_correct, englishTotal: r.eng_total,
    mathCorrect: r.math_correct, mathTotal: r.math_total,
    totalCorrect: r.total_correct, totalTotal: r.total_total,
  });

  async function uid() {
    const { data } = await client.auth.getUser();
    return data.user ? data.user.id : null;
  }

  window.DB = {
    // ----- auth -----
    async getUser() {
      const { data, error } = await client.auth.getUser();
      // A missing session just means "not signed in" -> null. Any other error
      // (network down, project paused) is surfaced so the UI can show a fallback.
      if (error && !/session|missing|not authenticated/i.test(error.message || '')) {
        throw error;
      }
      return (data && data.user) || null;
    },
    onAuthChange(cb) {
      client.auth.onAuthStateChange((_event, session) => cb(session ? session.user : null));
    },
    async signUp(email, password) {
      const { data, error } = await client.auth.signUp({ email, password });
      if (error) throw error;
      return data.user;
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data.user;
    },
    async signOut() { await client.auth.signOut(); },

    // ----- question bank (static asset, not in the DB) -----
    async getQuestions() {
      const res = await fetch(cfg.questionsUrl || 'data/questions.json');
      return res.json();
    },

    // ----- runs -----
    async saveRun(run) {
      const userId = await uid();
      if (!userId) return null;                      // gated: must be signed in
      const s = run.score || {};
      const { data, error } = await client.from('runs').insert({
        user_id: userId,
        time_limit_min: run.timeLimitMin, limit_mode: run.limitMode, overtime_sec: run.overtimeSec,
        eng_correct: s.englishCorrect, eng_total: s.englishTotal,
        math_correct: s.mathCorrect, math_total: s.mathTotal,
        total_correct: s.totalCorrect, total_total: s.totalTotal,
        snapshot: run.snapshot, answers: run.answers,
      }).select('id').single();
      if (error) { console.error('saveRun', error); return null; }
      return { ok: true, id: data.id };
    },

    async listRuns() {
      const { data, error } = await client.from('runs')
        .select('id, created_at, limit_mode, time_limit_min, eng_correct, eng_total, math_correct, math_total, total_correct, total_total')
        .order('created_at', { ascending: false });
      if (error) { console.error('listRuns', error); return []; }
      return data.map((r) => ({
        id: r.id,
        when: new Date(r.created_at).toLocaleString(),
        score: scoreFromRow(r),
        limitMode: r.limit_mode,
        timeLimitMin: r.time_limit_min,
      }));
    },

    async getRun(id) {
      const { data, error } = await client.from('runs').select('*').eq('id', id).single();
      if (error || !data) return { error: 'not found' };
      return {
        score: scoreFromRow(data),
        answers: data.answers || [],
        snapshot: data.snapshot,
        timeLimitMin: data.time_limit_min,
        limitMode: data.limit_mode,
        overtimeSec: data.overtime_sec,
      };
    },

    // ----- reviews (flagged study set) -----
    async saveReview(review) {
      const userId = await uid();
      if (!userId) return null;                      // gated: must be signed in
      const { error } = await client.from('reviews').upsert({
        user_id: userId,
        question_id: review.id, stem: review.stem, options: review.options,
        answer: review.answer, explanation: review.explanation,
        section: review.section, type: review.type,
      }, { onConflict: 'user_id,question_id' });
      if (error) { console.error('saveReview', error); return null; }
      return { ok: true };
    },
  };
})();
