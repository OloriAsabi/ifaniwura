-- Ewé Inventory DEMO reset: wipes everything visitors added or changed and
-- puts the sample data back. Run ONLY in the demo Supabase project.
-- Paste this file, then the whole of demo-seed.sql below it, and Run.
-- Logins, stores and team settings are kept.

do $$
begin
  if not exists (select 1 from public.products where sku like 'DEMO-%') then
    raise exception 'This does not look like the demo database (no DEMO- products). Nothing was deleted.';
  end if;
end $$;

truncate public.products, public.exchange_rates, public.product_materials, public.production_runs, public.transfers, public.stock_movements, public.receipts, public.expenses, public.patients, public.patient_visits, public.patient_treatments, public.patient_feedback, public.patient_files, public.patient_access_log, public.special_requests, public.request_payments, public.formulations, public.formulation_ingredients, public.formulation_steps, public.formulation_signoffs, public.batch_records, public.batch_record_lines, public.batch_record_steps, public.batch_record_checks, public.batch_record_signoffs, public.product_labels, public.compliance_docs, public.compliance_results, public.compliance_files restart identity cascade;
