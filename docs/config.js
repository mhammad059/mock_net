// Public runtime config. The Supabase anon key is a *publishable* key — it is
// designed to live in client code and is safe to commit. Data is protected by
// Row-Level Security (every row is scoped to auth.uid()), NOT by hiding this key.
// NEVER put the service_role key here.
window.APP_CONFIG = {
  supabaseUrl: 'https://gwsqcbclizeneedlewnp.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd3c3FjYmNsaXplbmVlZGxld25wIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODIxMjM1OTEsImV4cCI6MjA5NzY5OTU5MX0.GqsKLmvjI28B0FmMcEnMcwIZ4j8hRAA0lvsUl9qMVUU',
  // The question bank ships as a static asset alongside index.html (docs/).
  questionsUrl: 'questions.json',
};
