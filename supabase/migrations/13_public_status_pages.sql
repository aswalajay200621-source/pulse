-- ==============================================================================
-- PULSE – OPT-IN PUBLIC STATUS PAGES MIGRATION (aligned with live schema)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.status_pages (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  application_id UUID REFERENCES public.applications(id) ON DELETE CASCADE NOT NULL UNIQUE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  is_public BOOLEAN NOT NULL DEFAULT false,
  title TEXT,
  description TEXT,
  allow_indexing BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_status_pages_slug ON public.status_pages(slug);
CREATE INDEX IF NOT EXISTS idx_status_pages_app ON public.status_pages(application_id);

ALTER TABLE public.status_pages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner can manage own status pages" ON public.status_pages;
CREATE POLICY "Owner can manage own status pages" ON public.status_pages
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Public can view enabled status pages" ON public.status_pages;
CREATE POLICY "Public can view enabled status pages" ON public.status_pages
  FOR SELECT USING (is_public = true);

NOTIFY pgrst, 'reload schema';
