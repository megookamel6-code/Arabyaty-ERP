# Arabyaty — نظام النقل والطلبات والتوزيع لنجوم الوادي للأعلاف

المشروع الحالي لإدارة أسطول النقل والطلبات والتوزيع. الواجهة عربية RTL، والـ API مبني بـ Express وTypeScript، مع PostgreSQL متوافق مع Supabase. يشمل النظام المركبات والسائقين والرحلات والمصروفات والعهد، وإدارة العملاء ومنتجات الأعلاف والطلبات وتكليفات التوصيل.

## المتطلبات

- Node.js 20 أو أحدث وnpm 10 أو أحدث.
- PostgreSQL 14 أو أحدث، أو مشروع Supabase مع `DATABASE_URL`.

## التشغيل المحلي

1. انسخ `.env.example` إلى `.env` واضبط `DATABASE_URL` وسر JWT عشوائيًا بطول 32 محرفًا أو أكثر.
2. أنشئ قاعدة PostgreSQL باسم `arabyaty` (أو حدّث رابط الاتصال).
3. نفّذ `npm install` ثم `npm run db:migrate` ثم `npm run db:seed`.
4. نفّذ `npm run dev` وافتح `http://localhost:5173`. يعمل الـ API على المنفذ 4000.
5. للإنتاج: `npm run build` ثم `npm --workspace @arabyaty/api start`، واستضف واجهة `apps/web/dist` على خادم ملفات ثابت.

بيانات العرض التي ينشئها seed: `admin@arabyaty.local` / `Admin123!` و`driver@arabyaty.local` / `Driver123!`. غيّرها قبل أي نشر. يتطلب Supabase ضبط `DATABASE_SSL=true` عند الحاجة لاتصال TLS.

## التصميم المعماري

- PostgreSQL هو مصدر الحقيقة. ترحيل SQL الأساسي ينشئ المستخدمين والأدوار والمركبات والتخصيصات والرحلات والمصروفات وسجل معاملات العهدة. الترحيل الإضافي `002_orders_customers_products.sql` ينشئ العملاء والمنتجات والطلبات وبنودها من دون تعديل بيانات الأسطول القائمة. يستخدم مشغّل الترحيلات سجلًا لمنع إعادة تطبيقها.
- الـ API لا يقبل هوية السائق أو دوره من واجهة المستخدم. JWT موقّع يربط المستخدم بدوره ومعرّف السائق المحمّل من قاعدة البيانات وقت تسجيل الدخول.
- تسجيل الرحلة يقفل صف المركبة ويقارن قراءة العداد ثم يحفظ الرحلة ويحدّث العداد في معاملة واحدة. المصروف يقفل صف السائق ويتحقق من الرصيد ثم يحفظ المصروف وسجل العهدة ويخصم الرصيد ذريًا.
- كلمات المرور مخزنة باستخدام bcrypt، ومسارات الدخول محدودة المعدل. كل مدخلات الكتابة تمر عبر Zod.
- `invoice_image_url` و`odometer_image_url` يهيئان ربط الصور، لكن رفع الملفات وتخزينها غير مفعّل بعد. أدخل رابطًا صالحًا عبر API عند تكامل مخزن ملفات.

## API الأساسي

- `POST /api/auth/login`, `GET /api/auth/me`
- `GET/POST /api/vehicles`, `GET/POST /api/drivers`, `PUT /api/drivers/:id/assignment`
- `GET/POST /api/trips`, `GET/POST /api/expenses`
- `GET/POST /api/customers`, `GET/POST /api/products`, `GET/POST /api/orders`
- `PATCH /api/orders/:id/status`, `PUT /api/orders/:id/dispatch`, `POST /api/orders/:id/delivered`
- `GET /api/custody`, `POST /api/custody/allocate`
- `GET /api/dashboard` (مدير فقط), `GET /api/health`

كل المسارات المحمية تستخدم `Authorization: Bearer <JWT>`. عمليات الإدارة مقصورة على admin. بيانات السائقين والرحلات والمصروفات مقيّدة بهوية السائق من الرمز.

## التحقق

`npm test` يشغّل اختبارات قواعد المسافة والعهدة وصيانة الزيت. `npm run build` يبني TypeScript وواجهة Vite. اختبارات تكامل PostgreSQL تتطلب قاعدة اختبار واتصالًا مضبوطًا، ولم تُضف fixture تتلف بيانات قاعدة المستخدم.
