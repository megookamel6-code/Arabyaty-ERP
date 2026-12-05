ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'employee';

CREATE SEQUENCE IF NOT EXISTS branch_code_sequence START WITH 1001 INCREMENT BY 1 NO CYCLE;

CREATE TABLE branches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_code TEXT NOT NULL UNIQUE DEFAULT ('BR-' || lpad(nextval('branch_code_sequence')::text, 4, '0')),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  address TEXT,
  governorate TEXT,
  city TEXT,
  manager_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX branches_active_name_idx ON branches(active,name);

CREATE TABLE roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  data_scope TEXT NOT NULL DEFAULT 'assigned_branch' CHECK(data_scope IN ('all_company','assigned_branch','own_records','assigned_records')),
  system_locked BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(module,action)
);

INSERT INTO permissions(code,module,action,description,sensitive)
SELECT module || '.' || action,module,action,description,action IN ('delete','approve','reject','view_financial_details','view_cost','change_prices','override_restrictions')
FROM (VALUES
 ('branches','view','عرض الفروع'),('branches','create','إنشاء فرع'),('branches','edit','تعديل فرع'),('branches','archive','أرشفة فرع'),('branches','delete','حذف فرع'),('branches','approve','اعتماد تغييرات الفروع'),
 ('users','view','عرض المستخدمين'),('users','create','إنشاء مستخدم'),('users','edit','تعديل مستخدم'),('users','archive','تعطيل مستخدم'),('users','delete','حذف مستخدم'),('users','approve','اعتماد مستخدم'),('users','override_restrictions','إسناد صلاحيات حساسة'),
 ('roles','view','عرض الأدوار'),('roles','create','إنشاء دور'),('roles','edit','تعديل دور'),('roles','archive','تعطيل دور'),('roles','delete','حذف دور'),('roles','approve','اعتماد الأدوار'),('roles','override_restrictions','إدارة الصلاحيات الحساسة'),
 ('audit','view','عرض سجل التدقيق'),('audit','export','تصدير سجل التدقيق'),
 ('dashboard','view','عرض لوحة التحكم'),('dashboard','export','تصدير لوحة التحكم'),
 ('customers','view','عرض العملاء'),('customers','create','إنشاء عميل'),('customers','edit','تعديل عميل'),('customers','archive','تعطيل عميل'),('customers','delete','حذف عميل'),('customers','view_financial_details','عرض البيانات المالية للعميل'),
 ('products','view','عرض المنتجات'),('products','create','إنشاء منتج'),('products','edit','تعديل منتج'),('products','archive','أرشفة منتج'),('products','delete','حذف منتج'),('products','view_cost','عرض تكلفة المنتج'),('products','change_prices','تعديل الأسعار'),
 ('pricing','view','عرض قوائم الأسعار'),('pricing','create','إنشاء قائمة أسعار'),('pricing','edit','تعديل الأسعار'),('pricing','delete','حذف شريحة سعر'),('pricing','change_prices','تغيير الأسعار'),
 ('orders','view','عرض الطلبات'),('orders','create','إنشاء طلب'),('orders','edit','تعديل طلب'),('orders','archive','أرشفة طلب'),('orders','delete','حذف طلب'),('orders','approve','اعتماد طلب'),('orders','reject','رفض طلب'),('orders','cancel','إلغاء طلب'),('orders','confirm','تأكيد الطلب'),('orders','export','تصدير الطلبات'),('orders','print','طباعة الطلبات'),('orders','view_financial_details','عرض التفاصيل المالية للطلب'),('orders','override_restrictions','تجاوز قيود الطلب'),
 ('distribution','view','عرض التوزيع'),('distribution','create','إنشاء تكليف توزيع'),('distribution','edit','تعديل التوزيع'),('distribution','assign','تعيين سائق ومركبة'),('distribution','approve','مراجعة التسليم'),('distribution','reject','رفض التسليم'),('distribution','confirm','تأكيد التسليم'),('distribution','cancel','إلغاء التوزيع'),('distribution','export','تصدير التوزيع'),
 ('vehicles','view','عرض المركبات'),('vehicles','create','إنشاء مركبة'),('vehicles','edit','تعديل مركبة'),('vehicles','archive','إيقاف مركبة'),('vehicles','delete','حذف مركبة'),('vehicles','approve','اعتماد المركبة'),
 ('drivers','view','عرض السائقين'),('drivers','create','إنشاء سائق'),('drivers','edit','تعديل سائق'),('drivers','archive','تعطيل سائق'),('drivers','delete','حذف سائق'),
 ('trips','view','عرض الرحلات'),('trips','create','إنشاء رحلة'),('trips','edit','تعديل رحلة'),('trips','cancel','إلغاء رحلة'),('trips','confirm','تأكيد الرحلة'),('trips','export','تصدير الرحلات'),
 ('expenses','view','عرض المصروفات'),('expenses','create','إنشاء مصروف'),('expenses','edit','تعديل مصروف'),('expenses','approve','اعتماد مصروف'),('expenses','reject','رفض مصروف'),('expenses','view_financial_details','عرض تفاصيل المصروف'),('expenses','export','تصدير المصروفات'),
 ('custody','view','عرض العهد'),('custody','create','إنشاء حركة عهدة'),('custody','edit','تعديل العهدة'),('custody','approve','اعتماد تسوية العهدة'),('custody','reject','رفض تسوية العهدة'),('custody','view_financial_details','عرض تفاصيل العهدة'),
 ('reports','view','عرض التقارير'),('reports','export','تصدير التقارير'),('reports','print','طباعة التقارير')
) AS seed(module,action,description)
ON CONFLICT(code) DO NOTHING;

CREATE TABLE user_roles (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  scope_override TEXT CHECK(scope_override IS NULL OR scope_override IN ('all_company','assigned_branch','own_records','assigned_records')),
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,role_id)
);
CREATE INDEX user_roles_role_idx ON user_roles(role_id,user_id);

CREATE TABLE user_branch_access (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,branch_id)
);
CREATE UNIQUE INDEX one_default_branch_per_user ON user_branch_access(user_id) WHERE is_default=TRUE;
CREATE INDEX user_branch_access_branch_idx ON user_branch_access(branch_id,user_id);

CREATE TABLE role_permissions (
  role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  data_scope TEXT NOT NULL DEFAULT 'assigned_records' CHECK(data_scope IN ('all_company','assigned_branch','own_records','assigned_records')),
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(role_id,permission_id)
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  module TEXT NOT NULL,
  record_type TEXT,
  record_id TEXT,
  old_values JSONB,
  new_values JSONB,
  reason TEXT,
  result TEXT NOT NULL CHECK(result IN ('success','failure','denied')),
  ip_address INET,
  user_agent TEXT,
  branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
  correlation_id UUID NOT NULL DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_idx ON audit_logs(created_at DESC);
CREATE INDEX audit_logs_actor_created_idx ON audit_logs(actor_user_id,created_at DESC);
CREATE INDEX audit_logs_record_idx ON audit_logs(module,record_type,record_id,created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs are append only' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0 CHECK(token_version>=0);

ALTER TABLE customers ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE drivers ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE vehicles ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE trips ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE expenses ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE custody_transactions ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
ALTER TABLE orders ADD COLUMN branch_id UUID REFERENCES branches(id) ON DELETE RESTRICT;
CREATE INDEX customers_branch_idx ON customers(branch_id,name);
CREATE INDEX drivers_branch_idx ON drivers(branch_id,user_id);
CREATE INDEX vehicles_branch_idx ON vehicles(branch_id,active);
CREATE INDEX trips_branch_idx ON trips(branch_id,created_at DESC);
CREATE INDEX expenses_branch_idx ON expenses(branch_id,created_at DESC);
CREATE INDEX custody_transactions_branch_idx ON custody_transactions(branch_id,created_at DESC);
CREATE INDEX orders_branch_idx ON orders(branch_id,status,created_at DESC);

INSERT INTO roles(code,name,description,data_scope,system_locked)
VALUES ('super_admin','مدير النظام الأعلى','صلاحيات كاملة محمية','all_company',TRUE),
 ('admin','مدير النظام','دور التوافق لحسابات الإدارة الحالية','all_company',TRUE),
 ('driver','سائق','دور التوافق لحسابات السائقين الحالية','own_records',TRUE),
 ('customer','عميل','دور التوافق لحسابات العملاء الحالية','own_records',TRUE),
 ('branch_manager','مدير فرع','إدارة بيانات الفرع المخصص','assigned_branch',TRUE),
 ('employee','موظف','دور موظف عام قابل للتخصيص','assigned_branch',TRUE)
ON CONFLICT(code) DO NOTHING;

INSERT INTO role_permissions(role_id,permission_id,data_scope)
-- Preserve legacy administrator access while keeping the new privilege-escalation
-- controls reserved for the explicitly bootstrapped super administrator.
SELECT r.id,p.id,'all_company' FROM roles r CROSS JOIN permissions p
WHERE r.code='admin' AND p.code NOT IN ('roles.override_restrictions','users.override_restrictions')
ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,CASE WHEN p.module IN ('orders','trips','expenses','custody','distribution') THEN 'own_records' ELSE 'assigned_records' END
FROM roles r JOIN permissions p ON
 (p.module='dashboard' AND p.action='view') OR
 (p.module='orders' AND p.action IN ('view','confirm')) OR
 (p.module='distribution' AND p.action IN ('view','confirm','reject')) OR
 (p.module='trips' AND p.action IN ('view','create')) OR
 (p.module='expenses' AND p.action IN ('view','create')) OR
 (p.module='custody' AND p.action IN ('view','view_financial_details')) OR
 (p.module='vehicles' AND p.action='view')
WHERE r.code='driver' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'own_records' FROM roles r JOIN permissions p ON
 (p.module='customers' AND p.action IN ('view','create','edit','delete')) OR
 (p.module='products' AND p.action='view') OR
 (p.module='orders' AND p.action IN ('view','create','confirm'))
WHERE r.code='customer' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions(role_id,permission_id,data_scope)
SELECT r.id,p.id,'assigned_branch' FROM roles r JOIN permissions p ON
 (p.module='branches' AND p.action='view') OR
 (p.module='users' AND p.action IN ('view','create','edit')) OR
 (p.module='customers' AND p.action IN ('view','create','edit','archive')) OR
 (p.module='orders' AND p.action IN ('view','create','edit','approve','reject','cancel','confirm','print','export')) OR
 (p.module='distribution' AND p.action IN ('view','create','edit','assign','approve','reject','confirm')) OR
 (p.module='vehicles' AND p.action IN ('view','create','edit','archive')) OR
 (p.module='drivers' AND p.action IN ('view','create','edit','archive')) OR
 (p.module='trips' AND p.action IN ('view','create','edit','confirm','cancel','export')) OR
 (p.module='expenses' AND p.action IN ('view','create','edit','approve','reject')) OR
 (p.module='custody' AND p.action IN ('view','create','edit','approve','reject')) OR
 (p.module='dashboard' AND p.action='view')
WHERE r.code='branch_manager' ON CONFLICT DO NOTHING;

INSERT INTO user_roles(user_id,role_id)
SELECT u.id,r.id FROM users u JOIN roles r ON r.code=u.role::text
ON CONFLICT DO NOTHING;
INSERT INTO user_roles(user_id,role_id)
SELECT u.id,r.id FROM users u JOIN roles r ON r.code='super_admin'
WHERE u.role='admin' ORDER BY u.created_at,u.id LIMIT 1
ON CONFLICT DO NOTHING;

INSERT INTO audit_logs(actor_user_id,action,module,record_type,new_values,result,reason)
SELECT u.id,'foundation_migration','system','schema_migrations',jsonb_build_object('migration','008_erp_foundation.sql'),'success','تهيئة أساس إدارة المستخدمين والفروع والصلاحيات'
FROM users u WHERE u.role='admin' ORDER BY u.created_at,u.id LIMIT 1;
