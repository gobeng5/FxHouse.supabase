ALTER TABLE public.generated_signals
ADD COLUMN IF NOT EXISTS trigger_close_epoch bigint;
