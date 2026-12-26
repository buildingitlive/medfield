-- ============================================================
-- MedField — complete database setup (customer app + admin/partner app)
--
-- Run once in the SQL Editor of a NEW Supabase project.
-- This replaces every older .sql file in both repositories.
--
-- Access rules in short:
--   * Visitors see the catalogue, active banners and public announcements.
--   * Customers see only their own data. They order and cancel through
--     functions, so they can never set prices, status or their own tier.
--   * Partners see only orders assigned to them, and can mark them delivered.
--   * Admins are the people listed in admin_users. Only another admin, or
--     someone with access to this SQL Editor, can add one.
-- ============================================================

BEGIN;

-- ─── 0. Safety check, then clear the earlier test layout ────
DO $$
BEGIN
  IF to_regclass('public.admin_users') IS NOT NULL THEN
    RAISE EXCEPTION 'This database is already set up. Nothing was changed.';
  END IF;
  IF to_regclass('public.orders') IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.orders) THEN
      RAISE EXCEPTION 'This database already contains orders. Nothing was changed.';
    END IF;
  END IF;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP TABLE IF EXISTS
  public.order_tracking_steps, public.order_items, public.orders,
  public.cart_items, public.favorites, public.prescriptions,
  public.addresses, public.products, public.profiles
CASCADE;
DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.place_order(UUID, TEXT, NUMERIC, UUID);
DROP FUNCTION IF EXISTS public.enforce_prescription_before_progress();
DROP POLICY IF EXISTS "Users can upload their own prescriptions" ON storage.objects;
DROP POLICY IF EXISTS "Users can read their own prescriptions" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own prescriptions" ON storage.objects;
DROP POLICY IF EXISTS "Public read prescriptions" ON storage.objects;


-- ─── 1. Tables ──────────────────────────────────────────────
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT,
  avatar_url TEXT,
  member_tier TEXT NOT NULL DEFAULT 'standard'
    CHECK (member_tier IN ('standard', 'premium', 'clinical')),
  is_suspended BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.admin_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The login this partner uses. Access is decided by this, not by email.
  user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  region TEXT NOT NULL,
  city TEXT NOT NULL,
  margin_share NUMERIC NOT NULL DEFAULT 0 CHECK (margin_share BETWEEN 0 AND 100),
  coordinates TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  generic_name TEXT NOT NULL DEFAULT '',
  price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  mrp NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (mrp >= 0),
  grower_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  category TEXT CHECK (category IN (
    'Botanical', 'Allopathy', 'Ayush', 'Analgesic', 'Cardiac', 'Immunology', 'Wellness'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.admin_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  medicine_name TEXT NOT NULL,
  company TEXT,
  mrp NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Treat "no company" as a value, so it cannot be saved twice.
  UNIQUE NULLS NOT DISTINCT (medicine_name, company)
);

CREATE TABLE public.addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  recipient_name TEXT NOT NULL DEFAULT '',
  phone TEXT,
  street TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL DEFAULT '',
  latitude NUMERIC,
  longitude NUMERIC,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.user_prescriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  patient_name TEXT NOT NULL DEFAULT 'Self',
  prescription_url TEXT, -- storage paths, separated by commas
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.user_prescription_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID NOT NULL REFERENCES public.user_prescriptions(id) ON DELETE CASCADE,
  medicine_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'Pending Confirmation' CHECK (status IN (
    'Pending Confirmation', 'Order Confirmed', 'Order Placed', 'Verified by Pharmacy',
    'Dispatched from Field Warehouse', 'Out for Delivery', 'Delivered', 'Cancelled'
  )),
  total NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  delivery_fee NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  discount_percent NUMERIC NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  estimated_delivery TEXT NOT NULL DEFAULT 'Pending',
  payment_method TEXT NOT NULL DEFAULT 'COD' CHECK (payment_method IN ('COD', 'QR')),
  address_snapshot JSONB NOT NULL DEFAULT '{}',
  prescription_id UUID REFERENCES public.user_prescriptions(id) ON DELETE SET NULL,
  prescription_url TEXT,
  medicine_text TEXT,
  notes TEXT,
  assigned_partner_id UUID REFERENCES public.partners(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_snapshot JSONB NOT NULL DEFAULT '{}',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0)
);

CREATE TABLE public.order_confirmed_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  medicine_name TEXT NOT NULL,
  company TEXT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  mrp NUMERIC NOT NULL DEFAULT 0 CHECK (mrp >= 0),
  price NUMERIC NOT NULL DEFAULT 0 CHECK (price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.order_tracking_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  timestamp TEXT NOT NULL DEFAULT '',
  completed BOOLEAN NOT NULL DEFAULT false,
  step_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE public.banners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  image_url TEXT,
  bg_color TEXT NOT NULL DEFAULT '#a7f3d0',
  link TEXT,
  position INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('all_users', 'all_partners', 'all')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  link TEXT,
  loop_type TEXT NOT NULL DEFAULT 'none' CHECK (loop_type IN ('none', 'daily', 'weekly', 'monthly')),
  send_time TEXT NOT NULL DEFAULT '09:00',
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type TEXT NOT NULL CHECK (recipient_type IN (
    'all_users', 'all_partners', 'all', 'user', 'partner', 'admin'
  )),
  recipient_id TEXT, -- a profile id for 'user', a partners id for 'partner'
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  link TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false, -- unused: see notification_reads
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per person, so reading an announcement does not mark it as read
-- for everybody else.
CREATE TABLE public.notification_reads (
  notification_id UUID NOT NULL REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'partner', 'admin')),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON public.addresses (user_id);
CREATE INDEX ON public.user_prescriptions (user_id, created_at DESC);
CREATE INDEX ON public.user_prescription_items (prescription_id);
CREATE INDEX ON public.orders (user_id, created_at DESC);
CREATE INDEX ON public.orders (assigned_partner_id);
CREATE INDEX ON public.orders (created_at DESC);
CREATE INDEX ON public.orders (prescription_id);
CREATE INDEX ON public.order_items (order_id);
CREATE INDEX ON public.order_items (product_id);
CREATE INDEX ON public.order_confirmed_items (order_id);
CREATE INDEX ON public.order_tracking_steps (order_id);
CREATE INDEX ON public.notifications (created_at DESC);
CREATE INDEX ON public.notifications (recipient_type, recipient_id);
CREATE INDEX ON public.notification_reads (user_id);
CREATE INDEX ON public.push_subscriptions (user_id);
CREATE INDEX ON public.products (name);


-- ─── 2. Who is asking? ──────────────────────────────────────
CREATE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.admin_users WHERE id = auth.uid()) $$;

CREATE FUNCTION public.current_partner_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT id FROM public.partners WHERE user_id = auth.uid() AND is_active $$;

CREATE FUNCTION public.is_suspended()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_suspended) $$;

-- Can the caller see this order? Used by every table that belongs to an order.
CREATE FUNCTION public.can_view_order(p_order_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_order_id
      AND (o.user_id = auth.uid() OR o.assigned_partner_id = public.current_partner_id())
  )
$$;

CREATE FUNCTION public.timestamp_label()
RETURNS TEXT LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT to_char(now() AT TIME ZONE 'Asia/Kolkata', 'FMMonth FMDD, HH12:MI AM') $$;


-- ─── 3. Automatic housekeeping ──────────────────────────────
CREATE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, name, phone)
  VALUES (
    NEW.id,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
      split_part(COALESCE(NEW.email, ''), '@', 1)
    ),
    NULLIF(NEW.raw_user_meta_data ->> 'phone', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Logins created before this script ran also need a profile.
INSERT INTO public.profiles (id, name, phone)
SELECT id,
  COALESCE(NULLIF(raw_user_meta_data ->> 'name', ''), split_part(COALESCE(email, ''), '@', 1)),
  NULLIF(raw_user_meta_data ->> 'phone', '')
FROM auth.users
ON CONFLICT (id) DO NOTHING;

-- Customers may edit their profile, but not their tier or suspension.
CREATE FUNCTION public.protect_profile_fields()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
    AND (NEW.member_tier IS DISTINCT FROM OLD.member_tier
      OR NEW.is_suspended IS DISTINCT FROM OLD.is_suspended)
    AND NOT public.is_admin()
  THEN
    RAISE EXCEPTION 'Only an admin can change membership or suspension.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_profile_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_fields();

-- The dashboard uses orders.updated_at as the delivery date.
CREATE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = ''
AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

CREATE TRIGGER orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- ─── 4. Actions for customers and partners ──────────────────
CREATE FUNCTION public.place_order_request(
  p_address_id UUID,
  p_prescription_id UUID DEFAULT NULL,
  p_prescription_url TEXT DEFAULT NULL,
  p_medicine_text TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'COD'
)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_address public.addresses%ROWTYPE;
  v_url TEXT := NULLIF(btrim(p_prescription_url), '');
  v_medicines TEXT := NULLIF(btrim(p_medicine_text), '');
  v_order_id UUID;
  v_short_id TEXT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please sign in to place an order.';
  END IF;
  IF public.is_suspended() THEN
    RAISE EXCEPTION 'Your account is suspended. Please contact support.';
  END IF;

  SELECT * INTO v_address FROM public.addresses
  WHERE id = p_address_id AND user_id = v_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Please select a delivery address.';
  END IF;

  IF p_prescription_id IS NOT NULL THEN
    -- A reorder uses the files already saved with that prescription.
    SELECT COALESCE(v_url, rx.prescription_url) INTO v_url
    FROM public.user_prescriptions rx
    WHERE rx.id = p_prescription_id AND rx.user_id = v_user_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That prescription was not found.';
    END IF;
  END IF;

  IF v_url IS NULL AND v_medicines IS NULL THEN
    RAISE EXCEPTION 'Please add at least one medicine or upload a prescription.';
  END IF;
  IF length(v_medicines) > 5000 OR length(p_notes) > 2000 THEN
    RAISE EXCEPTION 'Your request is too long. Please shorten the list or notes.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(string_to_array(v_url, ',')) AS f(path)
    WHERE split_part(f.path, '/', 1) <> v_user_id::text
  ) THEN
    RAISE EXCEPTION 'That prescription file does not belong to your account.';
  END IF;

  INSERT INTO public.orders (
    user_id, payment_method, prescription_id, prescription_url, medicine_text, notes, address_snapshot
  )
  VALUES (
    v_user_id, COALESCE(p_payment_method, 'COD'), p_prescription_id, v_url, v_medicines,
    NULLIF(btrim(p_notes), ''),
    jsonb_build_object(
      'recipient_name', v_address.recipient_name, 'phone', v_address.phone,
      'label', v_address.label, 'street', v_address.street, 'city', v_address.city,
      'state', v_address.state, 'zip', v_address.zip, 'pincode', v_address.zip,
      'latitude', v_address.latitude, 'longitude', v_address.longitude
    )
  )
  RETURNING id INTO v_order_id;

  v_short_id := split_part(v_order_id::text, '-', 1);

  INSERT INTO public.order_tracking_steps (order_id, title, description, timestamp, completed, step_order)
  VALUES (v_order_id, 'Order Request Submitted',
    'Your request has been sent to our pharmacist for review.', public.timestamp_label(), true, 1);

  INSERT INTO public.notifications (recipient_type, recipient_id, title, description, type, link)
  VALUES
    ('admin', NULL, 'New Order Request #' || v_short_id || ' 📋',
     'A customer has submitted a new order request. Please review and confirm pricing.',
     'order_placed', '/orders?id=' || v_order_id),
    ('user', v_user_id::text, 'Order Request Submitted! 📋',
     'Your order #' || v_short_id || ' has been sent to our pharmacist. We''ll confirm your order shortly.',
     'order_placed', '/orders/' || v_order_id);

  RETURN v_order_id;
END;
$$;

-- Customers can cancel until a pharmacist has confirmed the order.
CREATE FUNCTION public.cancel_my_order(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_short_id TEXT := split_part(p_order_id::text, '-', 1);
BEGIN
  UPDATE public.orders SET status = 'Cancelled'
  WHERE id = p_order_id AND user_id = auth.uid()
    AND status IN ('Pending Confirmation', 'Order Placed');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This order can no longer be cancelled online. Please contact support.';
  END IF;

  INSERT INTO public.order_tracking_steps (order_id, title, description, timestamp, completed, step_order)
  VALUES (p_order_id, 'Order Cancelled', 'You cancelled this order.', public.timestamp_label(), true, 99);

  INSERT INTO public.notifications (recipient_type, title, description, type, link)
  VALUES ('admin', 'Order #' || v_short_id || ' Cancelled',
    'The customer cancelled this order.', 'order_cancelled', '/orders?id=' || p_order_id);
END;
$$;

CREATE FUNCTION public.partner_mark_delivered(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_partner_id UUID := public.current_partner_id();
  v_partner_name TEXT;
  v_customer_id UUID;
  v_short_id TEXT := split_part(p_order_id::text, '-', 1);
BEGIN
  UPDATE public.orders SET status = 'Delivered'
  WHERE id = p_order_id AND assigned_partner_id = v_partner_id
    AND status IN ('Verified by Pharmacy', 'Dispatched from Field Warehouse', 'Out for Delivery')
  RETURNING user_id INTO v_customer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This order is not awaiting delivery by you.';
  END IF;

  SELECT name INTO v_partner_name FROM public.partners WHERE id = v_partner_id;

  INSERT INTO public.order_tracking_steps (order_id, title, description, timestamp, completed, step_order)
  VALUES (p_order_id, 'Delivered', 'Your order has been delivered.', public.timestamp_label(), true, 10);

  INSERT INTO public.notifications (recipient_type, recipient_id, title, description, type, link)
  VALUES
    ('admin', NULL, 'Order #' || v_short_id || ' Delivered',
     'Order successfully delivered by partner ' || v_partner_name || '.',
     'order_delivered', '/orders?id=' || p_order_id),
    ('user', v_customer_id::text, 'Order Delivered 🎉',
     'Your order #' || v_short_id || ' has been delivered successfully. Thank you for choosing MedField!',
     'order_delivered', '/orders/' || p_order_id);
END;
$$;

-- The role is worked out here, so nobody can subscribe to admin alerts.
CREATE FUNCTION public.save_push_subscription(p_endpoint TEXT, p_p256dh TEXT, p_auth TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please sign in first.';
  END IF;
  INSERT INTO public.push_subscriptions (user_id, role, endpoint, p256dh, auth, updated_at)
  VALUES (
    auth.uid(),
    CASE WHEN public.is_admin() THEN 'admin'
         WHEN public.current_partner_id() IS NOT NULL THEN 'partner'
         ELSE 'user' END,
    p_endpoint, p_p256dh, p_auth, now()
  )
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id, role = EXCLUDED.role,
    p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, updated_at = now();
END;
$$;

CREATE FUNCTION public.get_admin_users_with_email()
RETURNS TABLE (
  id UUID, name TEXT, email TEXT, phone TEXT, member_tier TEXT,
  created_at TIMESTAMPTZ, avatar_url TEXT, is_suspended BOOLEAN
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  RETURN QUERY
  SELECT p.id, p.name, u.email::text, p.phone, p.member_tier, p.created_at, p.avatar_url, p.is_suspended
  FROM public.profiles p JOIN auth.users u ON u.id = p.id
  ORDER BY p.created_at DESC;
END;
$$;


-- ─── 5. Permissions ─────────────────────────────────────────
-- Start from nothing, then allow only what the apps use.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;

GRANT SELECT ON public.products, public.banners, public.notifications, public.notification_reads TO anon;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
REVOKE ALL ON public.push_subscriptions FROM authenticated;
GRANT INSERT, UPDATE ON public.profiles TO authenticated;
GRANT INSERT, UPDATE, DELETE ON
  public.addresses, public.user_prescriptions, public.user_prescription_items,
  public.products, public.admin_products, public.partners, public.banners,
  public.app_settings, public.campaigns, public.order_confirmed_items, public.order_tracking_steps
TO authenticated;
GRANT UPDATE ON public.orders TO authenticated;
GRANT INSERT, DELETE ON public.notifications TO authenticated;
GRANT INSERT ON public.notification_reads TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.is_admin(), public.current_partner_id(), public.is_suspended(), public.can_view_order(UUID),
  public.place_order_request(UUID, UUID, TEXT, TEXT, TEXT, TEXT), public.cancel_my_order(UUID),
  public.partner_mark_delivered(UUID), public.save_push_subscription(TEXT, TEXT, TEXT),
  public.get_admin_users_with_email()
TO authenticated;


-- ─── 6. Row Level Security ──────────────────────────────────
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_confirmed_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_tracking_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY; -- no rules: functions only

-- Profiles
CREATE POLICY "View own profile, admins view all" ON public.profiles FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY "Create own standard profile" ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()) AND member_tier = 'standard' AND NOT is_suspended);
CREATE POLICY "Update own profile, admins update all" ON public.profiles FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()))
  WITH CHECK (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

-- Staff. admin_users has no write rule: add admins from the SQL Editor.
CREATE POLICY "Admins view admins" ON public.admin_users FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.is_admin()));
CREATE POLICY "Partners view own record" ON public.partners FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Admins manage partners" ON public.partners FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Catalogue, banners, settings
CREATE POLICY "Anyone views products" ON public.products FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Admins manage products" ON public.products FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins manage admin products" ON public.admin_products FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Anyone views active banners" ON public.banners FOR SELECT TO anon, authenticated USING (is_active);
CREATE POLICY "Admins manage banners" ON public.banners FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Signed-in users view settings" ON public.app_settings FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins manage settings" ON public.app_settings FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins manage campaigns" ON public.campaigns FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Addresses and prescriptions
CREATE POLICY "Customers manage own addresses" ON public.addresses FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Customers manage own prescriptions" ON public.user_prescriptions FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY "Admins view prescriptions" ON public.user_prescriptions FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));
CREATE POLICY "Customers manage own prescription items" ON public.user_prescription_items FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_prescriptions rx
    WHERE rx.id = prescription_id AND rx.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.user_prescriptions rx
    WHERE rx.id = prescription_id AND rx.user_id = (SELECT auth.uid())));
CREATE POLICY "Admins view prescription items" ON public.user_prescription_items FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

-- Orders. Customers and partners change them only through the functions above.
CREATE POLICY "View related orders" ON public.orders FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin())
    OR assigned_partner_id = (SELECT public.current_partner_id()));
CREATE POLICY "Admins update orders" ON public.orders FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "View related order items" ON public.order_items FOR SELECT TO authenticated
  USING (public.can_view_order(order_id));
CREATE POLICY "View related confirmed items" ON public.order_confirmed_items FOR SELECT TO authenticated
  USING (public.can_view_order(order_id));
CREATE POLICY "Admins manage confirmed items" ON public.order_confirmed_items FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "View related tracking" ON public.order_tracking_steps FOR SELECT TO authenticated
  USING (public.can_view_order(order_id));
CREATE POLICY "Admins manage tracking" ON public.order_tracking_steps FOR ALL TO authenticated
  USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- Notifications
CREATE POLICY "Anyone views public announcements" ON public.notifications FOR SELECT TO anon, authenticated
  USING (recipient_type IN ('all_users', 'all'));
CREATE POLICY "View own notifications" ON public.notifications FOR SELECT TO authenticated
  USING (
    (recipient_type = 'user' AND recipient_id = (SELECT auth.uid())::text)
    OR (recipient_type = 'partner' AND recipient_id = (SELECT public.current_partner_id())::text)
    OR (recipient_type = 'all_partners' AND (SELECT public.current_partner_id()) IS NOT NULL)
    OR (SELECT public.is_admin())
  );
CREATE POLICY "Admins send notifications" ON public.notifications FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admins delete notifications" ON public.notifications FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));
CREATE POLICY "Customers create own refill reminder" ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (recipient_type = 'user' AND recipient_id = (SELECT auth.uid())::text AND type = 'refill_reminder');
CREATE POLICY "View own read marks" ON public.notification_reads FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Create own read marks" ON public.notification_reads FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));


-- ─── 7. Prescription files (private) ────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('prescriptions', 'prescriptions', false, 10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY "Prescriptions: customers upload own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'prescriptions'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND NOT (SELECT public.is_suspended()));
CREATE POLICY "Prescriptions: view own, admins view all" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'prescriptions'
    AND ((storage.foldername(name))[1] = (SELECT auth.uid())::text OR (SELECT public.is_admin())));
CREATE POLICY "Prescriptions: partners view assigned" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'prescriptions' AND EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.assigned_partner_id = (SELECT public.current_partner_id())
      AND name = ANY (string_to_array(o.prescription_url, ','))
  ));
CREATE POLICY "Prescriptions: customers delete own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'prescriptions' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);


-- ─── 8. Starting settings ───────────────────────────────────
INSERT INTO public.app_settings (key, value)
VALUES ('refill_reminders_enabled', 'true'), ('refill_reminder_days', '28');

COMMIT;

NOTIFY pgrst, 'reload schema';
