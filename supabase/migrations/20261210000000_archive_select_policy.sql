BEGIN;

GRANT SELECT ON TABLE public.generated_signals_archive TO authenticated;

DROP POLICY IF EXISTS "Users can view their own archived signals"
ON public.generated_signals_archive;

CREATE POLICY "Users can view their own archived signals"
ON public.generated_signals_archive
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

COMMIT;