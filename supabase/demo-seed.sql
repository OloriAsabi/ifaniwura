-- Ewé Inventory DEMO data. Run ONLY in the separate demo Supabase project,
-- never in a real business's database.
--
-- Before running: run schema.sql in the demo project, then create the demo
-- login in Authentication → Users → Add user (Auto Confirm). The first user
-- created becomes the demo owner. Then paste this file in SQL Editor → Run.
-- Safe to run again: it stops if the demo products are already there.
--
-- Everything here is made up: products, prices, customers and patients.

do $$
declare
  owner_id uuid;
  lagos uuid; abuja uuid; uk uuid;
  honey_raw uuid; bottle uuid; label_ uuid; shea_raw uuid; jar uuid; oil_base uuid; herb uuid;
  honey uuid; shea uuid; oil uuid; soap uuid; tea uuid;
  f_id uuid; p_id uuid;
begin
  select id into owner_id from auth.users order by created_at limit 1;
  if owner_id is null then
    raise exception 'Create the demo login first (Authentication → Users → Add user), then run this again.';
  end if;
  if exists (select 1 from public.products where sku = 'DEMO-HON-340') then
    raise notice 'Demo data is already there. Nothing added.';
    return;
  end if;

  -- Make the demo login the owner (as the SQL editor, before acting as anyone),
  -- then act as the owner so every record has a person behind it.
  update public.profiles set role = 'owner', full_name = 'Demo Owner', can_see_patients = true where id = owner_id;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  insert into public.exchange_rates (currency, ngn_per_unit) values ('GBP', 2000) on conflict (currency) do nothing;

  select id into lagos from public.locations where name = 'Lagos';
  select id into abuja from public.locations where name = 'Abuja';
  select id into uk    from public.locations where name = 'UK';

  -- Materials
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-RAW-HON', 'Raw honey (supplier)', 'Honey', 'liter', 'material', 0, 5) returning id into honey_raw;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-BTL-340', 'Glass jar 340 ml', 'Packaging', 'pc', 'material', 0, 20) returning id into bottle;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-LBL', 'Label sticker', 'Packaging', 'pc', 'material', 0, 50) returning id into label_;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-RAW-SHEA', 'Raw shea butter', 'Oils', 'kg', 'material', 0, 3) returning id into shea_raw;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-JAR-250', 'Plastic jar 250 ml', 'Packaging', 'pc', 'material', 0, 20) returning id into jar;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-BASE-OIL', 'Coconut oil (carrier)', 'Oils', 'liter', 'material', 0, 3) returning id into oil_base;
  insert into public.products (sku, name, category, unit, kind, cost_price, reorder_level) values
    ('DEMO-HERB-MIX', 'Dried herb mix', 'Herbs & roots', 'kg', 'material', 0, 2) returning id into herb;

  -- Products
  insert into public.products (sku, name, category, unit, kind, sell_price, sell_price_gbp, reorder_level) values
    ('DEMO-HON-340', 'Pure Natural Honey 340 ml', 'Honey', 'jar', 'product', 6000, 9, 10) returning id into honey;
  insert into public.products (sku, name, category, unit, kind, sell_price, sell_price_gbp, reorder_level) values
    ('DEMO-SHEA-250', 'Whipped Shea Butter 250 ml', 'Oils', 'jar', 'product', 3500, 7, 10) returning id into shea;
  insert into public.products (sku, name, category, unit, kind, sell_price, sell_price_gbp, reorder_level) values
    ('DEMO-OIL-100', 'Herbal Hair Oil 100 ml', 'Oils', 'bottle', 'product', 5000, 10, 8) returning id into oil;
  insert into public.products (sku, name, category, unit, kind, cost_price, sell_price, sell_price_gbp, reorder_level) values
    ('DEMO-SOAP', 'African Black Soap', 'Soaps', 'pcs', 'product', 0, 1500, 4, 15) returning id into soap;
  insert into public.products (sku, name, category, unit, kind, cost_price, sell_price, sell_price_gbp, reorder_level) values
    ('DEMO-TEA', 'Herbal Tea Blend 100 g', 'Herbs & roots', 'pack', 'product', 0, 2500, 6, 10) returning id into tea;

  -- Recipes (materials for one item)
  perform public.set_recipe(honey, jsonb_build_array(
    jsonb_build_object('material_id', honey_raw, 'quantity', 0.34),
    jsonb_build_object('material_id', bottle, 'quantity', 1),
    jsonb_build_object('material_id', label_, 'quantity', 1)));
  perform public.set_recipe(shea, jsonb_build_array(
    jsonb_build_object('material_id', shea_raw, 'quantity', 0.22),
    jsonb_build_object('material_id', jar, 'quantity', 1),
    jsonb_build_object('material_id', label_, 'quantity', 1)));
  perform public.set_recipe(oil, jsonb_build_array(
    jsonb_build_object('material_id', oil_base, 'quantity', 0.1),
    jsonb_build_object('material_id', herb, 'quantity', 0.02),
    jsonb_build_object('material_id', label_, 'quantity', 1)));

  -- Deliveries received (price each, tax and delivery included)
  insert into public.stock_movements (product_id, location_id, kind, quantity, unit_price, note) values
    (honey_raw, lagos, 'receive', 25, 6750, 'goods ₦150,000.00, delivery ₦18,750.00'),
    (bottle,    lagos, 'receive', 60, 1240, 'goods ₦66,000.00, tax ₦4,400.00, delivery ₦4,000.00'),
    (label_,    lagos, 'receive', 300, 20, ''),
    (shea_raw,  lagos, 'receive', 10, 4500, 'From Kano'),
    (jar,       lagos, 'receive', 50, 800, ''),
    (oil_base,  lagos, 'receive', 8, 5200, ''),
    (herb,      lagos, 'receive', 3, 9000, ''),
    (soap,      lagos, 'opening', 60, 600, 'Bought in'),
    (tea,       lagos, 'opening', 30, 900, 'Bought in'),
    (soap,      abuja, 'opening', 25, 600, 'Bought in');

  -- Production at Lagos
  perform public.record_production(honey, lagos, 40, 300, 0, 'Batch 001');
  perform public.record_production(shea, lagos, 30, 250, 0, 'Batch 002');
  perform public.record_production(oil, lagos, 40, 400, 0, 'Batch 003');

  -- Stock sent to Abuja and the UK
  perform public.close_transfer(public.send_transfer(honey, lagos, abuja, 10, 'Weekly restock'), true);
  perform public.close_transfer(public.send_transfer(shea, lagos, uk, 8, 'For the UK shop'), true);

  -- Sales (each writes a receipt)
  perform public.record_sale(lagos, jsonb_build_array(
    jsonb_build_object('product_id', honey, 'quantity', 2, 'unit_price', 6000),
    jsonb_build_object('product_id', soap, 'quantity', 3, 'unit_price', 1500)), 'Mrs Adeyemi (sample)', '', 'transfer', '');
  perform public.record_sale(lagos, jsonb_build_array(
    jsonb_build_object('product_id', oil, 'quantity', 1, 'unit_price', 5000)), 'Walk-in customer', '', 'cash', '');
  perform public.record_sale(lagos, jsonb_build_array(
    jsonb_build_object('product_id', shea, 'quantity', 4, 'unit_price', 3500),
    jsonb_build_object('product_id', tea, 'quantity', 2, 'unit_price', 2500)), 'Mr Okafor (sample)', '', 'card', '');
  perform public.record_sale(abuja, jsonb_build_array(
    jsonb_build_object('product_id', honey, 'quantity', 3, 'unit_price', 6000)), 'Walk-in customer', '', 'cash', '');
  perform public.record_sale(uk, jsonb_build_array(
    jsonb_build_object('product_id', shea, 'quantity', 2, 'unit_price', 7)), 'Sample customer', '', 'card', '');

  -- Overheads
  insert into public.expenses (category, amount, location_id, note) values
    ('Rent', 150000, lagos, 'Shop rent (sample)'),
    ('Diesel / power', 35000, lagos, ''),
    ('Transport', 12000, abuja, ''),
    ('Marketing', 20000, null, 'Instagram adverts');

  -- A custom order
  insert into public.special_requests (kind, title, details, client_name, location_id, due_at, price, status) values
    ('order', 'Custom herbal body oil, 500 ml', 'Unscented, for sensitive skin', 'Sample Client', lagos, now() + interval '5 days', 15000, 'in_progress');

  -- A formula (draft) for the hair oil, ingredients totalling 100%
  f_id := public.save_formulation(null,
    jsonb_build_object('code', 'FRM-001', 'title', 'Herbal Hair Oil', 'product_id', oil, 'category', 'cosmetic',
      'dosage_form', 'Oil', 'purpose', 'Conditioning oil for hair and scalp', 'batch_size', 4, 'batch_unit', 'kg',
      'storage', 'Store below 30°C away from sunlight', 'shelf_life', '18 months'),
    jsonb_build_array(
      jsonb_build_object('name', 'Coconut oil', 'scientific_name', 'Cocos nucifera', 'part_used', 'Seed', 'role', 'Carrier', 'percent', 80, 'material_id', oil_base),
      jsonb_build_object('name', 'Dried herb mix (macerated)', 'part_used', 'Leaf', 'role', 'Active botanical', 'percent', 18, 'material_id', herb),
      jsonb_build_object('name', 'Vitamin E', 'role', 'Antioxidant', 'percent', 2)),
    jsonb_build_array(
      jsonb_build_object('instruction', 'Weigh all ingredients.', 'equipment', 'Scale'),
      jsonb_build_object('instruction', 'Warm the oil and macerate the herbs.', 'equipment', 'Steel pot', 'temperature', '60°C', 'duration', '2 hours'),
      jsonb_build_object('instruction', 'Strain, cool, add vitamin E and fill.', 'check_point', 'Clear, no sediment')));

  -- Sample patients (made up)
  insert into public.patients (full_name, age, gender, phone, consent, location_id, patient_no)
    values ('Sample Patient One', 42, 'Female', '', true, lagos, 'HC-0001') returning id into p_id;
  insert into public.patient_visits (patient_id, symptoms, symptom_duration, blood_pressure, notes)
    values (p_id, 'Joint stiffness in the mornings', '3 months', '128/82', 'Sample record for the demo');
  insert into public.patient_treatments (patient_id, visit_type, remedies, dosage, frequency, duration, overall_response, next_step)
    values (p_id, 'Follow-up', 'Herbal massage oil', 'Small amount', 'Twice daily', '4 weeks', 'Improving', 'Review in 4 weeks');
  insert into public.patients (full_name, age, gender, phone, consent, location_id, patient_no)
    values ('Sample Patient Two', 35, 'Male', '', true, lagos, 'HC-0002');

  raise notice 'Demo data added.';
end $$;
